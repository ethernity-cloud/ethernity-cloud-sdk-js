'use strict';
// A call the node answered with a revert, told from one it did not answer.
// ethers 5 reports both as CALL_EXCEPTION on an eth_call: a revert whose data
// it decodes, or an answer that does not decode (no data, a contract without
// the view), as "call revert exception"; a JSON-RPC error answer without
// revert data (geth's "execution reverted", OpenEthereum's "VM execution
// error." with data "Reverted 0x...") and a transport error alike as
// "missing revert data in call exception", the error it got in error.error.

// True when `error` is the error of a call the node answered with a revert
// or with data the call's ABI does not decode: a CALL_EXCEPTION "call revert
// exception", and an error whose JSON-RPC answer -- error.error under a
// CALL_EXCEPTION, else the error itself -- names a revert in its message or
// its data. A transport error, and a JSON-RPC error that names no revert (a
// refused or rate-limited request, a block the node does not hold), is not.
function reverted(error) {
    if (!error) return false;
    if (error.code === 'CALL_EXCEPTION' && String(error.message).startsWith('call revert exception')) return true;
    const answer = error.code === 'CALL_EXCEPTION' ? error.error : error;
    return Boolean(answer) && /revert/i.test(`${answer.message} ${answer.data}`);
}

// `call()`'s answer, or `onRevert` when it rejects with a revert (reverted);
// any other rejection is passed on.
async function answered(call, onRevert) {
    try {
        return await call();
    } catch (e) {
        if (reverted(e)) return onRevert;
        throw e;
    }
}

module.exports = { reverted, answered };
