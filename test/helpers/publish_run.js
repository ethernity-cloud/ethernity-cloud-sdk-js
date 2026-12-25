// A run of a road's run.js (nodenithy/run.js, pynithy/run.js) as a whole in
// a scratch project under the stand-ins of publish_standins.js: the package
// copied into the project's node_modules (its own node_modules a link to the
// repository's), the project's tree and .env of a build of the road written,
// and the stand-in chain holding the bloxberg testnet's contracts with the
// road's trustedzone, its session and the members a build of it meets.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { ethers } = require('ethers');
const { cutState } = require('./standin_chain.js');
const networks = require('../../networks.js');
const key_set = require('../../nodenithy/build/securelock/src/key_set.js');

const ROOT = path.join(__dirname, '..', '..');
const ROW = networks.rowOf('Bloxberg_Testnet');
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ADDRESS = new ethers.Wallet(KEY).address;
const SECURELOCK = 'aa'.repeat(32);
const TRUSTEDZONE = 'e7539b1345b69ea4c11267da2ff9629a6c4546e4adaeba35ac044a09ddccfa46';
const DIGESTS = { 'etny-securelock': `sha256:${'11'.repeat(32)}`, 'etny-trustedzone': `sha256:${'22'.repeat(32)}`, 'etny-las': `sha256:${'33'.repeat(32)}` };
const SESSION = 'demo_SECURELOCK_V3_testnet_2';
const PEM = '-----BEGIN CERTIFICATE-----\nMIIBsecurelock\n-----END CERTIFICATE-----';
const PACKAGE_FILES = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files.filter((f) => !f.startsWith('!'));

// The format of the Pynithy securelock's log lines, as its logging.basicConfig
// names it (pynithy/build/securelock/src/securelock.py.tmpl).
const PYTHON_LOG_FORMAT = /^logging\.basicConfig\(level=logging\.INFO, format='([^']*)'\)\r?$/m
  .exec(fs.readFileSync(path.join(ROOT, 'pynithy', 'build', 'securelock', 'src', 'securelock.py.tmpl'), 'utf8'))[1];

// The line the Pynithy securelock's log writes of `message` at `level`.
const pythonLogLine = (message, level = 'INFO') => PYTHON_LOG_FORMAT
  .replace('%(asctime)s', () => '2026-12-25 10:00:00,000').replace('%(levelname)s', () => level).replace('%(message)s', () => message);

// Each road: the folder of its run.js, the trustedzone a build of it bundles
// on the cut's row, the trustedzone's session, the lines its securelock's
// harvest prints the certificate in, and the form of a line its securelock
// writes.
const ROADS = {
  Nodenithy: {
    dir: 'nodenithy',
    trustedzone: 'etny-nodenithy-testnet-pox20',
    session: 'etny-nodenithy-testnet-pox20-trustedzone-v3-0.0.0',
    certificate: (pem) => ['PUBLIC_KEY:', pem],
    line: (message) => message,
  },
  Pynithy: {
    dir: 'pynithy',
    trustedzone: 'etny-pynithy-testnet-pox20',
    session: 'etny-pynithy-testnet-pox20-trustedzone-v3-0.0.0',
    certificate: (pem) => [`PUBLIC_CERT: ${pem}`],
    line: pythonLogLine,
  },
};

// A scratch project of the road `road` with the package; null where this
// host makes no link.
function project(t, road = 'Nodenithy') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecld-publish-run-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sdk = path.join(dir, 'node_modules', '@ethernity-cloud', 'sdk-js');
  fs.mkdirSync(sdk, { recursive: true });
  for (const entry of [...PACKAGE_FILES.map((f) => f.replace(/\/\*$/, '')), 'package.json']) {
    fs.cpSync(path.join(ROOT, entry), path.join(sdk, entry), { recursive: true });
  }
  try {
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(sdk, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (e) {
    t.skip(`this host makes no link: ${e.code}`);
    return null;
  }
  fs.mkdirSync(path.join(dir, 'registry', 'docker', 'registry', 'v2'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'registry', 'docker', 'registry', 'v2', 'blob'), 'the build\'s tree\n');
  return { dir, sdk, road };
}

// The .env of a build of the road `road` for the cut's row the stand-ins
// measure.
const envFile = (extra = '', road = 'Nodenithy') => [
  'PROJECT_NAME=demo', 'BLOCKCHAIN_NETWORK=Bloxberg_Testnet', `SERVICE_TYPE=${road}`, 'VERSION=2', 'DEVELOPER_FEE=0',
  'MEMORY_TO_ALLOCATE=1024M', `ENCLAVE_NAME_SECURELOCK=${SESSION}`, `TRUSTED_ZONE_IMAGE=${ROADS[road].trustedzone}`,
  `SECURELOCK_IMAGE_DIGEST=${DIGESTS['etny-securelock']}`, `MRENCLAVE_SECURELOCK_SIGNED=${SECURELOCK}`,
  `TRUSTEDZONE_IMAGE_REF=registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/${ROADS[road].trustedzone}/trustedzone:bloxberg_testnet_pox20`,
  `TRUSTEDZONE_IMAGE_DIGEST=${DIGESTS['etny-trustedzone']}`, `MRENCLAVE_TRUSTEDZONE_SIGNED=${TRUSTEDZONE}`,
  `LAS_IMAGE_DIGEST=${DIGESTS['etny-las']}`,
  'BUILD_NETWORK=Bloxberg_Testnet', `BUILD_TEMPLATE=${road}`, 'BUILD_STATE_REGISTRY=',
].join('\n') + `\n${extra}`;

// The chain a publish of the road `road` on the cut's row meets: the road's
// trustedzone certified with its session admitting TRUSTEDZONE, one member
// at `cas.ethernity.cloud`, and the members' record of SESSION's key set for
// the harvest's key `publicKey` (hex) at version 1.
function chainState(publicKey, road = 'Nodenithy') {
  const { trustedzone, session } = ROADS[road];
  const state = cutState({ [ADDRESS]: 10n ** 18n });
  const registry = state.registries[ROW.imageRegistry.toLowerCase()];
  registry.trustedzones[trustedzone] = { hash: 'QmTrustedzone', cert: PEM, compose: 'QmTzCompose', session };
  const sessionHash = `0x${'33'.repeat(32)}`;
  state.sessions[ROW.sessionRegistry.toLowerCase()].names[session] = [{
    id: ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(['string', 'bytes32'], [session, sessionHash])),
    sessionHash, creator: ethers.constants.AddressZero, name: session, version: 1, bodyCid: 'b', imageCid: 'QmTrustedzone', hashAlgo: 1,
    rules: [[], ['*'], [['application', [TRUSTEDZONE]]], 0, false, false],
  }];
  const member = '0x00000000000000000000000000000000000000a1';
  state.validators[ROW.validatorRegistry.toLowerCase()].validators = [member];
  const store = state.keyStores['0x000000000000000000000000000000000000005a'];
  store.multiaddrs[member] = ['/dns4/cas.ethernity.cloud/tcp/19787'];
  const value = key_set.valueOf(1, Buffer.from(publicKey, 'hex'));
  store.identityKeys[`${SESSION}/keyset/2`] = { version: 1, key: `0x${crypto.createHash('sha256').update(value).digest('hex')}` };
  return state;
}

// The output of a harvest of the road `road`'s securelock, each line in the
// form its securelock writes: the certificate PEM where `certificate`, the
// suite-2 key's line of `key` (hex) where it is given, and the state wallet's
// line of `wallet` where it is given.
function harvestOutput(road, { certificate = true, key = null, wallet = null } = {}) {
  const { line, certificate: certificateLines } = ROADS[road];
  const messages = [
    ...(certificate ? certificateLines(PEM) : []),
    ...(key === null ? [] : [`SUITE2_KEY:0051:${key}`]),
    ...(wallet === null ? [] : [`ESR_WALLET_ADDRESS: ${wallet}`]),
  ];
  return messages.map((message) => `${line(message)}\n`).join('');
}

// The scenario of the stand-ins: the measurements and digests of the build,
// the harvest of the road `road` printing the certificate and the line of
// `publicKey`.
const scenario = (publicKey, extra = {}, road = 'Nodenithy') => ({
  measured: { 'etny-securelock': SECURELOCK, 'etny-trustedzone': TRUSTEDZONE },
  digests: DIGESTS,
  harvest: { output: harvestOutput(road, { key: publicKey }), status: 0 },
  unpinned: [],
  ...extra,
});

// The road's run.js of the project `p` run once in it with the files
// `files` (.env text, chain state, scenario): resolves { status, out, log,
// chain, envFile }. With `terminal` ({ prompt, reply }) its standard input
// is taken for a terminal (tty_stdin.js, preloaded into run.js alone: a
// child that opens the same input does not end on Windows) and `reply` is
// typed once the output ends in `prompt`.
function publish(p, { env, state, scene, extra = {}, terminal = null }) {
  const work = path.join(p.dir, '.standins');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(p.dir, '.env'), env);
  const files = { chain: path.join(work, 'chain.json'), scenario: path.join(work, 'scenario.json'), log: path.join(work, 'log.txt') };
  if (state) fs.writeFileSync(files.chain, JSON.stringify(state));
  fs.writeFileSync(files.scenario, JSON.stringify(scene));
  fs.writeFileSync(files.log, '');
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ecld_.*|esr_.*|ipfs_.*|private_key|reward_address|node_options)$/i.test(k)));
  const tty = terminal ? ['-r', path.join(__dirname, 'tty_stdin.js')] : [];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...tty, path.join(p.sdk, ROADS[p.road].dir, 'run.js')], {
      cwd: p.dir,
      env: {
        ...base, PRIVATE_KEY: KEY, ECLD_STANDIN_SDK: p.sdk, ECLD_STANDIN_CHAIN: files.chain, ECLD_STANDIN_SCENARIO: files.scenario,
        ECLD_STANDIN_LOG: files.log, NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'publish_standins.js'))}`, ...extra,
      },
      stdio: [terminal ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let typed = false;
    if (terminal) child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => {
      out += d;
      if (terminal && !typed && terminal.prompt.test(out)) {
        typed = true;
        child.stdin.write(`${terminal.reply}\n`);
      }
    });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => resolve({
      status, out, log: fs.readFileSync(files.log, 'utf8').split('\n').filter(Boolean), chain: JSON.parse(fs.readFileSync(files.chain, 'utf8')),
      envFile: fs.readFileSync(path.join(p.dir, '.env'), 'utf8'),
    }));
  });
}

module.exports = {
  ROW, KEY, ADDRESS, SESSION, PEM, TRUSTEDZONE, DIGESTS, ROADS, PYTHON_LOG_FORMAT, pythonLogLine,
  project, envFile, chainState, harvestOutput, scenario, publish,
};
