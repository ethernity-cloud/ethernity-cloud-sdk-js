// The pox-smart-contract-litvm checkout the tests read the spec round's
// commit from, and `git show <commit>:<path>` in it. The tests read spec/
// files only so, each held to its line of spec/MANIFEST.sha256 at the same
// commit; where no checkout holds the commit they skip.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const LITVM_ENV = 'POX_SMART_CONTRACT_LITVM';
// The commit of pox-smart-contract-litvm whose spec/ files the tests read and
// whose abi/ files the ABI copies of this repository are (spec/README.md
// "Pinning a copy").
const SOURCE_COMMIT = 'c7e8f4a9';
const MANIFEST = 'MANIFEST.sha256';

// POX_SMART_CONTRACT_LITVM, else the first pox-smart-contract-litvm beside
// this repository or beside a directory above it; null when none holds a
// .git.
function litvmCheckout() {
  const candidates = [];
  if (process.env[LITVM_ENV]) candidates.push(path.resolve(process.env[LITVM_ENV]));
  for (let dir = path.resolve(__dirname, '..', '..'); ; dir = path.dirname(dir)) {
    candidates.push(path.join(path.dirname(dir), 'pox-smart-contract-litvm'));
    if (path.dirname(dir) === dir) break;
  }
  return candidates.find((c) => fs.existsSync(path.join(c, '.git'))) || null;
}

// The bytes of `git show <commit>:<file>` in `checkout`, or null when the
// checkout holds no such object.
function shownAt(checkout, file, commit = SOURCE_COMMIT) {
  try {
    return execFileSync('git', ['-C', checkout, 'show', `${commit}:${file}`],
      { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    return null;
  }
}

// The entries { name: sha256 } of spec/MANIFEST.sha256 at `commit` in
// `checkout`, or null when the checkout holds no such object. The manifest is
// sha256sum text: LF lines, the last one ended, each "<sha256>  <name>".
function manifestAt(checkout, commit = SOURCE_COMMIT) {
  const bytes = shownAt(checkout, `spec/${MANIFEST}`, commit);
  if (bytes === null) return null;
  const text = bytes.toString('latin1');
  if (text.includes('\r') || !text.endsWith('\n')) throw new Error(`spec/${MANIFEST} at ${commit} is not LF-terminated lines`);
  const entries = {};
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const m = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!m) throw new Error(`a line of spec/${MANIFEST} at ${commit} is not "<sha256>  <name>": ${JSON.stringify(line)}`);
    entries[m[2]] = m[1];
  }
  return entries;
}

const loaded = new Map();

// The bytes of spec/<name> at `commit`, held to its line of
// spec/MANIFEST.sha256 at that commit; null where no checkout holds the
// commit. Bytes that do not hash to their line throw.
function specBytes(name, commit = SOURCE_COMMIT) {
  const key = `${commit}:${name}`;
  if (loaded.has(key)) return loaded.get(key);
  const checkout = litvmCheckout();
  const bytes = checkout === null ? null : shownAt(checkout, `spec/${name}`, commit);
  if (bytes !== null) {
    const entries = manifestAt(checkout, commit);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    if (entries === null || digest !== entries[name]) {
      throw new Error(`spec/${name} at ${commit} does not hash to its line of spec/${MANIFEST} at ${commit}`);
    }
  }
  loaded.set(key, bytes);
  return bytes;
}

// The parsed spec/<name> at `commit`, or null where no checkout holds it.
function specJson(name, commit = SOURCE_COMMIT) {
  const bytes = specBytes(name, commit);
  return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
}

// The skip reason of a test that reads spec/ at `commit` where no checkout
// holds the commit.
function notHeld(commit = SOURCE_COMMIT) {
  return `no pox-smart-contract-litvm checkout holding ${commit} (set ${LITVM_ENV})`;
}

module.exports = { LITVM_ENV, MANIFEST, SOURCE_COMMIT, litvmCheckout, manifestAt, notHeld, shownAt, specBytes, specJson };
