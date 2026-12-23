'use strict';
// The securelock's calls of the store and of the chain, made again until
// they answer (pox-smart-contract-litvm spec handover.json securelock[0] and
// securelock[5]: a presence check or a read the store does not answer is no
// absence, and every read and every put of the securelock's own is made
// again until answered, one second apart).
//
// untilAnswered makes one call again INTERVAL_SECONDS after each attempt
// that rejects; the first attempt that resolves is the answer. Each attempt
// ends on its own: the chain's provider (chain_rpc.js) ends a request
// CHAIN_CALL_SECONDS after it was made and the store's client
// (swift_stream_service.js) one in which STORE_IDLE_SECONDS pass without a
// byte, and neither makes a request again below this module.
//
// The answers of the store, of SwiftStreamService's calls: of a read its
// bytes, or the S3 code NoSuchKey (a StoreError of type absent; NotFound of
// a HEAD among them), the one answer that is an absence; of a presence check
// that the object is there, or that it is not; of a put that the store took
// the bytes. Every other outcome (another S3 code, bytes out of form, no
// answer, a body the connection ended before it was whole) rejects, and is
// no answer.
const { errorClass } = require('./log_text');

// The seconds from an attempt not answered to the next (handover.json
// securelock[0]).
const INTERVAL_SECONDS = 1;
// The code of a store's answer that it holds no such object.
const ABSENT = 'NoSuchKey';
// An attempt not answered is logged at the first attempt and at every
// LOG_EVERY-th after it.
const LOG_EVERY = 60;

// A call that none of a bounded number of attempts answered; `what` names
// the call.
class Unanswered extends Error {
    constructor(what) {
        super(`no attempt answered ${what}`);
        this.name = 'Unanswered';
        this.what = what;
    }
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// `call()` made again `pauseSeconds` after each attempt that rejects, until
// one resolves: its value. With `attempts`, rejects with Unanswered(what)
// once that many attempts rejected. `wait(ms)` is the pause, the caller's
// own wait where it gives one. An attempt not answered is logged with
// `what` and the class of its error alone.
async function untilAnswered(call, what, { attempts = null, pauseSeconds = INTERVAL_SECONDS, wait = sleep } = {}) {
    for (let attempt = 1; ; attempt += 1) {
        try {
            return await call();
        } catch (e) {
            if (attempt % LOG_EVERY === 1) console.log(`${what} not answered (attempt ${attempt}): ${errorClass(e)}`);
        }
        if (attempts !== null && attempt >= attempts) throw new Unanswered(what);
        await wait(pauseSeconds * 1000);
    }
}

// Whether `error` is the store's answer that it holds no such object.
function absent(error) {
    return Boolean(error) && error.code === ABSENT;
}

// One read of the object `name` of `bucket`: its bytes, null where the store
// answers that it holds none; any other outcome rejects.
async function stored(store, bucket, name) {
    try {
        return Buffer.from(await store.getFileContentBytes(bucket, name));
    } catch (e) {
        if (absent(e)) return null;
        throw e;
    }
}

// One presence check of the object `name` of `bucket`: whether the store
// holds it; any other outcome than its answer rejects.
async function present(store, bucket, name) {
    try {
        const [, there] = await store.isObjectInBucket(bucket, name);
        return there === true;
    } catch (e) {
        if (absent(e)) return false;
        throw e;
    }
}

// One put of `bytes` as the object `name` of `bucket`, the bucket made
// where it is not there; rejects where the store does not take them.
async function taken(store, bucket, name, bytes) {
    await store.putFileContent(bucket, name, '', bytes);
}

// Whether `error`, or an error it holds (its cause, the errors of an
// AggregateError), is the resolver's answer that it knows no address of the
// host: node's code ENOTFOUND.
function unresolvedHost(error) {
    const pending = [error];
    const seen = new Set();
    while (pending.length > 0) {
        const e = pending.pop();
        if (e === null || typeof e !== 'object' || seen.has(e)) continue;
        seen.add(e);
        if (e.code === 'ENOTFOUND') return true;
        pending.push(e.cause);
        if (Array.isArray(e.errors)) pending.push(...e.errors);
    }
    return false;
}

module.exports = { INTERVAL_SECONDS, ABSENT, Unanswered, untilAnswered, absent, stored, present, taken, unresolvedHost };
