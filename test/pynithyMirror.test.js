// pynithy/build/securelock and pynithy/run/etny-securelock-test.yaml.tpl are
// the Python SDK's securelock tree and session template at one commit of
// ethernity-cloud-sdk-py, PYTHON_SDK_COMMIT of scripts/sync-pynithy.mjs,
// which writes them from that commit's blobs. The script's --check is run
// against the checkout ETHERNITY_CLOUD_SDK_PY names, else the sibling
// ../ethernity-cloud-sdk-py, read by commit whatever branch its folder stands
// on, and the test skips where no checkout holds the commit. The mirror's
// names, the script's end where a checkout does not hold the commit, and
// the comparison itself on a scratch tree are checked on every host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PYTHON_SDK_COMMIT, ENV_VAR, ENTRIES, MIRROR_DIR, MIRROR_TEMPLATE, pythonSdkDir, listTree, compareTrees, syncTree, sameContent,
} from '../scripts/sync-pynithy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'sync-pynithy.mjs');
const EQUAL = { missing: [], extra: [], differing: [] };
// The files of the mirror that are no file of the Python SDK's tree at
// PYTHON_SDK_COMMIT.
const NOT_THE_COMMIT_S = ['src/esr_local.py', 'src/etny_crypto.py', 'src/image_registry.abi', 'src/local_api.py', 'src/suite2.py'];

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pynithy-mirror-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

// The script run with `args`, `env` added to the test's environment.
const sync = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

// The SHA-256 of every file of the mirror and of its session template, by path.
const mirrorDigests = () => Object.fromEntries([...listTree(MIRROR_DIR).map((rel) => [rel, path.join(MIRROR_DIR, rel)]), ['template', MIRROR_TEMPLATE]]
  .map(([rel, file]) => [rel, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));

test('the mirror is the Python SDK\'s securelock tree and session template at PYTHON_SDK_COMMIT', (t) => {
  const r = sync(['--check', pythonSdkDir()]);
  if (r.status === 2) {
    t.skip(r.stderr.trim());
    return;
  }
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}run node scripts/sync-pynithy.mjs`);
  assert.equal(r.stdout, `pynithy/build/securelock and pynithy/run/etny-securelock-test.yaml.tpl are ethernity-cloud-sdk-py's at ${PYTHON_SDK_COMMIT}\n`);
});

test('the mirror holds the six entries, requirements.txt, src/payload_form.py, the four fixed-start/ names and the three scripts, none of the five files the commit does not hold and no build leftover', () => {
  const files = listTree(MIRROR_DIR);
  assert.deepEqual(ENTRIES, ['Dockerfile.base.tpl', 'Dockerfile.tpl', 'requirements.txt', 'scripts', 'src', 'fixed-start']);
  for (const entry of ENTRIES) assert.ok(files.some((f) => f === entry || f.startsWith(`${entry}/`)), entry);
  assert.ok(files.includes('requirements.txt'));
  assert.ok(files.includes('src/payload_form.py'));
  assert.deepEqual(files.filter((f) => f.startsWith('fixed-start/')).sort(),
    ['fixed-start/elf_needed.sh', 'fixed-start/fixed_start.c', 'fixed-start/securelock.h', 'fixed-start/tree_digest.sh']);
  for (const script of ['binary-fs-build.sh', 'enclave-root.sh', 'pyfreeze.sh']) assert.ok(files.includes(`scripts/${script}`), script);
  for (const file of NOT_THE_COMMIT_S) assert.ok(!files.includes(file), file);
  assert.ok(fs.existsSync(MIRROR_TEMPLATE));
  assert.ok(!files.some((f) => f.includes('__pycache__') || f.endsWith('.pyc')));
});

test('a checkout that does not hold the commit ends the script with status 2 and one sentence that names the commit, the checkout and the variable, nothing written', (t) => {
  // This repository holds no commit of the Python SDK, and a scratch folder
  // outside every repository holds none.
  const outside = scratch(t);
  const before = mirrorDigests();
  for (const [dir, env] of [[ROOT, {}], [outside, { GIT_CEILING_DIRECTORIES: path.dirname(outside) }]]) {
    for (const args of [['--check', dir], [dir]]) {
      const r = sync(args, env);
      assert.equal(r.status, 2, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, '');
      const lines = r.stderr.split('\n').filter(Boolean);
      assert.equal(lines.length, 1, r.stderr);
      for (const word of [PYTHON_SDK_COMMIT, dir, ENV_VAR]) assert.ok(lines[0].includes(word), `${word}: ${lines[0]}`);
    }
  }
  assert.deepEqual(mirrorDigests(), before);
});

test('a changed byte, a missing file and an extra file are each reported', (t) => {
  const source = scratch(t);
  const mirror = scratch(t);
  put(source, 'Dockerfile.tpl', 'FROM a\n');
  put(source, 'src/a.py', 'x = 1\n');
  put(source, 'src/only-source.py', 'y = 2\n');
  put(mirror, 'Dockerfile.tpl', 'FROM a\n');
  put(mirror, 'src/a.py', 'x = 2\n');
  put(mirror, 'src/only-mirror.py', 'z = 3\n');
  put(mirror, 'src/__pycache__/a.cpython-311.pyc', Buffer.from([0, 1, 2]));
  assert.deepEqual(compareTrees(source, mirror), {
    missing: ['src/only-source.py'],
    extra: ['src/only-mirror.py'],
    differing: ['src/a.py'],
  });
});

test('CR LF reads as LF in a text file; a binary file is compared raw', () => {
  assert.ok(sameContent(Buffer.from('a\r\nb\r\n'), Buffer.from('a\nb\n')));
  assert.ok(!sameContent(Buffer.from('a\nb\n'), Buffer.from('a\nc\n')));
  const bin = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0x0d, 0x0a]);
  const binLf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0x0a]);
  assert.ok(sameContent(bin, Buffer.from(bin)));
  assert.ok(!sameContent(bin, binLf));
});

test('syncTree copies the missing and differing files and removes the extra ones', (t) => {
  const source = scratch(t);
  const mirror = scratch(t);
  put(source, 'Dockerfile.base.tpl', 'FROM base\n');
  put(source, 'scripts/run.sh', '#!/bin/sh\n');
  put(source, 'src/a.py', 'x = 1\n');
  put(source, 'src/same.py', 's = 0\n');
  put(mirror, 'src/a.py', 'x = 2\n');
  put(mirror, 'src/same.py', 's = 0\r\n');
  put(mirror, 'src/stale.py', 'gone\n');
  const result = syncTree(source, mirror);
  assert.deepEqual(result, {
    copied: ['Dockerfile.base.tpl', 'scripts/run.sh', 'src/a.py'],
    removed: ['src/stale.py'],
  });
  assert.deepEqual(compareTrees(source, mirror), EQUAL);
  assert.equal(fs.readFileSync(path.join(mirror, 'src/a.py'), 'utf8'), 'x = 1\n');
  assert.equal(fs.readFileSync(path.join(mirror, 'src/same.py'), 'utf8'), 's = 0\r\n');
  assert.ok(!fs.existsSync(path.join(mirror, 'src/stale.py')));
});
