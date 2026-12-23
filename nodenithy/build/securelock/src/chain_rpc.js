'use strict';
// The securelock's provider of the chain's RPC: ethers 5's JsonRpcProvider
// on the baked chain id, whose every request is one JSON-RPC exchange of
// bounded_http.js, ended CHAIN_CALL_SECONDS after it was made, and is made
// once: ethers' throttled repeats and its eth_chainId / net_version network
// checks are not made (the network is the baked chain id), so the only
// repeats of a read are the securelock's own (answered.js). Every error of
// a request is a ChainCallError, typed (bounded_http.TYPES):
// - refused: a JSON-RPC answer that holds an error, whose code, message and
//   data are `error` as ethers' own JsonRpcProvider gives them (so that its
//   call checks and call_revert.js read a revert as before), or an HTTP
//   status other than 2xx;
// - out-of-form: bytes that are no HTTP answer, or a 2xx body that is no
//   JSON-RPC 2.0 answer to the request's id with one of result and error;
// - no-answer: no whole answer within the deadline.
// eth_chainId and eth_blockNumber asked twice within one turn of the event
// loop share one request, as in ethers' own JsonRpcProvider. The URL is
// dialed by bounded_http.js: an https URL is verified against the root
// certificates compiled into node.
const ethers = require('ethers');
const bounded_http = require('./bounded_http');

// The seconds one JSON-RPC exchange may take, from its request to its
// answer whole.
const CHAIN_CALL_SECONDS = 10;

const { TYPES } = bounded_http;

class ChainCallError extends Error {
    constructor(type, method, detail, fields = {}) {
        super(`chain ${method}: ${type}${detail ? ` (${detail})` : ''}`);
        this.name = 'ChainCallError';
        this.type = type;
        Object.assign(this, fields);
    }
}

// One JSON-RPC request `method`(`params`) under id `id` to `url`: the
// result, or a ChainCallError.
async function call(url, id, method, params) {
    let answer;
    try {
        answer = await bounded_http.exchange({
            url, method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ method, params, id, jsonrpc: '2.0' }), deadlineMs: CHAIN_CALL_SECONDS * 1000, what: `chain ${method}`,
        });
    } catch (e) {
        throw new ChainCallError(bounded_http.typeOf(e), method, e instanceof bounded_http.CallError ? e.detail : '');
    }
    if (answer.status < 200 || answer.status >= 300) throw new ChainCallError(TYPES.refused, method, `HTTP status ${answer.status}`, { status: answer.status });
    const text = answer.body.toString('utf8');
    let payload;
    try {
        payload = JSON.parse(text);
    } catch (e) {
        throw new ChainCallError(TYPES.outOfForm, method, 'a body that is no JSON');
    }
    const holds = (key) => payload !== null && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, key);
    if (Array.isArray(payload) || !holds('jsonrpc') || payload.jsonrpc !== '2.0' || payload.id !== id || holds('result') === holds('error')) {
        throw new ChainCallError(TYPES.outOfForm, method, 'no JSON-RPC 2.0 answer to the request');
    }
    if (holds('error')) {
        const rpc = payload.error !== null && typeof payload.error === 'object' ? payload.error : {};
        const error = new Error(String(rpc.message));
        error.code = rpc.code;
        error.data = rpc.data;
        throw new ChainCallError(TYPES.refused, method, `JSON-RPC error ${rpc.code}: ${String(rpc.message).slice(0, 200)}`, { error, data: rpc.data, body: text });
    }
    return payload.result;
}

class ChainProvider extends ethers.providers.JsonRpcProvider {
    constructor(url, chainId) {
        super(url, { chainId: Number(chainId), name: 'baked' });
        this.bakedNetwork = ethers.providers.getNetwork({ chainId: Number(chainId), name: 'baked' });
    }

    // The baked network, asked of no RPC.
    async detectNetwork() {
        return this.bakedNetwork;
    }

    send(method, params) {
        const shared = method === 'eth_chainId' || method === 'eth_blockNumber';
        if (shared && this._cache[method]) return this._cache[method];
        const result = call(this.connection.url, this._nextId++, method, params);
        if (shared) {
            this._cache[method] = result;
            setTimeout(() => { this._cache[method] = null; }, 0);
        }
        return result;
    }
}

// The provider of the RPC at `url` on chain `chainId`.
function provider(url, chainId) {
    return new ChainProvider(url, chainId);
}

module.exports = { CHAIN_CALL_SECONDS, ChainCallError, ChainProvider, call, provider };
