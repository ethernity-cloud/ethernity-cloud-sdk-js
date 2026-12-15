// The pox-smart-contract-litvm checkout the tests read the spec round's
// commit from, and `git show <commit>:<path>` in it. A spec/ file is read
// from its local copy in test/fixtures, else with `git show` from the
// checkout and then written to its local copy; it is held to its line of
// spec/MANIFEST.sha256 at the same commit, read the same way, and a file that
// does not hash to its line throws. Where neither a local copy nor a checkout
// holds the commit the tests skip. The local copies are ignored by git
// (.gitignore) and never committed.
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
const REPOSITORY = path.resolve(__dirname, '..', '..');
// The directory of the local copies of SOURCE_COMMIT's spec/ files.
const COPY_DIR = path.join(REPOSITORY, 'test', 'fixtures');

// POX_SMART_CONTRACT_LITVM, else the first pox-smart-contract-litvm beside
// this repository or beside a directory above it; null when none holds a
// .git.
function litvmCheckout() {
  const candidates = [];
  if (process.env[LITVM_ENV]) candidates.push(path.resolve(process.env[LITVM_ENV]));
  for (let dir = REPOSITORY; ; dir = path.dirname(dir)) {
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

// The path of the local copy of spec/<name> at SOURCE_COMMIT.
function copyPath(name) {
  return path.join(COPY_DIR, name);
}

// spec/<name> at SOURCE_COMMIT as { bytes, file, local }: its local copy,
// else the checkout's; null where neither holds it.
function found(name) {
  const file = copyPath(name);
  if (fs.existsSync(file)) return { bytes: fs.readFileSync(file), file, local: true };
  const checkout = litvmCheckout();
  const bytes = checkout === null ? null : shownAt(checkout, `spec/${name}`);
  return bytes === null ? null : { bytes, file, local: false };
}

// Writes the bytes the checkout answered to their local copy, through a file
// of this process renamed into place, so that a test process running beside
// this one reads either no copy or the whole of it.
function keep({ bytes, file, local }) {
  if (local) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.part`;
  fs.writeFileSync(part, bytes);
  try {
    fs.renameSync(part, file);
  } catch (e) {
    fs.rmSync(part, { force: true });
    if (!fs.existsSync(file)) throw e;
  }
}

let manifest;

// The entries { name: sha256 } of spec/MANIFEST.sha256 at SOURCE_COMMIT, its
// local copy else the checkout's (then written to the local copy); null where
// neither holds it. The manifest is sha256sum text: LF lines, the last one
// ended, each "<sha256>  <name>".
function specManifest() {
  if (manifest !== undefined) return manifest;
  const read = found(MANIFEST);
  if (read === null) {
    manifest = null;
    return manifest;
  }
  const text = read.bytes.toString('latin1');
  if (text.includes('\r') || !text.endsWith('\n')) throw new Error(`spec/${MANIFEST} at ${SOURCE_COMMIT} is not LF-terminated lines`);
  const entries = {};
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const m = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!m) throw new Error(`a line of spec/${MANIFEST} at ${SOURCE_COMMIT} is not "<sha256>  <name>": ${JSON.stringify(line)}`);
    entries[m[2]] = m[1];
  }
  keep(read);
  manifest = entries;
  return manifest;
}

const loaded = new Map();

// The bytes of spec/<name> at SOURCE_COMMIT, its local copy else the
// checkout's (then written to the local copy), held to its line of
// spec/MANIFEST.sha256 at that commit; null where neither holds it. Bytes
// that do not hash to their line throw.
function specBytes(name) {
  if (loaded.has(name)) return loaded.get(name);
  const read = found(name);
  if (read !== null) {
    const entries = specManifest();
    const digest = crypto.createHash('sha256').update(read.bytes).digest('hex');
    if (entries === null || digest !== entries[name]) {
      throw new Error(`${read.local ? read.file : `spec/${name}`} does not hash to its line of spec/${MANIFEST} at ${SOURCE_COMMIT}`);
    }
    keep(read);
  }
  const bytes = read === null ? null : read.bytes;
  loaded.set(name, bytes);
  return bytes;
}

// The parsed spec/<name> at SOURCE_COMMIT, or null where neither a local copy
// nor a checkout holds it.
function specJson(name) {
  const bytes = specBytes(name);
  return bytes === null ? null : JSON.parse(bytes.toString('utf8'));
}

// The skip reason of a test that reads spec/ where neither a local copy nor a
// checkout holds SOURCE_COMMIT.
function notHeld() {
  return `no local copy and no pox-smart-contract-litvm checkout holding ${SOURCE_COMMIT} (set ${LITVM_ENV})`;
}

module.exports = {
  COPY_DIR, LITVM_ENV, MANIFEST, REPOSITORY, SOURCE_COMMIT,
  copyPath, litvmCheckout, notHeld, shownAt, specBytes, specJson, specManifest
};
