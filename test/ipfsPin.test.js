// The pin question of ipfs.mjs (nodenithy/ and pynithy/, the copies the two
// runners run): pinListed asks the API named by initialize() `pin/ls` of a
// CID, recursive, with the Authorization header, and is true for a 200 whose
// `Keys` holds the CID alone; `node ipfs.mjs --action pinned` prints that
// answer and exits 0. No Kubo: an HTTP server on 127.0.0.1 answers in its
// place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const CID = 'QmbohHhXrfkpnzg7uGQ1LHRA1jXD6K12PWTkpiRGXUmPa1';
const OTHER_CID = 'QmWVrXJYqXbgWNmtZAPqjnXai1NASKQumgwB3XytD3JEvf';
const TOKEN = 'writer-token-5c1e9a';
const COPIES = ['nodenithy', 'pynithy'];
const ipfsMjs = (copy) => path.join(__dirname, '..', copy, 'ipfs.mjs');

const PIN_LS_PATH = `/api/v0/pin/ls?arg=${CID}&type=recursive`;
const LISTED = `{"Keys":{"${CID}":{"Type":"recursive"}}}\n`;
const NOT_PINNED = `{"Message":"path '${CID}' is not pinned","Code":0,"Type":"error"}\n`;

// The IPFS API on 127.0.0.1, answering every request with `answer(req, res)`;
// `seen` records each request's method, path and Authorization header.
async function standInApi(t, answer) {
    const seen = [];
    const server = http.createServer((req, res) => {
        seen.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
        answer(req, res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

const answered = (status, body) => (req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body);
};
const closed = (req) => req.socket.destroy();

// The module of `copy`'s ipfs.mjs, its API the stand-in at `url` with TOKEN.
async function ipfsOn(copy, url, token = TOKEN) {
    const ipfs = await import(pathToFileURL(ipfsMjs(copy)).href);
    ipfs.initialize(url, undefined, undefined, token);
    return ipfs;
}

for (const copy of COPIES) {
    test(`${copy}/ipfs.mjs: pinListed asks pin/ls of the CID, recursive, with the token, and is true for a 200 whose Keys holds it`, async (t) => {
        const api = await standInApi(t, answered(200, LISTED));
        const ipfs = await ipfsOn(copy, api.url);
        assert.equal(await ipfs.pinListed(CID), true);
        assert.deepEqual(api.seen, [{ method: 'POST', path: PIN_LS_PATH, authorization: TOKEN }]);
        assert.equal(ipfs.PIN_REQUEST_MS, 30000);
    });

    test(`${copy}/ipfs.mjs: an answer whose Keys does not hold the CID, an error, another status and a closed connection are no pin`, async (t) => {
        for (const answer of [
            answered(200, `{"Keys":{"${OTHER_CID}":{"Type":"recursive"}}}`), answered(200, '{"Keys":[]}'), answered(200, 'not json'),
            answered(500, NOT_PINNED), answered(401, LISTED), closed,
        ]) {
            const api = await standInApi(t, answer);
            const ipfs = await ipfsOn(copy, api.url);
            assert.equal(await ipfs.pinListed(CID), false);
        }
    });

    const cli = (url, token) => new Promise((resolve) => {
        execFile(process.execPath, [ipfsMjs(copy), '--host', url, '--action', 'pinned', '--hhash', CID],
            { encoding: 'utf8', env: { ...process.env, IPFS_TOKEN: token } },
            (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr }));
    });

    test(`${copy}/ipfs.mjs --action pinned prints true or false and exits 0, with the token sent and printed nowhere`, async (t) => {
        for (const [answer, printedAnswer] of [[answered(200, LISTED), 'true'], [answered(500, NOT_PINNED), 'false']]) {
            const api = await standInApi(t, answer);
            const run = await cli(api.url, TOKEN);
            assert.equal(run.status, 0, run.stderr);
            assert.equal(run.stdout.trim(), printedAnswer);
            assert.deepEqual(api.seen, [{ method: 'POST', path: PIN_LS_PATH, authorization: TOKEN }]);
            assert.ok(!(run.stdout + run.stderr).includes(TOKEN));
        }
    });
}

test('nodenithy/ipfs.mjs and pynithy/ipfs.mjs are the same file, and neither asks pin/add', () => {
    const a = fs.readFileSync(ipfsMjs('nodenithy'));
    assert.ok(a.equals(fs.readFileSync(ipfsMjs('pynithy'))));
    assert.doesNotMatch(a.toString('utf8'), /pin\/add|pinOnIPFS|action === 'pin'\)/);
});
