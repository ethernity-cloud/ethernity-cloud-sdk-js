// A stand-in of the runner ecld-run loads (run.js runCommand's loadRunner):
// its class records every call made of it, with its arguments, in `calls`;
// quoteTask answers `scene.quote`, or throws it where it is an Error; run
// dispatches one progress event and then the scene's end (SUCCESS, or ERROR
// over `scene.error`) and resolves, or never resolves where `scene.hang` is
// set; the result's accessors answer the scene's. `scene.without` names
// calls the class does not hold. The enums are the ones given (the runner's
// at RUNNER_COMMIT). Nothing reaches a chain or a network.
//
// A session: runSession records its call, dispatches one event and answers
// a handle (Session) of `scene.session` (sessionScene below), or throws
// `scene.sessionError`; attachSession the same, or throws
// `scene.attachError`; listSessions answers `scene.entries`, or throws
// `scene.listError`. The handle records each call of it in the same
// `calls`: sendInput answers { orderId, position }, the positions counted
// from `firstPosition`, or throws the Error of `sends` at its index;
// awaitOutput answers the item of `answers` at its index (an output, null,
// or an Error it throws), an ok output that answers the input where none is
// given; pollOutputs answers the outputs awaitOutput answered since the poll
// before, then the item of `polls` at its index; remainingSeconds,
// getStatus, close, terminate and handles answer `remaining`, `status`,
// `summary` and `handles`, or throw the Error `throws` names for them. `inside` names a function
// each call of its name awaits before it answers. `sessionWithout` names
// calls the handle's class does not hold, `noSessionClass` loads no
// handle's class, and a load throws `scene.loadError` where it is set.
'use strict';

// The scene of a session with its defaults: order 7 of DO request 12.
function sessionScene(scene) {
  return {
    orderId: 7, doRequestId: 12, firstPosition: 0, sends: [], answers: [], polls: [], remaining: 4000, handles: [],
    status: null, summary: { success: true, resultTaskCodeInt: 0, resultTaskCode: 'SUCCESS', result: 'session summary', unanswered: [] },
    throws: {}, inside: {}, ...scene,
  };
}

function standIn(enums, scene = {}) {
  const calls = [];
  const session = sessionScene(scene.session || {});
  const detail = (message) => ({ detail: { message, status: enums.ECStatus.DEFAULT, progress: 'INIT' } });
  // Records the call `name` of the handle with `args`, awaits its function
  // of `inside` and throws its Error of `throws`.
  const enter = async (name, ...args) => {
    calls.push([name, ...args]);
    if (session.inside[name]) await session.inside[name]();
    if (session.throws[name]) throw session.throws[name];
  };

  class Session {
    constructor(runner, orderId) {
      this.runner = runner;
      this.orderId = orderId;
      this.record = { doRequestId: session.doRequestId };
      this.sent = 0;
      this.awaited = 0;
      this.polled = 0;
      this.answered = [];
    }

    async sendInput(text) {
      await enter('sendInput', text);
      const index = this.sent;
      this.sent += 1;
      if (session.sends[index] instanceof Error) throw session.sends[index];
      const position = session.firstPosition + index;
      this.runner.dispatchEvent(new CustomEvent(enums.ECStatus.DEFAULT, detail(`Session input ${index} is its input row ${position}`)));
      return { orderId: this.orderId, position };
    }

    async awaitOutput(handle, seconds) {
      await enter('awaitOutput', handle, seconds);
      const index = this.awaited;
      this.awaited += 1;
      const given = session.answers[index];
      if (given instanceof Error) throw given;
      const answer = given === undefined
        ? { position: 100 + handle.position, ack: handle.position, status: 'ok', code: 0, name: null, data: `answer ${handle.position}`, why: null }
        : given;
      if (answer !== null) this.answered.push(answer);
      return answer;
    }

    async pollOutputs() {
      await enter('pollOutputs');
      const fresh = [...this.answered, ...(session.polls[this.polled] || [])];
      this.answered = [];
      this.polled += 1;
      return fresh;
    }

    async remainingSeconds() {
      await enter('remainingSeconds');
      return session.remaining;
    }

    async getStatus() {
      await enter('getStatus');
      return session.status || {
        orderId: this.orderId, running: true, sessionStatus: 1, terminated: false, remainingSeconds: session.remaining,
        admitted: 6, inputs: this.sent, outputs: this.awaited, unanswered: [], outputsGiven: this.awaited,
      };
    }

    async close(wait) {
      await enter('close', wait);
      this.runner.dispatchEvent(new CustomEvent(enums.ECStatus.DEFAULT, detail(`The close row of session ${this.orderId} is on the chain.`)));
      return session.summary;
    }

    async terminate(wait) {
      await enter('terminate', wait);
      return session.summary;
    }

    async handles() {
      await enter('handles');
      return session.handles;
    }
  }

  class Runner extends EventTarget {
    constructor(...args) {
      super();
      calls.push(['construct', ...args]);
    }

    getResultTaskCode = () => (scene.taskCode === undefined ? { code: 0, name: 'SUCCESS' } : scene.taskCode);

    getLastError = () => scene.lastError || null;

    async setNetwork(...args) {
      calls.push(['setNetwork', ...args]);
    }

    async initializeStorage(...args) {
      calls.push(['initializeStorage', ...args]);
      return { uploaded: [], failed: {} };
    }

    async quoteTask(...args) {
      calls.push(['quoteTask', ...args]);
      if (scene.quote instanceof Error) throw scene.quote;
      return scene.quote;
    }

    async run(...args) {
      calls.push(['run', ...args]);
      this.dispatchEvent(new CustomEvent(enums.ECStatus.DEFAULT, detail('The request is being added')));
      if (scene.hang) return new Promise(() => {});
      if (scene.error) {
        this.dispatchEvent(new CustomEvent(enums.ECStatus.ERROR, detail(scene.error)));
        return undefined;
      }
      this.dispatchEvent(new CustomEvent(enums.ECStatus.SUCCESS, detail('done')));
      return undefined;
    }

    async runSession(...args) {
      calls.push(['runSession', ...args]);
      this.dispatchEvent(new CustomEvent(enums.ECStatus.DEFAULT, detail(`Session order ${session.orderId} is processing`)));
      if (session.inside.runSession) await session.inside.runSession();
      if (scene.sessionError) throw scene.sessionError;
      return new Session(this, session.orderId);
    }

    async attachSession(...args) {
      calls.push(['attachSession', ...args]);
      this.dispatchEvent(new CustomEvent(enums.ECStatus.DEFAULT, detail(`Order ${args[0]} is read`)));
      if (session.inside.attachSession) await session.inside.attachSession();
      if (scene.attachError) throw scene.attachError;
      return new Session(this, session.orderId);
    }

    async listSessions(...args) {
      calls.push(['listSessions', ...args]);
      if (session.inside.listSessions) await session.inside.listSessions();
      if (scene.listError) throw scene.listError;
      return scene.entries || [];
    }

    failedReads() {
      return null;
    }

    async getResult() {
      return scene.result === undefined ? 'Hello World' : scene.result;
    }

    getStructuredResult() {
      return scene.structured === undefined ? null : scene.structured;
    }
  }
  for (const name of scene.without || []) delete Runner.prototype[name];
  for (const name of scene.sessionWithout || []) delete Session.prototype[name];
  return {
    calls,
    named: (name) => calls.filter((c) => c[0] === name),
    load: async () => {
      if (scene.loadError) throw scene.loadError;
      return { Runner, enums, ...(scene.noSessionClass ? {} : { Session }) };
    },
    Runner,
    Session,
  };
}

module.exports = { standIn };
