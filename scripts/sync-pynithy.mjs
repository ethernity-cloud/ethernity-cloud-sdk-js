#!/usr/bin/env node
// Mirrors the Python SDK's securelock into this package at one commit of
// ethernity-cloud-sdk-py, PYTHON_SDK_COMMIT: the tree
// ethernity_cloud_sdk_py/commands/pynithy/build/securelock into
// pynithy/build/securelock (its Dockerfile.base.tpl, Dockerfile.tpl,
// requirements.txt, scripts/, src/ and fixed-start/), and the session
// template ethernity_cloud_sdk_py/commands/pynithy/run/etny-securelock-test.yaml.tpl
// into pynithy/run/etny-securelock-test.yaml.tpl. `__pycache__` directories
// and `*.pyc` files are build leftovers and are never copied or compared.
//
//   node scripts/sync-pynithy.mjs [--check] [<path to ethernity-cloud-sdk-py>]
//
// The files are the commit's blobs, never a checkout's working files: the
// script lists them with `git ls-tree` and reads each with
// `git show <commit>:<path>` in the checkout, whatever branch its folder
// stands on, into a directory of its own under the system's temporary
// folder, removed at its end. The checkout is the argument, else the
// environment variable ETHERNITY_CLOUD_SDK_PY, else the sibling checkout
// ../ethernity-cloud-sdk-py; one that does not hold the commit ends the
// script with status 2. `--check` lists what differs and exits 1, or says in
// one line that nothing does and exits 0; without it the script writes each
// missing or differing file with the blob's bytes and removes each file of
// the mirror the commit does not hold. test/pynithyMirror.test.js runs the
// same comparison.
//
// A text file is compared with CR LF read as LF: this repository stores the
// mirror with LF (.gitattributes `* text=auto eol=lf`), so a CR LF of a
// working file is checkout conversion, not content. A file with a NUL byte
// in its first 8000 bytes is binary (git's text=auto rule) and is compared
// raw.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The commit of ethernity-cloud-sdk-py the mirror is.
export const PYTHON_SDK_COMMIT = '6c1edf0';
export const ENV_VAR = 'ETHERNITY_CLOUD_SDK_PY';
export const DEFAULT_SDK_PY = path.join(ROOT, '..', 'ethernity-cloud-sdk-py');
// The commit's paths of the tree and of the session template, as git names them.
export const SOURCE_TREE = 'ethernity_cloud_sdk_py/commands/pynithy/build/securelock';
export const SOURCE_TEMPLATE = 'ethernity_cloud_sdk_py/commands/pynithy/run/etny-securelock-test.yaml.tpl';
export const MIRROR_DIR = path.join(ROOT, 'pynithy', 'build', 'securelock');
export const MIRROR_TEMPLATE = path.join(ROOT, 'pynithy', 'run', 'etny-securelock-test.yaml.tpl');
export const ENTRIES = ['Dockerfile.base.tpl', 'Dockerfile.tpl', 'requirements.txt', 'scripts', 'src', 'fixed-start'];

// The mirror's two places as this repository names them, in what the
// script prints.
const MIRROR_NAME = 'pynithy/build/securelock';
const TEMPLATE_NAME = 'pynithy/run/etny-securelock-test.yaml.tpl';

export function pythonSdkDir(env = process.env) {
  return path.resolve(env[ENV_VAR] || DEFAULT_SDK_PY);
}

function ignored(name) {
  return name === '__pycache__' || name.endsWith('.pyc');
}

function walk(dir, rel, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored(entry.name)) continue;
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), relPath, out);
    else if (entry.isFile()) out.push(relPath);
  }
}

/** The relative paths (forward slashes, sorted) of every file under ENTRIES in `dir`. */
export function listTree(dir) {
  const out = [];
  for (const entry of ENTRIES) {
    const p = path.join(dir, entry);
    if (!fs.existsSync(p)) continue;
    if (fs.statSync(p).isDirectory()) walk(p, entry, out);
    else out.push(entry);
  }
  return out.sort();
}

export function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

/** The bytes git compares: a text file with CR LF read as LF, a binary file as is. */
export function comparable(buf) {
  if (isBinary(buf)) return buf;
  return Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}

export function sameContent(a, b) {
  return comparable(a).equals(comparable(b));
}

/**
 * { missing, extra, differing }: files of the source tree absent from the
 * mirror, files of the mirror absent from the source, and files whose content
 * differs. All three empty means the mirror equals the source.
 */
export function compareTrees(source, mirror) {
  const sourceFiles = listTree(source);
  const mirrorFiles = new Set(listTree(mirror));
  const result = { missing: [], extra: [], differing: [] };
  for (const rel of sourceFiles) {
    if (!mirrorFiles.has(rel)) { result.missing.push(rel); continue; }
    const a = fs.readFileSync(path.join(source, rel));
    const b = fs.readFileSync(path.join(mirror, rel));
    if (!sameContent(a, b)) result.differing.push(rel);
  }
  for (const rel of mirrorFiles) {
    if (!sourceFiles.includes(rel)) result.extra.push(rel);
  }
  return result;
}

/** Copies every missing or differing file raw and removes every extra one. */
export function syncTree(source, mirror) {
  const diff = compareTrees(source, mirror);
  const copied = [...diff.missing, ...diff.differing].sort();
  for (const rel of copied) {
    const dest = path.join(mirror, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(source, rel), dest);
  }
  for (const rel of diff.extra) fs.rmSync(path.join(mirror, rel));
  return { copied, removed: diff.extra };
}

// A checkout that does not hold the commit, or a commit that holds neither
// the tree nor the session template; its message is the sentence the script
// prints.
class CommitNotHeld extends Error {}

// The bytes git prints for `args` in the checkout `sdkPy`.
const git = (sdkPy, args) => execFileSync('git', ['-C', sdkPy, ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });

// The paths of the commit's files of the tree and the session template, as
// git names them. Throws CommitNotHeld where git lists no session template
// or no file of the tree.
function commitFiles(sdkPy, commit) {
  let listed;
  try {
    listed = git(sdkPy, ['ls-tree', '-r', '--name-only', '-z', commit, '--', SOURCE_TREE, SOURCE_TEMPLATE]).toString('utf8');
  } catch (e) {
    // git ends with status 128 where the folder holds no repository, or the
    // repository no such commit.
    listed = '';
  }
  const files = listed.split('\0').filter(Boolean);
  if (!files.includes(SOURCE_TEMPLATE) || !files.some((file) => file.startsWith(`${SOURCE_TREE}/`))) {
    throw new CommitNotHeld(`no checkout of ethernity-cloud-sdk-py that holds its commit ${commit} with ${SOURCE_TREE} `
      + `is at ${sdkPy} (pass the path of one, or set ${ENV_VAR})`);
  }
  return files;
}

// Calls `fn({ tree, template })` with the commit's files read as blobs into a
// directory under the system's temporary folder: the tree at `tree`, the
// session template at `template`. The directory is removed when `fn` ends.
function withCommit(sdkPy, commit, fn) {
  const files = commitFiles(sdkPy, commit);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-pynithy-'));
  try {
    const tree = path.join(dir, 'securelock');
    const template = path.join(dir, path.posix.basename(SOURCE_TEMPLATE));
    for (const file of files) {
      const dest = file === SOURCE_TEMPLATE ? template : path.join(tree, ...file.slice(SOURCE_TREE.length + 1).split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, git(sdkPy, ['show', `${commit}:${file}`]));
    }
    return fn({ tree, template });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 'missing' where the mirror holds no session template, 'differing' where
// its content is not the commit's, null where it is.
function templateDiff(source, mirror) {
  if (!fs.existsSync(mirror)) return 'missing';
  return sameContent(fs.readFileSync(source), fs.readFileSync(mirror)) ? null : 'differing';
}

function describe(diff, template) {
  const lines = [];
  for (const rel of diff.missing) lines.push(`missing in mirror: ${MIRROR_NAME}/${rel}`);
  if (template === 'missing') lines.push(`missing in mirror: ${TEMPLATE_NAME}`);
  for (const rel of diff.extra) lines.push(`not in the Python SDK: ${MIRROR_NAME}/${rel}`);
  for (const rel of diff.differing) lines.push(`differs: ${MIRROR_NAME}/${rel}`);
  if (template === 'differing') lines.push(`differs: ${TEMPLATE_NAME}`);
  return lines;
}

function checkMirror({ tree, template }) {
  const lines = describe(compareTrees(tree, MIRROR_DIR), templateDiff(template, MIRROR_TEMPLATE));
  if (!lines.length) {
    console.log(`${MIRROR_NAME} and ${TEMPLATE_NAME} are ethernity-cloud-sdk-py's at ${PYTHON_SDK_COMMIT}`);
    return 0;
  }
  for (const line of lines) console.log(line);
  return 1;
}

function syncMirror({ tree, template }) {
  const { copied, removed } = syncTree(tree, MIRROR_DIR);
  const written = copied.map((rel) => `${MIRROR_NAME}/${rel}`);
  if (templateDiff(template, MIRROR_TEMPLATE) !== null) {
    fs.copyFileSync(template, MIRROR_TEMPLATE);
    written.push(TEMPLATE_NAME);
  }
  for (const name of written) console.log(`copied ${name}`);
  for (const rel of removed) console.log(`removed ${MIRROR_NAME}/${rel}`);
  console.log(`${written.length} copied, ${removed.length} removed: ethernity-cloud-sdk-py ${PYTHON_SDK_COMMIT}`);
  return 0;
}

function main(argv) {
  const check = argv.includes('--check');
  const arg = argv.find((a) => !a.startsWith('--'));
  const sdkPy = arg ? path.resolve(arg) : pythonSdkDir();
  try {
    return withCommit(sdkPy, PYTHON_SDK_COMMIT, check ? checkMirror : syncMirror);
  } catch (e) {
    if (!(e instanceof CommitNotHeld)) throw e;
    console.error(e.message);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
