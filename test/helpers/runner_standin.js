// A stand-in of the runner ecld-run loads (run.js runCommand's loadRunner):
// its class records every call made of it, with its arguments, in `calls`;
// quoteTask answers `scene.quote`, or throws it where it is an Error; run
// dispatches one progress event and then the scene's end (SUCCESS, or ERROR
// over `scene.error`) and resolves, or never resolves where `scene.hang` is
// set; the result's accessors answer the scene's. `scene.without` names
// calls the class does not hold. The enums are the ones given (the runner's
// at RUNNER_COMMIT). Nothing reaches a chain or a network.
'use strict';

function standIn(enums, scene = {}) {
  const calls = [];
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
      const detail = (message) => ({ detail: { message, status: enums.ECStatus.DEFAULT, progress: 'INIT' } });
      this.dispatchEvent(new CustomEvent(enums.ECStatus.DEFAULT, detail('The request is being added')));
      if (scene.hang) return new Promise(() => {});
      if (scene.error) {
        this.dispatchEvent(new CustomEvent(enums.ECStatus.ERROR, detail(scene.error)));
        return undefined;
      }
      this.dispatchEvent(new CustomEvent(enums.ECStatus.SUCCESS, detail('done')));
      return undefined;
    }

    async getResult() {
      return scene.result === undefined ? 'Hello World' : scene.result;
    }

    getStructuredResult() {
      return scene.structured === undefined ? null : scene.structured;
    }
  }
  for (const name of scene.without || []) delete Runner.prototype[name];
  return { calls, named: (name) => calls.filter((c) => c[0] === name), load: async () => ({ Runner, enums }) };
}

module.exports = { standIn };
