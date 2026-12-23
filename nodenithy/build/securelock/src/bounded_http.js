'use strict';
// One HTTP/1.1 exchange of this enclave with a host outside it: the chain's
// RPC (chain_rpc.js) and the challenge of a CAS's REST port (the template's
// CAS check). The request goes out on a connection of its own (no agent,
// Connection: close) and its answer is taken whole within `deadlineMs`,
// counted from the call: once the deadline passes the connection is
// destroyed. The header section is held to node's HTTP parser and its bound
// (http.maxHeaderSize), the body to `maxBodyBytes` where one is given. An
// https URL is dialed with node's https, which verifies the server against
// the root certificates compiled into node: no `ca` is named. The outcome
// is one of three, and the two failures are a CallError whose `type` names
// them:
// - an answer: a status line, headers and a body that came whole, resolved
//   as { status, headers, body } at any status, whose meaning is the
//   caller's (an answer that refuses is its caller's type, TYPES.refused);
// - TYPES.outOfForm: bytes that are no HTTP/1.1 answer to the parser, a
//   header section above its bound, a body above maxBodyBytes;
// - TYPES.noAnswer: no connection, a connection or a TLS session that ended
//   before the answer was whole, or the deadline.
// A CallError's message names the exchange and the failure's code, never a
// byte the host sent; `deadlinePassed` marks the deadline's, `aboveBound`
// the body's bound.
const http = require('http');
const https = require('https');

const TYPES = Object.freeze({ refused: 'refused', outOfForm: 'out-of-form', noAnswer: 'no-answer' });

class CallError extends Error {
    constructor(type, what, detail) {
        super(`${what}: ${type}${detail ? ` (${detail})` : ''}`);
        this.name = 'CallError';
        this.type = type;
        this.detail = detail || '';
    }
}

// The type of an error of node's HTTP client: the parser's (HPE_*) are
// bytes out of form, every other one (a socket's, the TLS layer's, the
// name lookup's) is no answer.
function typeOf(error) {
    if (error instanceof CallError) return error.type;
    return /^HPE_/.test(String(error && error.code)) ? TYPES.outOfForm : TYPES.noAnswer;
}

function exchange({ url, method, headers = {}, body = null, deadlineMs, maxBodyBytes = Infinity, what = url }) {
    return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            fn(value);
        };
        const fail = (error) => finish(reject, error instanceof CallError ? error : new CallError(typeOf(error), what, error && error.code ? error.code : error && error.name));
        let target;
        try {
            target = new URL(url);
        } catch (e) {
            fail(new CallError(TYPES.noAnswer, what, 'not a URL'));
            return;
        }
        const transport = target.protocol === 'https:' ? https : target.protocol === 'http:' ? http : null;
        if (transport === null) {
            fail(new CallError(TYPES.noAnswer, what, 'not an http or https URL'));
            return;
        }
        const payload = body === null ? Buffer.alloc(0) : Buffer.from(body);
        let req;
        try {
            req = transport.request({
                hostname: target.hostname,
                port: target.port || (transport === https ? 443 : 80),
                path: target.pathname + target.search,
                method,
                headers: { ...headers, 'Connection': 'close', 'Content-Length': payload.length },
                agent: false,
            }, (res) => {
                const chunks = [];
                let size = 0;
                res.on('data', (chunk) => {
                    size += chunk.length;
                    if (size > maxBodyBytes) {
                        const error = Object.assign(new CallError(TYPES.outOfForm, what, `a body above ${maxBodyBytes} bytes`), { aboveBound: true });
                        fail(error);
                        req.destroy(error);
                        return;
                    }
                    chunks.push(chunk);
                });
                res.on('end', () => finish(resolve, { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
                res.on('error', fail);
                res.on('close', () => {
                    if (!res.complete) fail(new CallError(TYPES.noAnswer, what, 'the answer ended before it was whole'));
                });
            });
        } catch (e) {
            fail(e);
            return;
        }
        req.on('error', fail);
        timer = setTimeout(() => {
            const error = Object.assign(new CallError(TYPES.noAnswer, what, `no whole answer within ${deadlineMs} ms`), { deadlinePassed: true });
            fail(error);
            req.destroy(error);
        }, deadlineMs);
        req.end(payload);
    });
}

module.exports = { TYPES, CallError, typeOf, exchange };
