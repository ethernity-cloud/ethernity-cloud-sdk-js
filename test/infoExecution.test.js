// ecld-info's execution section: the execution object of the EXEC_* keys of
// .env with addDORequestV2's relaysPerHour by execution-spec.json's
// relays.rule (execution.js relaysPerHour), whether saved state is on, and an
// invalid key reported with its message. `ecld-info execution` reads .env
// alone.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { sectionExecution } = require('../info.js');

const ROOT = path.join(__dirname, '..');

test('the relays per hour are the rule\'s: none for a plain task without a commit, the commits over the hours, a session\'s inputs, close row and save rows over the hours', () => {
  assert.equal(sectionExecution({}).relays_per_hour, 0);
  assert.equal(sectionExecution({ EXEC_ESR_EXPECTED_COMMITS: '3', EXEC_DURATION_HOURS: '2' }).relays_per_hour, 2);
  const session = sectionExecution({ EXEC_MODE: 'session', EXEC_DURATION_HOURS: '3', EXEC_SESSION_EXPECTED_INPUTS: '5', EXEC_ESR_EXPECTED_COMMITS: '40' });
  assert.equal(session.relays_per_hour, 3);
  assert.equal(session.esr_enabled, false);
  assert.equal(sectionExecution({ ESR_ENABLED: 'YES' }).esr_enabled, true);
  assert.deepEqual(sectionExecution({ EXEC_ESR_EXPECTED_NEW_KEYS: '1' }), {
    source: '.env EXEC_*',
    error: 'execution.esr.expectedNewKeys must be an integer between 0 and execution.esr.expectedCommits',
  });
});

test('ecld-info execution prints the section from .env, the rule named beside the figure', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-info-execution-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), 'EXEC_MODE=session\nEXEC_DURATION_HOURS=3\nEXEC_SESSION_EXPECTED_INPUTS=5\nEXEC_ESR_EXPECTED_COMMITS=40\nEXEC_ESR_EXPECTED_NEW_KEYS=2\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(exec_.*|esr_.*|blockchain_network)$/i.test(k)));
  const text = spawnSync(process.execPath, [path.join(ROOT, 'info.js'), 'execution'], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^ {2}esr: {10}expected commits 40, expected new keys 2 \(ESR disabled\)$/m);
  assert.match(text.stdout, /^ {2}relays\/hour: {2}3 \(ceil\(\(expected inputs \+ 1 \+ floor\(expected commits \/ 16\)\) \/ hours\)\)$/m);
  const json = spawnSync(process.execPath, [path.join(ROOT, 'info.js'), 'execution', '--json'], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(json.status, 0, json.stderr);
  const x = JSON.parse(json.stdout);
  assert.equal(x.relays_per_hour, 3);
  assert.deepEqual(x.execution.esr, { expectedCommits: 40, expectedNewKeys: 2 });
});

test('ecld-info execution of an EXEC_* key outside the schema prints the section\'s error and ends with status 1, with --json too', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-info-execution-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, '.env'), 'EXEC_MODE=batch\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(exec_.*|esr_.*|blockchain_network)$/i.test(k)));
  const text = spawnSync(process.execPath, [path.join(ROOT, 'info.js'), 'execution'], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(text.status, 1, text.stderr);
  assert.match(text.stdout, /^ {2}invalid: {6}execution\.mode must be "task" or "session"$/m);
  const json = spawnSync(process.execPath, [path.join(ROOT, 'info.js'), 'execution', '--json'], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(json.status, 1, json.stderr);
  assert.equal(JSON.parse(json.stdout).error, 'execution.mode must be "task" or "session"');
});
