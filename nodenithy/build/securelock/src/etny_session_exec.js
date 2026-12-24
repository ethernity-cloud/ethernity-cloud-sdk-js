"use strict";
/*
 * Interactive session executor for the securelock enclave (JS).
 *
 * Runs on an order whose request's input string opens a session, with the
 * config the securelock read from 'session.config.securelock'
 * (app.sessionConfig). Once the securelock marked the program's start
 * (markStart: run.started, ahead of session.ready), the payload runs once to
 * create its context (etny_exec.executeTask). On a start without saved state
 * the payload is a script, and a handler it writes:
 *
 *     ___etny_on_input___ = async (data) => { ...; return "reply"; }
 *
 * is invoked per streamed input. On a start that keeps saved state the
 * payload names a function of the backend as the handler,
 * `ecld.onInput = handler`, and nothing else (payload_form.js). A payload
 * that defines no handler is not session-aware: each input is answered with
 * an explicit error output (no silent re-execution fallback), so the
 * developer sees the problem on the first message.
 *
 * Every input object session.input.<n> the session takes gets one output
 * that acks it, in the order of n: the program's; code 7 over the
 * securelock's INPUT_NOT_TEXT where its bytes are not UTF-8, the handler not
 * called; or code 33 over NOT_ANSWERED_TEXT at the close point. Before each
 * input is given to the handler the newest clock object is taken
 * (app.takeClock); an input answered under 7 or 33 takes none.
 *
 * The control the trustedzone writes once on session.control is the
 * plaintext `close` or `transfer`. After `close` every input object the store
 * holds is served in its order, and the session ends at the first one the
 * store answers absent. `transfer` stops the step in hand, its records
 * dropped and the registry closed to saves, and the securelock exits
 * without a result. The close point is close_after_seconds after the config
 * was read, with or without a control: the step in hand ends under 33 with
 * the records of the saves signed before it, the registry closed to every
 * save not signed yet (ecld_state.closeCommits), then each input object left
 * from the next number on, up to the first the store answers absent, gets
 * its 33 with no record. The session's result is code 0 over its summary
 * (reason CLOSED, RUNNING_PERIOD_COMPLETE or MESSAGE_CAP), written once the
 * registry is finished (ecld_state.finish) and every output was taken.
 *
 * A step's saves are the step's (ecld_state.beginStep): their signed records
 * and state objects leave in the step's output envelope {ack, code, data,
 * esr: {wallet, commits, objects}} (spec/session-commits.json,
 * ecld_state.stepEnvelope). A save made while no step is in hand, in the
 * first run or by work the program left running between two steps, leaves
 * at once in a save envelope of ack -1. Every envelope is the run's next
 * session.output.<n> (app.putOutput).
 */

const { isUtf8 } = require('buffer');
const etny_exec = require('./etny_exec');
const { TaskStatus } = require('./task_status');
const { errorClass } = require('./log_text');

const TICK_MS = 2000;
const CONTROLS = new Set(['close', 'transfer']);
// The text of an input the session ended before the program answered it,
// under code 33 (handover.json texts.notAnswered).
const NOT_ANSWERED_TEXT = 'EXECUTION_TIMEOUT: the session ended before the program answered this input.';

// What runSession returns when the transfer control stopped the session:
// the securelock then exits without a result.
const TRANSFERRED = Object.freeze({ transferred: true });
// What handle returns for a step the close point cut.
const CUT = Object.freeze({ cut: true });
// What input answers for an object the store answers absent, and for one
// that does not open under Kf.
const ABSENT = Object.freeze({ absent: true });
const UNOPENED = Object.freeze({ unopened: true });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// { done, cancel }: a promise resolved with `value` after `ms`, and the call
// that clears its timer.
function after(ms, value) {
    let timer = null;
    const done = new Promise((resolve) => { timer = setTimeout(() => resolve(value), ms); });
    return { done, cancel: () => clearTimeout(timer) };
}

/* THE HAND-OVER (pox-smart-contract-litvm spec handover.json): every object
   between the two enclaves is an ECH2 object, the session's forward objects
   (session.input.<n>, session.control, task.clock) read under Kf with
   app.forwardBytes, app.readFromTrustedzone and app.takeClock, its back
   objects (session.ready, session.output.<n>) sealed under Kb with
   app.pushForTrustedzone, each read and put made again until the store
   answers. Each object names its store name and carries the counter of its
   direction, so an object captured from another order, another run or
   another sequence position does not open; no signature is carried between
   the enclaves. */

function stateModule() {
    // eslint-disable-next-line global-require
    return require('./ecld_state');
}

class SecureLockSession {
    // The session of `app` under `config`, its session config
    // (s2.readConfigPlaintext: the seconds to the close point, counted from
    // now, and the most messages it takes).
    constructor(app, config) {
        this.app = app;
        this.maxMessages = config.maxMessages;
        this.closeAt = Date.now() + config.closeAfterSeconds * 1000;
        this.seen = 0;
        this.processed = 0;
        this.emitted = 0;
        this.unprocessed = [];
        this.reason = 'RUNNING_PERIOD_COMPLETE';
        this.control = null;
        this.scope = etny_exec.sessionBaseScope();
    }

    // The beat of a payload run's start, put before the program runs
    // (SecurelockProbe.busyStart).
    async busy() {
        if (this.app.probe) await this.app.probe.busyStart('S');
    }

    idle() {
        if (this.app.probe) this.app.probe.busyEnd();
    }

    /* The payload's first run, which creates its context, once the start is
       marked (app.markStart): a run of the payload as a task's
       (etny_exec.executeTask, its ends a task's, a backend that did not load
       and an empty required configuration value among them) in the
       session's scope. A clock that is not read ends the session as a
       payload that fails to load, with the code and the text markStart
       answers and no session.ready. */
    async initialRun(payloadData, inputData) {
        const refused = await this.app.markStart();
        if (refused !== null) {
            this.reason = 'PAYLOAD_SETUP_FAILED';
            return refused;
        }
        await this.busy();
        let code;
        let result;
        try {
            [code, result] = await etny_exec.executeTask(payloadData, inputData, this.scope);
        } finally {
            this.idle();
        }
        console.log(`session: payload context created (code ${code})`);
        if (Number(code) !== Number(TaskStatus.SUCCESS)) {
            this.reason = 'PAYLOAD_SETUP_FAILED';
            return [code, result];
        }
        return null;
    }

    /* Runs the handler on one input. Returns [code, output], the step's end
       as a task of the same program would end (etny_exec.programEnd);
       TRANSFERRED when the transfer control arrived while the handler ran,
       the step in hand dropped and the registry closed to saves; CUT when
       the close point came first, the step still in hand. The control and
       the close point are looked at every TICK_MS while the handler runs and
       at the close point itself; a synchronous handler is seen once it
       yields. busy stays 1 on an outcome until its envelope is put (run). */
    async handle(seq, data) {
        const handler = etny_exec.resolveSessionHandler(this.scope);
        if (typeof handler !== 'function') {
            // No silent fallback: a payload without a handler is not
            // session-aware, so every input gets an explicit, acked error.
            return [Number(TaskStatus.PAYLOAD_NOT_DEFINED),
                'SESSION_HANDLER_NOT_DEFINED: this payload defines no session ' +
                'input handler, so streamed inputs cannot be processed. Set ' +
                'ecld.onInput = async (data) => ... (or the legacy ' +
                '___etny_on_input___) in the payload and republish.'];
        }
        await this.busy();
        stateModule().beginStep(seq);
        const work = etny_exec.programEnd(() => handler(data), true);
        for (;;) {
            const tick = after(Math.min(TICK_MS, Math.max(0, this.closeAt - Date.now())), TICK_MS);
            const outcome = await Promise.race([work, tick.done]);
            tick.cancel();
            if (outcome !== TICK_MS) return outcome;
            if (await this.controlRequested() === 'transfer') {
                console.log(`session: transfer control while input ${seq} ran; stopping the step`);
                stateModule().discardStep();
                stateModule().closeCommits();
                return TRANSFERRED;
            }
            if (Date.now() >= this.closeAt) return CUT;
        }
    }

    /* The output that acks input `ackSeq`: its envelope {ack, code, data,
       esr: {wallet, commits, objects}} with the records and the state objects
       of the step in hand, none where no step is in hand
       (ecld_state.stepEnvelope: a record whose callerUsed the payload forged
       makes it a SECURITY_VIOLATION, a step above the bound one of code 61),
       put as the run's next session.output.<n> until the store takes it. */
    async emit(ackSeq, code, data) {
        const envelope = await stateModule().stepEnvelope(ackSeq, Number(code), data);
        await this.app.putOutput(envelope);
        this.emitted += 1;
    }

    /* The control the trustedzone wrote on session.control: 'close',
       'transfer' or null. One control is ever written, so the first one
       read is kept. Its plaintext is `close` or `transfer` and nothing else;
       any other is no control. An object that does not open under Kf is
       passed over: the node could place one in the bucket, but only the
       trustedzone holds Kf. */
    async controlRequested() {
        if (this.control !== null) return this.control;
        if (!(await this.present('session.control.securelock'))) return null;
        const control = await this.app.readFromTrustedzone('session.control');
        if (control === null || control === false) return null;
        if (!CONTROLS.has(control)) {
            console.log('session: unknown control -- ignoring');
            return null;
        }
        this.control = control;
        console.log(`session: ${control} control received`);
        return control;
    }

    // Whether the store holds `name`, the check made again until answered
    // (the app's present).
    async present(name) {
        return this.app.present(name);
    }

    // The bytes of input object `seq`, opened under Kf; ABSENT where the
    // store answers it holds none, UNOPENED where it does not open. A check
    // or a read the store does not answer is made again (the app's present
    // and storedBytes).
    async input(seq) {
        if (!(await this.present(`session.input.${seq}.securelock`))) return ABSENT;
        const bytes = await this.app.forwardBytes(`session.input.${seq}`);
        if (bytes === null) return ABSENT;
        if (bytes === false) return UNOPENED;
        return bytes;
    }

    async run(payloadData, inputData) {
        // The saves of the payload's first run leave at once in save
        // envelopes of their own: no step is in hand.
        const setupFailure = await this.initialRun(payloadData, inputData);
        if (setupFailure !== null) {
            await this.closeHeld();
            return setupFailure;
        }
        // READINESS HANDSHAKE: session.ready.securelock tells the trustedzone
        // whether the payload defined an input handler (handover.json
        // objects.plaintexts.ready): compact JSON {"ready":true,"handler":
        // <true or false>}, sealed once and put until the store takes it. A
        // handler-less payload is announced by the trustedzone as a code-5
        // error row.
        const ready = JSON.stringify({
            ready: true,
            handler: typeof etny_exec.resolveSessionHandler(this.scope) === 'function',
        });
        await this.app.pushForTrustedzone(ready, 'session.ready');
        let seq = 0;
        for (;;) {
            if (Date.now() >= this.closeAt) return this.closePoint(seq, null);
            const control = await this.controlRequested();
            if (control === 'transfer') {
                stateModule().closeCommits();
                return TRANSFERRED;
            }
            if (seq >= this.maxMessages) {
                this.reason = 'MESSAGE_CAP';
                return this.end();
            }
            const bytes = await this.input(seq);
            if (bytes === ABSENT || bytes === UNOPENED) {
                // After close the first absence ends the session, and an
                // object that does not open ends it as an absence does;
                // before it each is looked at again.
                if (control === 'close') {
                    this.reason = 'CLOSED';
                    return this.end();
                }
                await sleep(Math.min(TICK_MS, Math.max(0, this.closeAt - Date.now())));
                continue;
            }
            if (Date.now() >= this.closeAt) return this.closePoint(seq, bytes);
            this.seen += 1;
            if (!isUtf8(bytes)) {
                await this.emit(seq, TaskStatus.INPUT_CHECKSUM_ERROR, this.app.constructor.INPUT_NOT_TEXT);
                seq += 1;
                continue;
            }
            // The trustedzone writes the clock again before each input.
            await this.app.takeClock();
            const outcome = await this.handle(seq, bytes.toString('utf8'));
            if (outcome === TRANSFERRED) return TRANSFERRED;
            if (outcome === CUT) {
                stateModule().closeCommits();
                await this.notAnswered(seq);
                this.idle();
                return this.closePoint(seq + 1, null);
            }
            const [code, out] = outcome;
            // Only successful handling counts as processed; error outputs
            // are still emitted+acked so the dApp sees them.
            if (Number(code) === Number(TaskStatus.SUCCESS)) this.processed += 1;
            await this.emit(seq, code, out);
            this.idle();
            seq += 1;
        }
    }

    // The output of code 33 over NOT_ANSWERED_TEXT that acks input `seq`.
    async notAnswered(seq) {
        await this.emit(seq, TaskStatus.EXECUTION_TIMEOUT, NOT_ANSWERED_TEXT);
        this.unprocessed.push(seq);
    }

    /* The close point: the registry closed to saves, then each input object
       from `seq` on, `opened` its bytes where they were read, answered under
       33 with no record, up to the first the store answers absent or that
       does not open, and below max_messages; then the session's end. */
    async closePoint(seq, opened) {
        stateModule().closeCommits();
        this.reason = 'RUNNING_PERIOD_COMPLETE';
        for (let n = seq; n < this.maxMessages; n += 1) {
            const bytes = n === seq && opened !== null ? opened : await this.input(n);
            if (bytes === ABSENT || bytes === UNOPENED) break;
            this.seen += 1;
            await this.notAnswered(n);
        }
        return this.end();
    }

    // The session's end: the registry finished (closeHeld), then code 0
    // over the summary, or 35 over the state module's FORGED_RUN_TEXT where
    // a record carried a forged caller.
    async end() {
        if (await this.closeHeld()) {
            return [TaskStatus.SECURITY_VIOLATION, stateModule().FORGED_RUN_TEXT];
        }
        const summary = {
            session: 'v1',
            reason: this.reason,
            seen: this.seen,
            processed: this.processed,
            emitted: this.emitted,
            unprocessed: this.unprocessed,
        };
        // The summary is the session's result and is not logged.
        console.log('session: finalizing');
        return [TaskStatus.SUCCESS, JSON.stringify(summary)];
    }

    /* The end of the session's saves, before its result is sealed
       (ecld_state.finish): every save envelope taken by the store, the
       registry closed. Returns whether a record carried a forged caller. */
    async closeHeld() {
        return (await stateModule().finish()).tampered;
    }
}

/* Entry point used by securelock.execute(), `config` the session's config
   the securelock read (app.sessionConfig). Returns TRANSFERRED when the
   transfer control ended the session; any unexpected failure degrades to an
   ordinary task error, never a hang. */
async function runSession(app, config, payloadData, inputData) {
    let session = null;
    try {
        session = new SecureLockSession(app, config);
        return await session.run(payloadData, inputData);
    } catch (e) {
        // Logged by class: the error can quote the payload's data.
        console.error('session executor failed:', errorClass(e));
        if (session !== null) {
            try {
                await session.closeHeld();
            } catch (closeError) {
                console.error('session: saves not closed:', errorClass(closeError));
            }
        }
        stateModule().closeCommits();
        return [TaskStatus.SYSTEM_ERROR, `SESSION EXECUTOR ERROR: ${e && e.message ? e.message : e}`];
    }
}

module.exports = {
    runSession,
    SecureLockSession,
    TRANSFERRED,
    TICK_MS,
    NOT_ANSWERED_TEXT,
};
