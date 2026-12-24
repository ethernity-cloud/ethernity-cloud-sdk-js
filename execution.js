/* The runner-side execution object (pox-smart-contract-litvm
 * spec/execution-spec.json): its eleven keys with their defaults and
 * bounds, the validation messages the SDKs and the runners share, the
 * normalization of a legacy flat resources object, the EXEC_* keys of the
 * project's .env, and addDORequestV2's relaysPerHour by the file's
 * relays.rule. The object sizes the request's relaysPerHour (relays), its
 * commits (esr.expectedCommits) and its newKeys (esr.expectedNewKeys).
 *
 * Pure CJS, loaded with require (ecld-run, ecld-init, ecld-info) and with
 * createRequire from the Hello World template's src/preStart.mjs. */

'use strict';

// Values are checked after parsing: a value from a .env string is parsed to a
// number or boolean by fromEnv before validate sees it.
const SCHEMA = [
  { key: 'mode', type: 'string', values: ['task', 'session'],
    message: 'execution.mode must be "task" or "session"' },
  { key: 'durationHours', type: 'integer', min: 1, max: 65535,
    message: 'execution.durationHours must be an integer between 1 and 65535' },
  { key: 'parallelism', type: 'integer', min: 1,
    message: 'execution.parallelism must be an integer >= 1' },
  { key: 'maxGflops', type: 'integer', min: 0,
    message: 'execution.maxGflops must be an integer >= 0 (GFLOPS; 0 = any node)' },
  { key: 'headroomPercent', type: 'integer', min: 0, max: 100,
    message: 'execution.headroomPercent must be an integer between 0 and 100' },
  { key: 'session.expectedInputs', type: 'integer', min: 1, max: 256,
    message: 'execution.session.expectedInputs must be an integer between 1 and 256' },
  { key: 'session.keepOpen', type: 'boolean',
    message: 'execution.session.keepOpen must be true or false' },
  { key: 'session.renew', type: 'boolean',
    message: 'execution.session.renew must be true or false' },
  { key: 'session.maxRenewals', type: 'integer', min: 0,
    message: 'execution.session.maxRenewals must be an integer >= 0' },
  { key: 'esr.expectedCommits', type: 'integer', min: 0, max: 256,
    message: 'execution.esr.expectedCommits must be an integer between 0 and 256' },
  // After its own bounds, a value above esr.expectedCommits is refused with
  // the same message.
  { key: 'esr.expectedNewKeys', type: 'integer', min: 0, max: 256,
    message: 'execution.esr.expectedNewKeys must be an integer between 0 and execution.esr.expectedCommits' },
];

const RENEW_MESSAGE = 'execution.session.maxRenewals must be >= 1 when execution.session.renew is true';

const DEFAULTS = Object.freeze({
  mode: 'task',
  durationHours: 1,
  parallelism: 1,
  maxGflops: 0,
  headroomPercent: 25,
  session: Object.freeze({ expectedInputs: 1, keepOpen: false, renew: false, maxRenewals: 0 }),
  esr: Object.freeze({ expectedCommits: 0, expectedNewKeys: 0 }),
});

// The prefix of every execution variable. A variable carrying it that is not
// one of ENV_KEYS is refused, as an unknown key of the object is.
const ENV_PREFIX = 'EXEC_';

// The .env keys, one per schema key in schema order; ecld-init writes every
// one, ecld-run, ecld-info and the template's preStart read them.
const ENV_KEYS = Object.freeze([
  ['EXEC_MODE', 'mode'],
  ['EXEC_DURATION_HOURS', 'durationHours'],
  ['EXEC_PARALLELISM', 'parallelism'],
  ['EXEC_MAX_GFLOPS', 'maxGflops'],
  ['EXEC_HEADROOM_PERCENT', 'headroomPercent'],
  ['EXEC_SESSION_EXPECTED_INPUTS', 'session.expectedInputs'],
  ['EXEC_SESSION_KEEP_OPEN', 'session.keepOpen'],
  ['EXEC_SESSION_RENEW', 'session.renew'],
  ['EXEC_SESSION_MAX_RENEWALS', 'session.maxRenewals'],
  ['EXEC_ESR_EXPECTED_COMMITS', 'esr.expectedCommits'],
  ['EXEC_ESR_EXPECTED_NEW_KEYS', 'esr.expectedNewKeys'],
]);

// The records a save row carries at most (session-commits.json saves): a
// session's step of more than this many commits takes a save row more.
const RECORDS_PER_ROW = 16;

const TRUE_WORDS = /^(1|true|yes|y|on)$/i;
const FALSE_WORDS = /^(0|false|no|n|off)$/i;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (isPlainObject(o) ? o[k] : undefined), obj);
}

function setPath(obj, dotted, value) {
  const keys = dotted.split('.');
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isPlainObject(o[k])) o[k] = {};
    o = o[k];
  }
  o[keys[keys.length - 1]] = value;
}

// The keys of the top level (the flat schema keys and the two blocks) and of
// each block, from the schema.
const KNOWN_KEYS = Object.freeze({
  execution: SCHEMA.map((f) => f.key).filter((k) => !k.includes('.')).concat(['session', 'esr']),
  'execution.session': SCHEMA.map((f) => f.key).filter((k) => k.startsWith('session.')).map((k) => k.split('.')[1]),
  'execution.esr': SCHEMA.map((f) => f.key).filter((k) => k.startsWith('esr.')).map((k) => k.split('.')[1]),
});

function checkUnknownKeys(obj, level) {
  for (const key of Object.keys(obj)) {
    if (!KNOWN_KEYS[level].includes(key)) throw new Error(`${level} has an unknown key ${JSON.stringify(key)}`);
  }
}

/* Returns the complete execution object: every key of the input checked in
 * schema order, every missing key at its default. Throws an Error with the
 * fixture's message on the first failing check: the unknown keys of the top
 * level, then of the session and esr blocks, are checked before any value,
 * then the values in schema order; null is not a value. */
function validate(execution) {
  const input = execution === undefined ? {} : execution;
  if (!isPlainObject(input)) throw new Error('execution must be an object');
  checkUnknownKeys(input, 'execution');
  for (const block of ['session', 'esr']) {
    if (input[block] !== undefined) {
      if (!isPlainObject(input[block])) throw new Error(`execution.${block} must be an object`);
      checkUnknownKeys(input[block], `execution.${block}`);
    }
  }
  const out = { ...DEFAULTS, session: { ...DEFAULTS.session }, esr: { ...DEFAULTS.esr } };
  for (const field of SCHEMA) {
    const given = getPath(input, field.key);
    const value = given === undefined ? getPath(DEFAULTS, field.key) : given;
    if (field.type === 'string') {
      if (!field.values.includes(value)) throw new Error(field.message);
    } else if (field.type === 'boolean') {
      if (typeof value !== 'boolean') throw new Error(field.message);
    } else if (!Number.isInteger(value) || value < field.min || (field.max !== undefined && value > field.max)) {
      throw new Error(field.message);
    }
    if (field.key === 'session.maxRenewals' && out.session.renew && value < 1) throw new Error(RENEW_MESSAGE);
    if (field.key === 'esr.expectedNewKeys' && value > out.esr.expectedCommits) throw new Error(field.message);
    setPath(out, field.key, value);
  }
  return out;
}

/* A resources object as runner.run takes it, flat (legacy: duration) or with
 * a nested execution: returns the flat resources without duration and
 * execution, and the complete execution object; duration becomes
 * execution.durationHours unless execution.durationHours is given. */
function normalize(resources) {
  if (!isPlainObject(resources)) throw new Error('resources must be an object');
  const { duration, execution, ...rest } = resources;
  const given = execution === undefined ? {} : execution;
  if (!isPlainObject(given)) throw new Error('execution must be an object');
  const merged = duration !== undefined && given.durationHours === undefined
    ? { ...given, durationHours: duration }
    : given;
  return { resources: rest, execution: validate(merged) };
}

// A decimal integer or decimal fraction ("3", "+3", "1.5") is parsed to a
// number (validate then checks it is an integer in range); any other string,
// an exponent ("1e2") or a bare trailing point ("3.") included, is kept for
// validate to name the key.
function parseNumber(s) {
  return /^[+-]?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
}

function parseBoolean(s) {
  if (TRUE_WORDS.test(s)) return true;
  if (FALSE_WORDS.test(s)) return false;
  return s;
}

/* Throws for the first variable of env, in name order, that carries the
 * execution prefix (<prefix>EXEC_) and is not <prefix> + one of ENV_KEYS; the
 * message names the variable and lists the execution variables. */
function checkEnv(env, prefix = '') {
  const names = ENV_KEYS.map(([name]) => prefix + name);
  for (const name of Object.keys(env).sort()) {
    if (name.startsWith(prefix + ENV_PREFIX) && !names.includes(name)) {
      throw new Error(`execution has an unknown variable ${JSON.stringify(name)} (the execution variables: ${names.join(', ')})`);
    }
  }
}

/* The execution keys set in an environment (process.env, or a parsed .env),
 * read from <prefix>EXEC_* and parsed to numbers and booleans; an unset or
 * blank variable leaves its key to the default. A <prefix>EXEC_* variable
 * outside ENV_KEYS throws (checkEnv). The values are not validated. */
function fromEnv(env, prefix = '') {
  checkEnv(env, prefix);
  const out = {};
  for (const [name, key] of ENV_KEYS) {
    const raw = env[prefix + name];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const s = String(raw).trim();
    const type = SCHEMA.find((f) => f.key === key).type;
    setPath(out, key, type === 'string' ? s : type === 'boolean' ? parseBoolean(s) : parseNumber(s));
  }
  return out;
}

/* The EXEC_* strings of a complete execution object, one per ENV_KEYS entry. */
function toEnv(execution) {
  const complete = validate(execution);
  const out = {};
  for (const [name, key] of ENV_KEYS) out[name] = String(getPath(complete, key));
  return out;
}

/* addDORequestV2's relaysPerHour of `execution` (validated first), by
 * execution-spec.json's relays.rule: in mode task 0 where esr.expectedCommits
 * is 0, else ceil(expectedCommits / durationHours) and at least 1; in mode
 * session ceil((session.expectedInputs + 1 + floor(expectedCommits /
 * RECORDS_PER_ROW)) / durationHours). A session handler that saves after it
 * answered takes a save row more for that input, which the figure does not
 * count. Throws the execution.js message as validate does. */
function relaysPerHour(execution) {
  const complete = validate(execution);
  const hours = complete.durationHours;
  const commits = complete.esr.expectedCommits;
  if (complete.mode === 'session') {
    return Math.ceil((complete.session.expectedInputs + 1 + Math.floor(commits / RECORDS_PER_ROW)) / hours);
  }
  if (commits === 0) return 0;
  return Math.max(1, Math.ceil(commits / hours));
}

module.exports = {
  SCHEMA, DEFAULTS, ENV_PREFIX, ENV_KEYS, RECORDS_PER_ROW,
  validate, normalize, fromEnv, toEnv, relaysPerHour,
};
