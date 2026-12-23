"use strict";
/*
 * Interactive session executor for the securelock enclave (JS).
 *
 * Runs on an order whose request's input string opens a session, with the
 * config the securelock read from 'session.config.securelock'
 * (app.sessionConfig). Once the securelock marked the program's start
 * (markStart: run.started, ahead of session.ready), the payload runs once to
 * create its context; a handler it registered:
 *
 *     ___etny_on_input___ = async (data) => { ...; return "reply"; }
 *
 * is invoked per streamed input. A payload that defines no handler is not
 * session-aware: each input is answered with an explicit error output (no
 * silent re-execution fallback), so the developer sees the problem on the
 * first message.
 *
 * The TIMEOUT GUARD makes the running period ending a COMPLETION, not a
 * failure: armed from the attested close_after_seconds delta on the local
 * monotonic clock, it stops pulling inputs at the close point, bounds a hung
 * async handler with a grace race, and finalizes through the ordinary
 * result path with task code SUCCESS and a session summary (reason
 * RUNNING_PERIOD_COMPLETE / CLOSED / MESSAGE_CAP). The session keeps no
 * input cutoff of its own. Before each input is given to the handler the
 * newest clock object is taken (app.takeClock).
 *
 * A step's ESR commits are held (ecld_state.beginStep) and staged with the
 * step's output as session.commit.<n>.<key16>.<relayNonce>.json, named in
 * the output's envelope {ack, code, data, commits, esr: {wallet,
 * commits}} with their signed records (spec/session-commits.json). The
 * trustedzone writes one control on session.control: 'close' ends the
 * session after the step in hand, 'transfer' stops the step in hand, its
 * held commits discarded, and the securelock exits without a result. The
 * registry is closed to commits (ecld_state.closeCommits) when a step is cut
 * and when the session ends, so a handler still running writes nothing
 * more.
 */

const etny_exec = require('./etny_exec');
const { TaskStatus } = require('./task_status');
const { errorClass } = require('./log_text');

const HANDLER_GRACE_MS = 30000;
const TICK_MS = 2000;
const CONTROLS = new Set(['close', 'transfer']);

// What runSession returns when the transfer control stopped the session:
// the securelock then exits without a result.
const TRANSFERRED = Object.freeze({ transferred: true });

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/* THE HAND-OVER (pox-smart-contract-litvm spec handover.json): every object
   between the two enclaves is an ECH2 object, the session's forward objects
   (session.input.<n>, session.control, task.clock) read under Kf with
   app.readFromTrustedzone and app.takeClock, its back objects
   (session.ready, session.output.<n>) sealed under Kb with
   app.pushForTrustedzone, each read and put made again until the store
   answers. Each object names its store name and carries the counter of its
   direction, so an object captured from another order, another run or
   another sequence position does not open; no signature is carried between
   the enclaves. */

function render(value) {
    if (value === null || value === undefined) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
}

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

    busy() {
        if (this.app.probe) this.app.probe.busyStart('S');
    }

    idle() {
        if (this.app.probe) this.app.probe.busyEnd();
    }

    /* The payload's first run, which creates its context, once the start is
       marked (app.markStart): a clock that is not read ends the session as
       a payload that fails to load, with the code and the text markStart
       answers and no session.ready. */
    async initialRun(payloadData, inputData) {
        const refused = await this.app.markStart();
        if (refused !== null) {
            this.reason = 'PAYLOAD_SETUP_FAILED';
            return refused;
        }
        this.busy();
        let code;
        let result;
        try {
            [code, result] = await etny_exec.exec(payloadData, inputData, this.scope);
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

    /* Runs the handler on one input. Returns [code, output], null for a
       handler that hung past its grace, or TRANSFERRED when the transfer
       control arrived while the handler ran: the step in hand is abandoned,
       its held commits discarded and the registry closed to commits. A
       synchronous handler cannot be interrupted; the control is seen when it
       yields. busy stays 1 on an outcome until its envelope is staged
       (run), and when the step was cut until the idle tail. */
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
        const budget = Math.max(HANDLER_GRACE_MS, this.closeAt - Date.now());
        const startedAt = Date.now();
        this.busy();
        const work = (async () => {
            return [Number(TaskStatus.SUCCESS), render(await handler(data))];
        })();
        let outcome;
        for (;;) {
            const remaining = Math.max(0, startedAt + budget - Date.now());
            const tick = sleep(Math.min(TICK_MS, remaining)).then(() => 'TICK');
            try {
                outcome = await Promise.race([work, tick]);
            } catch (e) {
                return [Number(TaskStatus.SYSTEM_ERROR), `SESSION HANDLER ERROR: ${e && e.message ? e.message : e}`];
            }
            if (outcome !== 'TICK') break;
            if (await this.controlRequested() === 'transfer') {
                console.log(`session: transfer control while input ${seq} ran; stopping the step`);
                work.catch(() => {});
                stateModule().discardStepCommits();
                stateModule().closeCommits();
                return TRANSFERRED;
            }
            if (Date.now() >= startedAt + budget) {
                console.log(`session: handler hung on input ${seq}; abandoning`);
                work.catch(() => {});
                this.unprocessed.push(seq);
                // The abandoned step is never emitted: its commits leave with
                // it. The budget is the session's remaining time, so the
                // session ends on the next turn and closes the registry.
                stateModule().discardStepCommits();
                stateModule().beginStep();
                return null;
            }
        }
        return outcome;
    }

    /* Output n of the session: the step's held commits staged as
       session.commit.<n>.<key16>.<relayNonce>.json in commit order, each the
       record's JSON, esr.authorizations.json rewritten as every staged step's
       records, then the sealed envelope {ack, code, data, commits, esr:
       {wallet, commits}}; wallet null with no commits when ESR is not
       configured. A record whose callerUsed the payload forged makes the
       output a SECURITY_VIOLATION, as the Python securelock's _emit does.
       The next step opens once the envelope is staged. */
    async emit(ackSeq, code, data) {
        const n = this.emitted;
        const ecld_state = stateModule();
        const { records, tampered } = await ecld_state.takeStepCommits(this.app.task_caller || null);
        if (tampered) {
            code = TaskStatus.SECURITY_VIOLATION;
            data = 'SECURITY_VIOLATION: the task attempted to forge the state ' +
                'commit caller. The attested submitter was re-asserted.';
        }
        const names = [];
        for (const auth of records) {
            const name = ecld_state.commitFileName(`session.commit.${n}`, auth);
            await this.app.swiftStreamService.putFileContent(
                this.app.etny_bucket, name, '', Buffer.from(JSON.stringify(auth), 'utf8'));
            names.push(name);
        }
        const wallet = ecld_state.ledgerAttestation().wallet;
        if (wallet) await ecld_state.writeAuthorizations();
        const envelope = JSON.stringify({
            ack: ackSeq,
            code: Number(code),
            data,
            commits: names,
            esr: { wallet: wallet ? wallet.toLowerCase() : null, commits: records },
        });
        await this.app.pushForTrustedzone(envelope, `session.output.${n}`);
        this.emitted += 1;
        ecld_state.beginStep();
    }

    /* The control the trustedzone wrote on session.control: 'close',
       'transfer' or null. One control is ever written, so the first one
       read is kept. An object that does not open under Kf is ignored: the
       node could place one in the bucket, but only the trustedzone holds
       Kf. */
    async controlRequested() {
        if (this.control !== null) return this.control;
        if (!(await this.present('session.control.securelock'))) return null;
        const control = await this.app.readFromTrustedzone('session.control');
        if (control === null || control === false) return null;
        const value = String(control).trim();
        if (!CONTROLS.has(value)) {
            console.log('session: unknown control -- ignoring');
            return null;
        }
        this.control = value;
        console.log(`session: ${value} control received`);
        return value;
    }

    // Whether the store holds `name`, the check made again until answered
    // (the app's present).
    async present(name) {
        return this.app.present(name);
    }

    async run(payloadData, inputData) {
        const ecld_state = stateModule();
        // Commits of the payload's initial run are held for the first
        // output's envelope; a session that ends before any output stages
        // them as a plain task does (closeHeld).
        ecld_state.beginStep();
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
        let nextSeq = 0;
        for (;;) {
            const now = Date.now();
            if (now >= this.closeAt) { this.reason = 'RUNNING_PERIOD_COMPLETE'; break; }
            const control = await this.controlRequested();
            if (control === 'close') { this.reason = 'CLOSED'; break; }
            if (control === 'transfer') {
                ecld_state.discardStepCommits();
                ecld_state.closeCommits();
                return TRANSFERRED;
            }
            if (nextSeq >= this.maxMessages) { this.reason = 'MESSAGE_CAP'; break; }
            const obj = `session.input.${nextSeq}.securelock`;
            if (!(await this.present(obj))) { await sleep(TICK_MS); continue; }
            const data = await this.app.readFromTrustedzone(`session.input.${nextSeq}`);
            if (data === null || data === false) {
                console.log(`session: input ${nextSeq} not verifiable yet; retrying`);
                await sleep(TICK_MS);
                continue;
            }
            // The trustedzone writes the clock again before each input.
            await this.app.takeClock();
            this.seen += 1;
            const outcome = await this.handle(nextSeq, String(data));
            if (outcome === TRANSFERRED) return TRANSFERRED;
            if (outcome !== null) {
                const [code, out] = outcome;
                // Only successful handling counts as processed; error outputs
                // are still emitted+acked so the dApp sees them.
                if (Number(code) === Number(TaskStatus.SUCCESS)) this.processed += 1;
                await this.emit(nextSeq, code, out);
                this.idle();
            }
            nextSeq += 1;
        }
        if (await this.closeHeld()) {
            return [TaskStatus.SECURITY_VIOLATION,
                'SECURITY_VIOLATION: the task attempted to forge the state ' +
                'commit caller. The attested submitter was re-asserted and ' +
                'the task was terminated.'];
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

    /* The session's end: the commits still held are staged as a plain
       task's when no output was emitted (esr.commit.<key16>.<relayNonce>.json
       each) and dropped after an output, a step never emitted contributing
       nothing; then the registry is closed to commits. Returns whether a
       staged record carried a forged caller. */
    async closeHeld() {
        const ecld_state = stateModule();
        let tampered = false;
        try {
            if (this.emitted === 0) {
                tampered = (await ecld_state.flushStepCommits(this.app.task_caller || null)).tampered;
            } else {
                ecld_state.discardStepCommits();
            }
        } finally {
            ecld_state.closeCommits();
        }
        return tampered;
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
                console.error('session: held commits not staged:', closeError && closeError.message ? closeError.message : closeError);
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
};
