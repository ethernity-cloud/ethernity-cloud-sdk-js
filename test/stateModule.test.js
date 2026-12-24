// The nodenithy securelock's state module (ecld_state.js) and its local
// emulation (local/esr_local.js): the module exports no function that only
// the emulation or a test calls, none that sets the registry it reads, the
// landing of a run's records or the task caller; the texts of code 35 are
// the module's, under the Python module's names, and the template, the
// session's end and ecld-test read them from it. ecld-test runs over the
// emulation, which gives the module its registry and the landing of a run's
// records through what configure takes: a task that saves, and a task of
// another run that reads that state and saves on it.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SRC, freshModules } = require('./helpers/securelock_app');

const ROOT = path.join(__dirname, '..');
// The Python module's texts of code 35 (ecld_state.py FORGED_CALLER_TEXT,
// FORGED_RUN_TEXT).
const FORGED_CALLER_TEXT = 'SECURITY_VIOLATION: the task attempted to forge the state commit caller. The attested submitter was re-asserted.';
const FORGED_RUN_TEXT = 'SECURITY_VIOLATION: the task attempted to forge the state commit caller. The attested submitter was re-asserted and the task was terminated.';

test('the state module exports no override of its registry, no hook of a local landing and no setter of the task caller', () => {
  const { ecldState } = freshModules();
  for (const name of ['setContractOverride', 'setLocalCommitApply', 'setTaskCaller']) assert.ok(!(name in ecldState), name);
  assert.equal(typeof ecldState.configure, 'function');
  const source = fs.readFileSync(path.join(SRC, 'ecld_state.js'), 'utf8');
  assert.doesNotMatch(source, /_contractOverride|_localCommitApply|applyLocally/);
});

test('the texts of code 35 are the state module\'s, under the Python module\'s names; the template, the session\'s end and ecld-test hold none of their own', () => {
  const { ecldState } = freshModules();
  assert.equal(ecldState.FORGED_CALLER_TEXT, FORGED_CALLER_TEXT);
  assert.equal(ecldState.FORGED_RUN_TEXT, FORGED_RUN_TEXT);
  const text = (file) => fs.readFileSync(file, 'utf8');
  const count = (file) => text(file).split('the task attempted to forge').length - 1;
  assert.equal(count(path.join(SRC, 'ecld_state.js')), 2);
  for (const file of [path.join(SRC, 'securelock.js.tmpl'), path.join(SRC, 'etny_session_exec.js'), path.join(ROOT, 'test.js')]) {
    assert.equal(count(file), 0, file);
  }
  assert.ok(text(path.join(SRC, 'securelock.js.tmpl')).includes('this.task_result = ecld_state.FORGED_RUN_TEXT;'));
  assert.ok(text(path.join(SRC, 'etny_session_exec.js')).includes('[TaskStatus.SECURITY_VIOLATION, stateModule().FORGED_RUN_TEXT]'));
  assert.ok(text(path.join(SRC, 'ecld_state.js')).includes('data = FORGED_CALLER_TEXT;'));
  assert.ok(text(path.join(ROOT, 'test.js')).includes('resultRaw = esr.ecldState.FORGED_RUN_TEXT;'));
});

test('ecld-test runs a task that saves over the emulation, and a task of another run reads that state and saves on it', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-test-state-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src', 'serverless'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'serverless', 'backend.js'), [
    "const ecldState = require('../ecld_state');",
    'async function inc() {',
    "  return (await new ecldState.StateRegistry().commit('counter', (c) => ({ n: (c.n || 0) + 1 }))).n;",
    '}',
    'async function read() {',
    "  return (await new ecldState.StateRegistry().get('counter')).n;",
    '}',
    'module.exports = { inc, read };',
    '',
  ].join('\n'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|esr_.*|wallet_address|node_path)$/i.test(k)));
  // The data of the result of one run of ecld-test with `payload`.
  const run = (payload) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'test.js'), payload], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const result = /^result {3}: (.*)$/m.exec(r.stdout);
    assert.ok(result, r.stdout);
    return JSON.parse(JSON.parse(result[1])).data;
  };
  assert.equal(run('inc()'), 1);
  assert.equal(run('read()'), 1);
  assert.equal(run('inc()'), 2);
  assert.equal(run('read()'), 2);
});
