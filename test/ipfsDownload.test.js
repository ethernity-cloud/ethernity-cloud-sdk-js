// The file download of ipfs.mjs (nodenithy/ and pynithy/, one file):
// getFromIPFS reads the CID through the IPFS API's cat and writes it, and
// once its attempts are spent throws a sentence of this SDK's own that names
// the CID and the attempts. No Kubo: an HTTP server on 127.0.0.1 answers in
// its place.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const COPIES = ['nodenithy', 'pynithy'];
const CID = 'QmUMaJKoQgjCNc6Lmok3jcNE4DyQJC9F4NNgmnN2wDXvXy';

// The IPFS API on 127.0.0.1: /api/v0/cat answered 200 with `body`, or 500
// where `body` is null; `seen` records each request's path.
async function standInCat(t, body) {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    req.on('data', () => {});
    req.on('end', () => {
      if (body === null || !req.url.startsWith('/api/v0/cat')) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ Message: 'merkledag: not found', Code: 0, Type: 'error' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

test('both copies of ipfs.mjs are one file', () => {
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'pynithy', 'ipfs.mjs'), 'utf8'),
    fs.readFileSync(path.join(__dirname, '..', 'nodenithy', 'ipfs.mjs'), 'utf8'));
});

for (const copy of COPIES) {
  test(`${copy}/ipfs.mjs: a CID read through cat is written to the file`, async (t) => {
    const api = await standInCat(t, 'the compose\n');
    const ipfs = await import(pathToFileURL(path.join(__dirname, '..', copy, 'ipfs.mjs')).href);
    ipfs.initialize(api.url);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-ipfs-download-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    await ipfs.getFromIPFS(CID, path.join(dir, 'compose.yml'), 2);
    assert.equal(fs.readFileSync(path.join(dir, 'compose.yml'), 'utf8'), 'the compose\n');
    assert.ok(api.seen.every((url) => url.startsWith('/api/v0/cat')));
  });

  test(`${copy}/ipfs.mjs: a CID the API does not answer is asked once an attempt and then refused in a sentence that names it and the attempts`, async (t) => {
    const api = await standInCat(t, null);
    const ipfs = await import(pathToFileURL(path.join(__dirname, '..', copy, 'ipfs.mjs')).href);
    ipfs.initialize(api.url);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-ipfs-download-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    t.mock.method(console, 'error', () => {});
    await assert.rejects(() => ipfs.getFromIPFS(CID, path.join(dir, 'compose.yml'), 3),
      { message: `${CID} could not be read from the IPFS API in 3 attempts` });
    assert.equal(api.seen.length, 3);
    assert.ok(!fs.existsSync(path.join(dir, 'compose.yml')));
  });
}
