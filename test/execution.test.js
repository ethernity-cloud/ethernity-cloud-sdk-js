// execution.js against pox-smart-contract-litvm spec/execution-spec.json at
// SOURCE_COMMIT (test/helpers/litvmCheckout.js): the defaults, the three
// normalization cases, the thirteen validation cases with their exact
// messages, the EXEC_* parsing of fromEnv and the eleven EXEC_* strings of
// toEnv, and relaysPerHour by the file's relays.rule over its seven cases.
// The tests that read the file skip where no checkout holds the commit.
const test = require('node:test');
const assert = require('node:assert/strict');
const { notHeld, specJson } = require('./helpers/litvmCheckout');

const spec = specJson('execution-spec.json');
const skip = spec === null && notHeld();
const execution = require('../execution.js');

test('DEFAULTS equal the fixture defaults and validate() of nothing returns them', { skip }, () => {
  assert.deepEqual(execution.DEFAULTS, spec.defaults);
  assert.deepEqual(execution.validate(undefined), spec.defaults);
  assert.deepEqual(execution.validate({}), spec.defaults);
  assert.deepEqual(execution.validate({ session: {}, esr: {} }), spec.defaults);
});

test('the schema keys, types, bounds and defaults are the fixture schema', { skip }, () => {
  assert.deepEqual(execution.SCHEMA.map((f) => f.key), spec.schema.map((f) => f.key));
  for (const [i, f] of spec.schema.entries()) {
    const ours = execution.SCHEMA[i];
    assert.equal(ours.type, f.type, f.key);
    if (f.values) assert.deepEqual(ours.values, f.values, f.key);
    if (f.min !== undefined) assert.equal(ours.min, f.min, f.key);
    if (f.max !== undefined) assert.equal(ours.max, f.max, f.key);
    assert.equal(ours.max === undefined, f.max === undefined, f.key);
  }
});

test('the file holds three normalization cases, thirteen validation cases and seven relays cases, each replayed below', { skip }, () => {
  assert.equal(spec.normalization.cases.length, 3);
  assert.equal(spec.validationCases.length, 13);
  assert.equal(spec.relays.cases.length, 7);
});

for (const c of spec === null ? [] : spec.normalization.cases) {
  test(`normalize: ${c.name}`, () => {
    assert.deepEqual(execution.normalize(c.input), c.output);
  });
}

for (const c of spec === null ? [] : spec.validationCases) {
  test(`validate: ${c.name}`, () => {
    assert.throws(() => execution.validate(c.input), { message: c.error });
  });
}

for (const c of spec === null ? [] : spec.relays.cases) {
  test(`relaysPerHour: ${c.name}`, () => {
    const given = { mode: c.mode, durationHours: c.durationHours, session: { expectedInputs: c.expectedInputs }, esr: { expectedCommits: c.expectedCommits } };
    assert.equal(execution.relaysPerHour(given), c.relaysPerHour);
  });
}

test('null is not a value: it fails the key\'s own check', { skip }, () => {
  assert.throws(() => execution.validate({ mode: null }), { message: spec.validationCases[0].error });
  assert.throws(() => execution.validate({ durationHours: null }), { message: spec.validationCases[1].error });
  assert.throws(() => execution.validate({ session: { keepOpen: null } }),
    { message: 'execution.session.keepOpen must be true or false' });
  assert.throws(() => execution.validate({ session: null }), { message: 'execution.session must be an object' });
});

test('an unknown key inside a block, a non-object and a string number are refused', { skip }, () => {
  assert.throws(() => execution.validate({ session: { expectedInput: 2 } }),
    { message: 'execution.session has an unknown key "expectedInput"' });
  assert.throws(() => execution.validate({ esr: { commits: 2 } }),
    { message: 'execution.esr has an unknown key "commits"' });
  assert.throws(() => execution.validate('task'), { message: 'execution must be an object' });
  assert.throws(() => execution.validate({ parallelism: '2' }), { message: spec.validationCases[3].error });
});

test('the session block is checked in both modes; renew needs a renewal in mode task too', { skip }, () => {
  assert.throws(() => execution.validate({ session: { renew: true } }), { message: spec.validationCases[8].error });
  const out = execution.validate({ session: { renew: true, maxRenewals: 2, keepOpen: true } });
  assert.deepEqual(out.session, { expectedInputs: 1, keepOpen: true, renew: true, maxRenewals: 2 });
  assert.equal(out.mode, 'task');
});

test('checks run in schema order: the first failing key names the error', { skip }, () => {
  assert.throws(() => execution.validate({ headroomPercent: 101, durationHours: 0 }),
    { message: spec.validationCases[1].error });
});

test('unknown keys at every level are checked before any value', () => {
  assert.throws(() => execution.validate({ durationHours: 0, session: { foo: 1 } }),
    { message: 'execution.session has an unknown key "foo"' });
  assert.throws(() => execution.validate({ durationHours: 0, esr: { foo: 1 } }),
    { message: 'execution.esr has an unknown key "foo"' });
  assert.throws(() => execution.validate({ session: { foo: 1 }, bar: 1 }),
    { message: 'execution has an unknown key "bar"' });
});

test('an execution object with maxCu is refused as an unknown key, by validate and normalize', () => {
  assert.throws(() => execution.validate({ maxCu: 150 }), { message: 'execution has an unknown key "maxCu"' });
  assert.throws(() => execution.validate({ maxCu: 150, maxGflops: 150 }),
    { message: 'execution has an unknown key "maxCu"' });
  assert.throws(() => execution.normalize({ duration: 1, execution: { maxCu: 0 } }),
    { message: 'execution has an unknown key "maxCu"' });
  assert.equal(execution.validate({ maxGflops: 150 }).maxGflops, 150);
});

test('normalize refuses a resources argument that is not an object', () => {
  for (const bad of [undefined, null, 'nonsense', 3, [], true]) {
    assert.throws(() => execution.normalize(bad), { message: 'resources must be an object' });
  }
});

test('ENV_KEYS are the eleven EXEC_* keys in schema order', { skip }, () => {
  assert.deepEqual(execution.ENV_KEYS.map(([name]) => name), [
    'EXEC_MODE', 'EXEC_DURATION_HOURS', 'EXEC_PARALLELISM', 'EXEC_MAX_GFLOPS', 'EXEC_HEADROOM_PERCENT',
    'EXEC_SESSION_EXPECTED_INPUTS', 'EXEC_SESSION_KEEP_OPEN', 'EXEC_SESSION_RENEW',
    'EXEC_SESSION_MAX_RENEWALS', 'EXEC_ESR_EXPECTED_COMMITS', 'EXEC_ESR_EXPECTED_NEW_KEYS',
  ]);
  assert.deepEqual(execution.ENV_KEYS.map(([, key]) => key), spec.schema.map((f) => f.key));
  assert.equal(execution.ENV_PREFIX, 'EXEC_');
  assert.ok(execution.ENV_KEYS.every(([name]) => name.startsWith(execution.ENV_PREFIX)));
});

const EXECUTION_VARIABLES = 'EXEC_MODE, EXEC_DURATION_HOURS, EXEC_PARALLELISM, EXEC_MAX_GFLOPS, '
  + 'EXEC_HEADROOM_PERCENT, EXEC_SESSION_EXPECTED_INPUTS, EXEC_SESSION_KEEP_OPEN, EXEC_SESSION_RENEW, '
  + 'EXEC_SESSION_MAX_RENEWALS, EXEC_ESR_EXPECTED_COMMITS, EXEC_ESR_EXPECTED_NEW_KEYS';

test('an execution env carrying EXEC_MAX_CU is refused naming the key and listing the execution variables', () => {
  const message = `execution has an unknown variable "EXEC_MAX_CU" (the execution variables: ${EXECUTION_VARIABLES})`;
  assert.throws(() => execution.fromEnv({ EXEC_MAX_CU: '150' }), { message });
  assert.throws(() => execution.fromEnv({ EXEC_MAX_CU: '' }), { message });
  assert.throws(() => execution.fromEnv({ EXEC_MAX_GFLOPS: '150', EXEC_MAX_CU: '150', PROJECT_NAME: 'demo' }), { message });
  assert.throws(() => execution.fromEnv({ EXEC_ZZ: '1', EXEC_MAX_CU: '1' }), { message });
  assert.deepEqual(execution.fromEnv({ EXEC_MAX_GFLOPS: '150', MAX_CU: '1', XEXEC_MAX_CU: '1' }), { maxGflops: 150 });
});

test('a prefixed set refuses an unknown variable of its own prefix and ignores the bare one', () => {
  const listed = EXECUTION_VARIABLES.split(', ').map((name) => `ECLD_${name}`).join(', ');
  assert.throws(() => execution.fromEnv({ ECLD_EXEC_MAX_CU: '150' }, 'ECLD_'),
    { message: `execution has an unknown variable "ECLD_EXEC_MAX_CU" (the execution variables: ${listed})` });
  assert.deepEqual(execution.fromEnv({ ECLD_EXEC_MAX_GFLOPS: '150', EXEC_MAX_CU: '1' }, 'ECLD_'), { maxGflops: 150 });
});

test('fromEnv parses the EXEC_* strings to numbers and booleans and skips blank ones', () => {
  const env = {
    EXEC_MODE: 'session', EXEC_DURATION_HOURS: '3', EXEC_PARALLELISM: ' 2 ', EXEC_MAX_GFLOPS: '',
    EXEC_HEADROOM_PERCENT: '10', EXEC_SESSION_EXPECTED_INPUTS: '5', EXEC_SESSION_KEEP_OPEN: 'true',
    EXEC_SESSION_RENEW: '1', EXEC_SESSION_MAX_RENEWALS: '2', EXEC_ESR_EXPECTED_COMMITS: '4',
    EXEC_ESR_EXPECTED_NEW_KEYS: '3', PROJECT_NAME: 'demo',
  };
  assert.deepEqual(execution.fromEnv(env), {
    mode: 'session', durationHours: 3, parallelism: 2, headroomPercent: 10,
    session: { expectedInputs: 5, keepOpen: true, renew: true, maxRenewals: 2 },
    esr: { expectedCommits: 4, expectedNewKeys: 3 },
  });
  assert.deepEqual(execution.fromEnv({}), {});
  assert.deepEqual(execution.fromEnv({ EXEC_SESSION_KEEP_OPEN: 'no', EXEC_SESSION_RENEW: 'off' }),
    { session: { keepOpen: false, renew: false } });
});

test('fromEnv keeps a string it cannot parse so validate names the key', { skip }, () => {
  assert.throws(() => execution.validate(execution.fromEnv({ EXEC_DURATION_HOURS: 'two' })),
    { message: spec.validationCases[1].error });
  assert.throws(() => execution.validate(execution.fromEnv({ EXEC_SESSION_KEEP_OPEN: 'maybe' })),
    { message: 'execution.session.keepOpen must be true or false' });
  assert.throws(() => execution.validate(execution.fromEnv({ EXEC_DURATION_HOURS: '1.5' })),
    { message: spec.validationCases[1].error });
});

test('fromEnv parses decimal integers and fractions only: an exponent or a bare trailing point is kept', { skip }, () => {
  assert.deepEqual(execution.fromEnv({ EXEC_PARALLELISM: '+3', EXEC_MAX_GFLOPS: '0', EXEC_DURATION_HOURS: '1.5' }),
    { parallelism: 3, maxGflops: 0, durationHours: 1.5 });
  assert.deepEqual(execution.fromEnv({ EXEC_PARALLELISM: '1e2', EXEC_MAX_GFLOPS: '3.', EXEC_DURATION_HOURS: '.5' }),
    { parallelism: '1e2', maxGflops: '3.', durationHours: '.5' });
  assert.throws(() => execution.validate(execution.fromEnv({ EXEC_PARALLELISM: '1e2' })),
    { message: spec.validationCases[3].error });
  assert.throws(() => execution.validate(execution.fromEnv({ EXEC_MAX_GFLOPS: '3.' })),
    { message: spec.validationCases[4].error });
});

test('fromEnv reads a prefixed set (ecld-init\'s ECLD_EXEC_*)', () => {
  assert.deepEqual(execution.fromEnv({ ECLD_EXEC_MODE: 'session', EXEC_MODE: 'task' }, 'ECLD_'), { mode: 'session' });
});

test('toEnv writes every EXEC_* key of the completed object, and fromEnv reads it back', { skip }, () => {
  const strings = execution.toEnv({ mode: 'session', session: { expectedInputs: 5, renew: true, maxRenewals: 1 } });
  assert.deepEqual(strings, {
    EXEC_MODE: 'session', EXEC_DURATION_HOURS: '1', EXEC_PARALLELISM: '1', EXEC_MAX_GFLOPS: '0',
    EXEC_HEADROOM_PERCENT: '25', EXEC_SESSION_EXPECTED_INPUTS: '5', EXEC_SESSION_KEEP_OPEN: 'false',
    EXEC_SESSION_RENEW: 'true', EXEC_SESSION_MAX_RENEWALS: '1', EXEC_ESR_EXPECTED_COMMITS: '0',
    EXEC_ESR_EXPECTED_NEW_KEYS: '0',
  });
  assert.deepEqual(execution.validate(execution.fromEnv(strings)), execution.validate({
    mode: 'session', session: { expectedInputs: 5, renew: true, maxRenewals: 1 },
  }));
  assert.throws(() => execution.toEnv({ mode: 'batch' }), { message: spec.validationCases[0].error });
});

test('relaysPerHour counts a save row for each 16 records of a session and none of a plain task\'s inputs; an object outside the schema throws its message', { skip }, () => {
  assert.equal(execution.RECORDS_PER_ROW, 16);
  assert.equal(execution.relaysPerHour({}), 0);
  assert.equal(execution.relaysPerHour({ session: { expectedInputs: 256 } }), 0);
  assert.equal(execution.relaysPerHour({ mode: 'session', esr: { expectedCommits: 15 } }), 2);
  assert.equal(execution.relaysPerHour({ mode: 'session', esr: { expectedCommits: 16 } }), 3);
  assert.equal(execution.relaysPerHour({ esr: { expectedCommits: 5 }, durationHours: 2 }), 3);
  assert.throws(() => execution.relaysPerHour({ session: { expectedInputs: 0 } }),
    { message: spec.validationCases[6].error });
  assert.throws(() => execution.relaysPerHour({ esr: { expectedCommits: 1, expectedNewKeys: 2 } }),
    { message: spec.validationCases[10].error });
});

test('esr.expectedNewKeys takes 0 to esr.expectedCommits, and its own bound of 256 before that', { skip }, () => {
  const message = spec.validationCases[10].error;
  assert.deepEqual(execution.validate({ esr: { expectedCommits: 256, expectedNewKeys: 256 } }).esr, { expectedCommits: 256, expectedNewKeys: 256 });
  assert.deepEqual(execution.validate({ esr: { expectedCommits: 3, expectedNewKeys: 0 } }).esr, { expectedCommits: 3, expectedNewKeys: 0 });
  assert.throws(() => execution.validate({ esr: { expectedNewKeys: 1 } }), { message });
  assert.throws(() => execution.validate({ esr: { expectedCommits: 256, expectedNewKeys: 257 } }), { message });
  assert.throws(() => execution.validate({ esr: { expectedCommits: 2, expectedNewKeys: -1 } }), { message });
  assert.throws(() => execution.validate({ esr: { expectedCommits: 2, expectedNewKeys: 1.5 } }), { message });
});

test('validate returns a fresh object: DEFAULTS stay frozen and untouched', () => {
  const out = execution.validate({});
  out.session.expectedInputs = 9;
  assert.equal(execution.DEFAULTS.session.expectedInputs, 1);
  assert.ok(Object.isFrozen(execution.DEFAULTS.session));
});
