import shell from 'shelljs';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import dotenv from 'dotenv';
dotenv.config();

const VERSION = process.env.VERSION;
console.log(`Building ${VERSION}`);
const currentDir = process.cwd();

const writeEnv = (key, value) => {
  const envFile = `${currentDir}/.env`;
  let envContent = '';

  if (fs.existsSync(envFile)) {
    envContent = fs.readFileSync(envFile, 'utf8');
    const regex = new RegExp(`^${key}=.*`, 'm');
    if (regex.test(envContent)) {
      envContent = envContent.replace(regex, `${key}=${value}`);
    } else {
      envContent += `\n${key}=${value}`;
    }
  } else {
    envContent = `${key}=${value}`;
  }

  fs.writeFileSync(envFile, envContent, 'utf8');
};

const require = createRequire(import.meta.url);
const casConfig = require('../cas/config.js');
const nodeFlags = require('./nodeFlags.js');
const securelockDockerfile = require('./securelockDockerfile.js');
const localRegistry = require('../localRegistry.js');
const serverlessEnvFiles = require('../serverlessEnvFiles.js');
const { buildTarget, dockerfileValues } = require('../buildTarget.js');
const { targetRecord } = require('../publishChecks.js');

// src/serverless goes whole into the securelock's image, which is published:
// a .env file in it ends the build before anything is removed, copied or built.
const envFiles = serverlessEnvFiles.find('./src/serverless');
if (envFiles.length) {
  serverlessEnvFiles.refusal(envFiles).forEach((line) => console.error(line));
  process.exit(1);
}

// Everything of the network the build takes from its row (buildTarget.js):
// the trustedzone it bundles and the tag it is pulled by, the chain, the
// contracts and the state registry the securelock bakes. A name of no row, a
// configured state registry the row does not hold and a row whose
// trustedzone is not published end the build here.
let target;
try {
  target = buildTarget(process.env, 'Nodenithy');
} catch (e) {
  (e.lines || [`ERROR: ${e.message}`]).forEach((line) => console.error(line));
  process.exit(1);
}
const unsafe = Boolean(target.row.twinOf);
writeEnv('TRUSTED_ZONE_IMAGE', target.trustedzone);
if (target.stateRegistry) {
  writeEnv('ESR_CONTRACT_ADDRESS', target.stateRegistry);
  console.log(`\t✔  ESR registry [the state registry of the network's PoX 2.0]: ${target.stateRegistry}`);
}

const runCommand = (command, canPass = false) => {
  if (shell.exec(command).code !== 0 && !canPass) {
    console.error(`Error executing command: ${command}`);
    process.exit(1);
  }
};

// Removes the containers this build and publish create, matched by exact name:
// `--filter name=` matches a substring, so name=las would also match the LAS of
// a CAS validator set on the same host. `-v` removes their anonymous volumes
// too: registry:2 keeps its pushed images in one, about 1.3 GB per build.
const removeContainer = (name) => {
  const ids = shell.exec(`docker ps -a -q --filter "name=^/${name}$"`, { silent: true }).stdout.trim();
  if (ids) {
    runCommand(`docker rm -f -v ${ids.split('\n').join(' ')}`);
  }
};

// Downloading dependencies
shell.rm('-rf', './registry');
const buildDir = path.join(currentDir, 'node_modules/@ethernity-cloud/sdk-js/nodenithy/build');

['registry', 'las', 'etny-securelock', 'etny-trustedzone', 'etny-swift-stream'].forEach(removeContainer);
const dockerImg = shell.exec('docker images --filter reference="*etny*" -q', { silent: true }).stdout.trim();
if (dockerImg) {
  runCommand(`docker rmi ${dockerImg.split('\n').join(' ')} -f`);
}
const dockerImgReg = shell.exec('docker images --filter reference="*registry*" -q', { silent: true }).stdout.trim();
if (dockerImgReg) {
  runCommand(`docker rmi ${dockerImgReg.split('\n').join(' ')} -f`);
}



const srcDir = './src/serverless';
const destDir = path.join(buildDir, 'securelock/src/serverless');

// Fail the build NOW if the backend is missing or unloadable. An enclave
// built without a valid backend runs every task into "X is not defined" /
// IMPORT_ERROR on-chain — expensive to discover after building, publishing
// and paying for a task.
const backendFile = path.join(srcDir, 'backend.js');
if (!fs.existsSync(backendFile)) {
  console.error(`ERROR: ${backendFile} not found.`);
  console.error('       The securelock enclave loads your functions from src/serverless/backend.js;');
  console.error('       without it no backend function will exist inside the enclave.');
  console.error('       Run ecld-init to scaffold it, or create the file before building.');
  process.exit(1);
}
try {
  const { createRequire } = await import('module');
  createRequire(import.meta.url)(path.resolve(backendFile));
} catch (e) {
  console.error('ERROR: src/serverless/backend.js failed to load and would fail inside the enclave:');
  console.error(`       ${e.name || 'Error'}: ${e.message}`);
  console.error('       Fix the module (missing dependency? bad require?) before building.');
  process.exit(1);
}

// Safety lint: flag dynamic code execution -- especially of task input --
// before the image is sealed. A hard error only for the case that actually
// opens the enclave to a submitter (eval / Function of ___etny_data_set___);
// everything else is a warning. See payloadLint.mjs for scope + opt-out.
try {
  const { analyze } = await import('../payloadLint.mjs');
  const src = fs.readFileSync(backendFile, 'utf8');
  const { findings, optedOut } = analyze(src, 'src/serverless/backend.js');
  if (!optedOut) {
    const warnings = findings.filter((f) => f.severity === 'warning');
    const errors = findings.filter((f) => f.severity === 'error');
    for (const f of warnings) {
      console.warn(`WARNING: src/serverless/backend.js:${f.line}: ${f.message}`);
    }
    if (errors.length) {
      console.error('');
      console.error('ERROR: unsafe dynamic execution of task input in src/serverless/backend.js:');
      for (const f of errors) console.error(`       line ${f.line}: ${f.message}`);
      console.error('');
      console.error('       This would let a task submitter run arbitrary code inside your enclave');
      console.error('       and reach other users\' state. Fix it, or if the input is genuinely');
      console.error('       trusted, add `// ecld: allow-eval` on that line to acknowledge the risk.');
      process.exit(1);
    }
  }
} catch (e) {
  // The lint is best-effort; never block a build on the linter itself failing.
  console.warn(`WARNING: payload safety lint skipped (${e && e.message ? e.message : e})`);
}

console.log(`Creating destination directory: ${destDir}`);
fs.mkdirSync(destDir, { recursive: true });

console.log(`Copying files from ${srcDir} to ${destDir}`);
fs.readdirSync(srcDir).forEach(file => {
  fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
});

process.chdir(buildDir);

const ENCLAVE_NAME_TRUSTEDZONE = target.trustedzone;

runCommand('docker pull registry:2');
runCommand('docker run -d --restart=always -p 5000:5000 --name registry registry:2');
// runCommand(`docker login ${process.env.DOCKER_REPO_URL} -u ${process.env.DOCKER_LOGIN} -p ${process.env.DOCKER_PASSWORD}`);

// const CI_COMMIT_BRANCH = process.env.PROJECT_NAME;
// aleXPRoj-securelock-v3-testnet-0.1.0...
const ENCLAVE_NAME_SECURELOCK = `${process.env.PROJECT_NAME}-SECURELOCK-V3-${casConfig.sessionTag(process.env.BLOCKCHAIN_NETWORK)}-${VERSION}`.replace(/\//g, '_').replace(/-/g, '_');
console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
writeEnv('ENCLAVE_NAME_SECURELOCK', ENCLAVE_NAME_SECURELOCK);

// The trustedzone is not built here: the etny-nodenithy CI builds, measures and
// registers it on-chain, and publishes that exact image to the ethernity registry
// under <image_name>/trustedzone:<tag>, the row's trustedzone and tag. Bundling
// anything else would pair the securelock with a trustedzone whose key does not
// match the on-chain cert, so a failed pull fails the build.
const trustedZoneImage = target.reference;
console.log(`Pulling the published trustedzone: ${trustedZoneImage}`);
runCommand(`docker pull ${trustedZoneImage}`);

console.log('Building etny-securelock');
process.chdir('securelock');

// The SGX key-gen module ships as a PREBUILT sgx_report.node (never the .c
// source). It is a build artifact of the etny-nodenithy pipeline; the
// securelock Dockerfile bakes it into binary-fs but does not compile it. Fail
// fast with a clear message if it is missing, rather than producing an enclave
// that crashes on the missing addon at runtime.
if (!fs.existsSync('src/sgx_report.node')) {
  console.error('ERROR: securelock/src/sgx_report.node not found.');
  console.error('       The SDK ships the SGX key-gen module as a prebuilt .node, not source.');
  console.error('       It is a build artifact of the etny-nodenithy pipeline; copy it into');
  console.error('       securelock/src/ (see src/README-keygen.md) before building.');
  process.exit(1);
}
// The ML-KEM addon of suite 2 ships prebuilt the same way: mlkem.node, the
// trustedzone build's addon over its vendored mlkem-native, which mlkem.js
// loads. Without it the securelock holds no suite-2 key and answers no
// hand-over.
if (!fs.existsSync('src/mlkem.node')) {
  console.error('ERROR: securelock/src/mlkem.node not found.');
  console.error('       The SDK ships the ML-KEM addon of suite 2 as a prebuilt .node.');
  console.error('       It is a build artifact of the etny-nodenithy pipeline; copy it into');
  console.error('       securelock/src/ (see src/README-keygen.md) before building.');
  process.exit(1);
}

// The securelock's protected heap (SCONE_HEAP), signed into the enclave and
// set on the run/docker-compose securelock service; ECLD_MEMORY_TO_ALLOCATE
// overrides the default. The default 1024M keeps V8's JIT, whose code range
// (512 MB, reserved at start) fits no smaller heap; a heap under 1024M runs
// node --jitless (nodeFlags.js), the backend's JavaScript interpreted.
const MEMORY_TO_ALLOCATE = (process.env.ECLD_MEMORY_TO_ALLOCATE || '1024M').trim();
const NODE_FLAGS = nodeFlags.securelockNodeFlags(MEMORY_TO_ALLOCATE);
// Read back by ecld-publish (run.js), which renders them into the composes'
// securelock service and the CAS session's command.
writeEnv('MEMORY_TO_ALLOCATE', MEMORY_TO_ALLOCATE);
writeEnv('SECURELOCK_NODE_FLAGS', NODE_FLAGS.join(' '));

// A securelock of a row that is no twin is signed --production: its CAS
// session admits production enclaves only, and a debug-signed one is refused
// at attestation. A twin's securelock self-signs and is signed debug with the
// same explicit params.
fs.writeFileSync('Dockerfile', securelockDockerfile.renderSecurelockDockerfile(fs.readFileSync('Dockerfile.tmpl', 'utf8'),
  dockerfileValues(target, { enclaveName: ENCLAVE_NAME_SECURELOCK, memory: MEMORY_TO_ALLOCATE, nodeFlags: NODE_FLAGS })));




// The trustedzone image is also the securelock's SCONE node (Dockerfile.tmpl,
// SCONE_NODE).
runCommand(`docker build --build-arg SCONE_NODE=${trustedZoneImage} --build-arg ENCLAVE_NAME_SECURELOCK=${ENCLAVE_NAME_SECURELOCK} -t etny-securelock:latest .`);
runCommand('docker tag etny-securelock localhost:5000/etny-securelock');
runCommand('docker push localhost:5000/etny-securelock');

// The securelock this build pushed, recorded for ecld-publish to check the
// image its tree serves against before measuring it (localRegistry.js): the
// digest of the pushed manifest and the MRENCLAVE scone-signer signed, from
// the image's /signed_mrenclave.txt. A publish of a build without these
// records is refused.
let pushed;
try {
  pushed = localRegistry.pushedSecurelock((command) => shell.exec(command, { silent: true }).stdout);
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
}
writeEnv('SECURELOCK_IMAGE_DIGEST', pushed.digest);
writeEnv('MRENCLAVE_SECURELOCK_SIGNED', pushed.signed);
console.log(`\t✔  Securelock image ${pushed.digest}, signed MRENCLAVE ${pushed.signed}`);
process.chdir('..');

console.log(`ENCLAVE_NAME_TRUSTEDZONE: ${ENCLAVE_NAME_TRUSTEDZONE}`);
writeEnv('ENCLAVE_NAME_TRUSTEDZONE', ENCLAVE_NAME_TRUSTEDZONE);

runCommand(`docker tag ${trustedZoneImage} localhost:5000/etny-trustedzone`);
runCommand('docker push localhost:5000/etny-trustedzone');

// The trustedzone this build bundles, recorded for ecld-publish
// (publishChecks.js): the tag it was pulled by, the digest of the manifest
// pushed into the tree and the measurement it is signed with.
let bundled;
try {
  bundled = localRegistry.pushedTrustedzone((command) => shell.exec(command, { silent: true }).stdout, trustedZoneImage);
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
}
writeEnv('TRUSTEDZONE_IMAGE_REF', trustedZoneImage);
writeEnv('TRUSTEDZONE_IMAGE_DIGEST', bundled.digest);
writeEnv('MRENCLAVE_TRUSTEDZONE_SIGNED', bundled.signed);
console.log(`\t✔  Trustedzone image ${bundled.digest}, signed MRENCLAVE ${bundled.signed}`);


// Every network but an -unsafe one runs a LAS beside the enclaves: the SCONE
// 6.0.7 LAS the trustedzones are built and attested with (etny-nodenithy
// v3/build/las). An -unsafe network's compose carries none, and its bundle
// none either.
if (!unsafe) {
  const lasImage = 'registry.ethernity.cloud:443/debuggingdelight/ethernity-cloud-sdk-registry/sconecuratedimages/las:scone6.0.7';
  console.log('Pulling etny-las');
  runCommand(`docker pull ${lasImage}`);
  runCommand(`docker tag ${lasImage} localhost:5000/etny-las`);
  runCommand('docker push localhost:5000/etny-las');
}


process.chdir(currentDir);
runCommand('docker cp registry:/var/lib/registry registry');

console.log('Cleaning up');
fs.rmSync(destDir, { recursive: true, force: true });

// The build's target, written last: a build that stopped before records
// none, and ecld-publish refuses it (publishChecks.js targetRefusal).
for (const [key, value] of Object.entries(targetRecord(target, 'Nodenithy'))) writeEnv(key, value);
