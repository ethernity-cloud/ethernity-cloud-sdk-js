// What the nodenithy securelock's entry and its addon loader take from their
// start. securelock.js.tmpl's first statements end the process with status
// 78 unless node runs from the path the image signs and its one global
// folder is that path's prefix's (the values the fixed start gives,
// nodenithy/build/securelock/fixed-start/securelock.h). The addon loaders
// (sgx_report.js, mlkem.js) name their addon beside them and by the image's
// absolute path, never by a path relative to the working directory.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { SRC, cryptoStub, freshModules } = require('./helpers/securelock_app');
const { securelockNodeFlags } = require('../nodenithy/nodeFlags.js');

const TEMPLATE = path.join(SRC, 'securelock.js.tmpl');
const HEADER = path.join(SRC, '..', 'fixed-start', 'securelock.h');
const RENDERED = Object.freeze({
  __ETNY_NETWORK_TYPE__: 'testnet_cas',
  __ETNY_BUCKET__: 'etny-suite-v3',
  __ENCLAVE_NAME_SECURELOCK__: 'etny-suite-securelock',
  __ETNY_SMART_CONTRACT_ADDRESS__: '0x00000000000000000000000000000000000000A1',
  __ETNY_IMAGE_REGISTRY_ADDRESS__: '0x00000000000000000000000000000000000000B2',
  __ETNY_VALIDATOR_REGISTRY_ADDRESS__: '',
  __ETNY_CHAIN_ID__: '8995',
  __ETNY_WEB3_PROVIDER__: 'http://rpc.invalid',
});
// The statement at the end of the template that starts the run.
const START = '\n(async () => {\n    let failed = false;';
// What the template's first statements read of its start, as the image's
// fixed start gives it.
const FIXED_START = Object.freeze({ execPath: '/usr/local/bin/node', globalPaths: Object.freeze(['/usr/local/lib/node']) });

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// What a template's process.exit throws here, the process's status as `code`.
class ProcessExit extends Error {
  constructor(code) {
    super(`process.exit(${code})`);
    this.code = code;
  }
}

// The template compiled off SGX, its tokens rendered to `rendered`, without
// the statement that starts the run, for a process whose execPath and whose
// require('module').globalPaths are `fixedStart`'s, with `more` among the
// modules its require answers; what it wrote to file descriptor 2 with
// fs.writeSync is returned with its EtnySecureLock.
function loadTemplate(fixedStart, { rendered = RENDERED, more = {} } = {}) {
  freshModules();
  let source = read(TEMPLATE);
  for (const [token, value] of Object.entries(rendered)) source = source.split(token).join(value);
  assert.ok(!/__[A-Z][A-Z0-9_]*__/.test(source), 'every token of the template is rendered');
  const start = source.lastIndexOf(START);
  assert.notEqual(start, -1, 'the template ends with the statement that starts the run');
  source = `${source.slice(0, start)}\nmodule.exports = { EtnySecureLock };\n`;
  const stderr = [];
  const standIns = {
    dotenv: Object.freeze({}),
    './etny_crypto': cryptoStub,
    './swift_stream_service': class SwiftStreamService {},
    './self_sign': { generateCertFromMrEnclave() { throw new Error('no SGX report off the enclave'); } },
    module: Object.freeze({ globalPaths: fixedStart.globalPaths }),
    fs: { ...fs, writeSync: (fd, text) => { assert.equal(fd, 2); stderr.push(text); } },
    ...more,
  };
  const fromSrc = Module.createRequire(path.join(SRC, 'securelock.js'));
  const requireOf = (name) => (Object.prototype.hasOwnProperty.call(standIns, name) ? standIns[name] : fromSrc(name));
  const proc = { env: {}, execPath: fixedStart.execPath, on() { return proc; }, exit(code) { throw new ProcessExit(code); } };
  const compiled = { exports: {} };
  try {
    new Function('require', 'module', 'exports', '__filename', '__dirname', 'process', source)(
      requireOf, compiled, compiled.exports, path.join(SRC, 'securelock.js'), SRC, proc);
  } catch (e) {
    if (!(e instanceof ProcessExit)) throw e;
    return { exited: e.code, stderr };
  }
  return { EtnySecureLock: compiled.exports.EtnySecureLock, stderr };
}

// The start is refused: loading the template ends the process with status 78
// after one line on file descriptor 2.
function refused(fixedStart) {
  const loaded = loadTemplate(fixedStart);
  assert.equal(loaded.exited, 78);
  assert.deepEqual(loaded.stderr, ['fixed start: the start is refused: node is not /usr/local/bin/node with /usr/local/lib/node as its one global folder\n']);
}

test('the template\'s first statements are the check of node\'s path and of its global folders', () => {
  const code = read(TEMPLATE).split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('//'));
  assert.equal(code[0], 'if (process.execPath !== \'/usr/local/bin/node\' || require(\'module\').globalPaths.join(\'\\n\') !== \'/usr/local/lib/node\') {');
  assert.match(code[1], /^ {4}require\('fs'\)\.writeSync\(2, 'fixed start: the start is refused: /);
  assert.equal(code[2], '    process.exit(78);');
  assert.equal(code[3], '}');
});

test('the values the template checks are the fixed vectors\' node and the global folder of its prefix', () => {
  const header = read(HEADER);
  const vectors = [...header.matchAll(/^#define FIXED_START_ARGS "([^"]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(vectors, [FIXED_START.execPath, FIXED_START.execPath]);
  assert.deepEqual([...FIXED_START.globalPaths], [path.posix.join(path.posix.dirname(path.posix.dirname(FIXED_START.execPath)), 'lib', 'node')]);
  // The launcher passes neither of the two variables that add a folder.
  const joined = header.replace(/\\\n/g, ' ');
  for (const key of ['HOME', 'NODE_PATH']) assert.ok(!new RegExp(`^#define FIXED_START_(ENV|ALLOWED)\\b.*"${key}[="]`, 'm').test(joined), key);
});

test('with the fixed start\'s values the template loads and writes nothing', () => {
  const loaded = loadTemplate(FIXED_START);
  assert.equal(typeof loaded.EtnySecureLock, 'function');
  assert.deepEqual(loaded.stderr, []);
});

test('another path of node ends the process with status 78', () => {
  refused({ execPath: '/usr/bin/node', globalPaths: FIXED_START.globalPaths });
  refused({ execPath: '/usr/local/bin/nodejs', globalPaths: FIXED_START.globalPaths });
  refused({ execPath: '', globalPaths: FIXED_START.globalPaths });
});

test('a global folder more, less or other ends the process with status 78', () => {
  // The folders a HOME of /root adds, a NODE_PATH's, none, and the prefix of another node.
  refused({ execPath: FIXED_START.execPath, globalPaths: ['/root/.node_modules', '/root/.node_libraries', '/usr/local/lib/node'] });
  refused({ execPath: FIXED_START.execPath, globalPaths: ['/tmp/modules', '/usr/local/lib/node'] });
  refused({ execPath: FIXED_START.execPath, globalPaths: ['/usr/local/lib/node', '/tmp/modules'] });
  refused({ execPath: FIXED_START.execPath, globalPaths: [] });
  refused({ execPath: FIXED_START.execPath, globalPaths: ['/usr/lib/node'] });
});

// The candidates an addon loader of src/ lists, each as its source text.
function candidatesOf(file) {
  const source = read(path.join(SRC, file));
  const list = /const candidates = \[\n([\s\S]*?)\n {2,4}\];/.exec(source);
  assert.ok(list, `${file} lists its candidates`);
  assert.doesNotMatch(source, /['"]\.{1,2}\/[^'"]*\.node['"]/);
  return list[1].split('\n').map((l) => l.trim().replace(/,$/, ''));
}

test('the addon loader names the addon beside it and by its absolute path, never by a path relative to the working directory', () => {
  assert.deepEqual(candidatesOf('sgx_report.js'), ['path.join(__dirname, \'sgx_report.node\')', '\'/etny-securelock/sgx_report.node\'']);
});

test('the ML-KEM addon loader names its addon beside it and by its absolute path, never by a path relative to the working directory', () => {
  assert.deepEqual(candidatesOf('mlkem.js'), ['path.join(__dirname, \'mlkem.node\')', '\'/etny-securelock/mlkem.node\'']);
});

// The names by which node is pointed at a certificate store other than the
// roots compiled into it, or told not to verify a server: the variables node
// and OpenSSL read, node's flags, the call that replaces the default roots
// and the request options that carry roots or turn the check off.
const STORE_VARIABLES = ['NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_OPTIONS', 'OPENSSL_CONF'];
const STORE_FLAGS = ['--use-openssl-ca', '--use-system-ca'];
const STORE_CODE = /NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA|SSL_CERT_FILE|SSL_CERT_DIR|use-openssl-ca|use-system-ca|setDefaultCACertificates|\bca\s*:|rejectUnauthorized|checkServerIdentity/;
const SECURELOCK = path.join(SRC, '..');
const SESSION_TEMPLATE = path.join(SECURELOCK, '..', '..', 'run', 'etny-securelock-test.yaml.tpl');

// The lines of `text` that are not comment lines and name a store, as
// "<line>: <text>".
function storeLines(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    const code = line.trim();
    if (/^(\/\/|\/\*|\*|#)/.test(code)) return;
    if (STORE_CODE.test(code)) found.push(`${i + 1}: ${code}`);
  });
  return found;
}

test('no code of the entry points node at a certificate store of the system or turns the server check off', () => {
  const sources = fs.readdirSync(SRC).filter((f) => /\.(js|mjs|cjs)(\.tmpl)?$/.test(f));
  assert.ok(sources.includes('securelock.js.tmpl') && sources.includes('swift_stream_service.js'));
  const found = {};
  for (const file of [...sources.map((f) => path.join(SRC, f)), path.join(SECURELOCK, 'Dockerfile.tmpl'), SESSION_TEMPLATE]) {
    const lines = storeLines(read(file));
    if (lines.length) found[path.relative(SECURELOCK, file)] = lines;
  }
  assert.deepEqual(found, {});
  // The fixed start passes none of the variables and sets none, and its vectors hold none of the flags.
  const header = read(HEADER).replace(/\\\n/g, ' ');
  for (const name of STORE_VARIABLES) {
    assert.ok(!new RegExp(`^#define FIXED_START_(ENV|ALLOWED)\\b.*"${name}[="]`, 'm').test(header), name);
  }
  const vectors = [...header.matchAll(/^#define FIXED_START_ARGS (.*)$/gm)].map((m) => m[1]);
  assert.equal(vectors.length, 2);
  for (const vector of vectors) for (const flag of STORE_FLAGS) assert.ok(!vector.includes(flag), flag);
  for (const heap of ['256M', '1024M', '4G']) {
    for (const override of ['', '0', '1']) {
      const flags = securelockNodeFlags(heap, override);
      for (const flag of STORE_FLAGS) assert.ok(!flags.includes(flag), `${heap} ${override}: ${flag}`);
    }
  }
});

test('the store checks find each name of a store and pass a comment', () => {
  for (const line of [
    "process.env.NODE_EXTRA_CA_CERTS = '/etc/ssl/certs/ca-certificates.crt';",
    'ENV SSL_CERT_FILE=/etc/ssl/cert.pem',
    'ENV SSL_CERT_DIR=/etc/ssl/certs',
    'NODE_USE_SYSTEM_CA: "1"',
    'command: /usr/local/bin/node --use-openssl-ca /etny-securelock/securelock.js',
    'ENTRYPOINT ["/usr/local/bin/node", "--use-system-ca", "/etny-securelock/securelock.js"]',
    "tls.setDefaultCACertificates([fs.readFileSync('/etc/ssl/cert.pem', 'utf8')]);",
    "https.request({ host, ca: fs.readFileSync('/etc/ssl/cert.pem') });",
    'const agent = new https.Agent({ rejectUnauthorized: false });',
    'const options = { checkServerIdentity: () => undefined };',
  ]) assert.equal(storeLines(line).length, 1, line);
  for (const line of [
    '// node verifies the server against its own roots, no NODE_EXTRA_CA_CERTS',
    '# --use-openssl-ca is not given',
    ' * SSL_CERT_FILE is not passed',
    'const cast = { cat: 1, scale: 2 };',
  ]) assert.deepEqual(storeLines(line), [], line);
});

test('initWeb3 gives the provider the chain\'s RPC URL and the baked chain id alone, so node\'s https verifies the server against node\'s roots', () => {
  const url = 'https://rpc.example.invalid';
  const made = [];
  const chainRpc = { provider: (...args) => { made.push(args); return { provider: true }; } };
  const ethers = { Contract: class Contract {} };
  const loaded = loadTemplate(FIXED_START, { rendered: { ...RENDERED, __ETNY_WEB3_PROVIDER__: url }, more: { ethers, './chain_rpc': chainRpc } });
  const log = console.log;
  console.log = () => {};
  try {
    new loaded.EtnySecureLock(null).initWeb3();
  } finally {
    console.log = log;
  }
  assert.deepEqual(made, [[url, 8995]]);
});

test('the provider\'s exchange dials an https URL with node\'s https and gives it no ca, no agent and no option of the server check', async () => {
  const https = require('https');
  const bounded_http = require(path.join(SRC, 'bounded_http.js'));
  const request = https.request;
  const given = [];
  https.request = (options) => {
    given.push(options);
    const req = new (require('events').EventEmitter)();
    req.end = () => req.emit('error', Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }));
    req.destroy = () => {};
    return req;
  };
  try {
    await assert.rejects(bounded_http.exchange({ url: 'https://rpc.example.invalid/path?x=1', method: 'POST', body: '{}', deadlineMs: 1000 }),
      (e) => e.type === bounded_http.TYPES.noAnswer);
  } finally {
    https.request = request;
  }
  assert.equal(given.length, 1);
  assert.deepEqual(Object.keys(given[0]).sort(), ['agent', 'headers', 'hostname', 'method', 'path', 'port']);
  assert.deepEqual([given[0].hostname, given[0].port, given[0].path, given[0].agent], ['rpc.example.invalid', 443, '/path?x=1', false]);
});
