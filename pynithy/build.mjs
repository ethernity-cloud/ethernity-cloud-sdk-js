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
const buildDocker = require('../buildDocker.js');
const serverlessEnvFiles = require('../serverlessEnvFiles.js');
const { SDK_REGISTRY, buildTarget } = require('../buildTarget.js');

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
  target = buildTarget(process.env, 'Pynithy');
} catch (e) {
  (e.lines || [`ERROR: ${e.message}`]).forEach((line) => console.error(line));
  process.exit(1);
}
const { row } = target;
const unsafe = Boolean(row.twinOf);
const templateName = target.trustedzone;
writeEnv('TRUSTED_ZONE_IMAGE', templateName);
if (target.stateRegistry) {
  writeEnv('ESR_CONTRACT_ADDRESS', target.stateRegistry);
  console.log(`\t✔  ESR registry [the state registry of the network's PoX 2.0]: ${target.stateRegistry}`);
}

// The securelock pipeline (build/securelock: Dockerfile.base.tpl, Dockerfile.tpl,
// scripts/, fixed-start/, src/) is ethernity-cloud-sdk-py's, kept identical to
// it, and so are the images it builds on: the SCONE python 3.14 the enclave
// runs, and the SCONE 6.0.7 LAS that runs beside it.
const BASE_IMAGE_REPO = `${SDK_REGISTRY}/sconecuratedimages/apps`;
const BASE_IMAGE_TAG = 'python-3.14.6-alpine3.24-scone6.0.7';
const LAS_IMAGE = `${SDK_REGISTRY}/sconecuratedimages/las:scone6.0.7`;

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

const buildDir = path.join(currentDir, 'node_modules/@ethernity-cloud/sdk-js/pynithy/build');
const srcDir = './src/serverless';
const destDir = path.join(buildDir, 'securelock/src/serverless');

// Fail the build NOW if the backend is missing: an enclave built without one
// runs every task into "name 'X' is not defined" on-chain.
if (!fs.existsSync(path.join(srcDir, 'backend.py'))) {
  console.error(`ERROR: ${path.join(srcDir, 'backend.py')} not found.`);
  console.error('       The securelock enclave loads your functions from src/serverless/backend.py.');
  console.error('       Run ecld-init to scaffold it, or create the file before building.');
  process.exit(1);
}

shell.rm('-rf', './registry');
['registry', 'las', 'etny-securelock', 'etny-trustedzone', 'etny-swift-stream'].forEach(removeContainer);
const dockerImg = shell.exec('docker images --filter reference="*etny*" -q', { silent: true }).stdout.trim();
if (dockerImg) {
  runCommand(`docker rmi ${dockerImg.split('\n').join(' ')} -f`);
}
const dockerImgReg = shell.exec('docker images --filter reference="*registry*" -q', { silent: true }).stdout.trim();
if (dockerImgReg) {
  runCommand(`docker rmi ${dockerImgReg.split('\n').join(' ')} -f`);
}

console.log(`Copying ${srcDir} to ${destDir}`);
fs.rmSync(destDir, { recursive: true, force: true });
fs.cpSync(srcDir, destDir, { recursive: true });
// The securelock Dockerfile pip-installs src/serverless/requirements.txt; a
// project without one installs nothing extra.
if (!fs.existsSync(path.join(destDir, 'requirements.txt'))) {
  fs.writeFileSync(path.join(destDir, 'requirements.txt'), '');
}

process.chdir(buildDir);

// A row that is no twin: the securelock takes its certificate from a CAS
// session. A twin's securelock self-signs from MR_ENCLAVE.
const casProvisioned = !unsafe;

// Enclave heap (SCONE_HEAP). Part of the measurement: publish runs the
// securelock with the value recorded here.
const MEMORY_TO_ALLOCATE = (process.env.ECLD_MEMORY_TO_ALLOCATE || process.env.MEMORY_TO_ALLOCATE || '256M').trim();
writeEnv('MEMORY_TO_ALLOCATE', MEMORY_TO_ALLOCATE);

runCommand('docker pull registry:2');
runCommand('docker run -d --restart=always -p 5000:5000 --name registry registry:2');

const ENCLAVE_NAME_SECURELOCK = `${process.env.PROJECT_NAME}-SECURELOCK-V3-${casConfig.sessionTag(process.env.BLOCKCHAIN_NETWORK)}-${VERSION}`.replace(/\//g, '_').replace(/-/g, '_');
console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
writeEnv('ENCLAVE_NAME_SECURELOCK', ENCLAVE_NAME_SECURELOCK);

process.chdir('securelock');

console.log('Building etny-securelock-base');
fs.writeFileSync('Dockerfile.base', fs.readFileSync('Dockerfile.base.tpl', 'utf8')
  .replace(/__DOCKER_REPO_URL__/g, BASE_IMAGE_REPO)
  .replace(/__BASE_IMAGE_TAG__/g, BASE_IMAGE_TAG));
runCommand('docker build -f Dockerfile.base -t etny-securelock-base:latest .');

// src/serverless/Dockerfile.serverless builds on etny-securelock-base and adds
// what the dApp needs at the system level.
if (fs.existsSync('src/serverless/Dockerfile.serverless')) {
  console.log('Adding customizations from Dockerfile.serverless');
  runCommand('docker build -f src/serverless/Dockerfile.serverless -t etny-securelock-serverless:latest .');
} else {
  runCommand('docker tag etny-securelock-base:latest etny-securelock-serverless:latest');
}

// The state registry of the row with saved state on (buildTarget.js), the
// one the trustedzone bakes. Rendered only when enabled, so non-ESR images
// keep byte-identical layers.
const ESR_WALLET_ADDRESS = String(process.env.ESR_WALLET_ADDRESS || '').trim();
let esrEnvBlock = '';
if (target.stateRegistry) {
  esrEnvBlock = `ENV ESR_CONTRACT_ADDRESS=${target.stateRegistry}\n`;
  if (/^0x[0-9a-fA-F]{40}$/.test(ESR_WALLET_ADDRESS)) {
    esrEnvBlock += `ENV ESR_WALLET_ADDRESS=${ESR_WALLET_ADDRESS}\n`;
  }
}

// Signs the EXECUTED binary (/usr/local/bin/python, the ENTRYPOINT and the
// compose command) with the enclave-creation params the runtime env repeats;
// scone-signer embeds SCONE defaults for anything not passed, and any drift
// makes SCONE recompute the measurement at load. A CAS-provisioned securelock
// is signed --production: the CAS session admits production enclaves only. A
// self-signing testnet securelock is signed debug.
const signFlags =
  `--key=/enclave-key.pem --env --heap=${MEMORY_TO_ALLOCATE} ` +
  `--stack=4M --tcs=64 --dlopen=1 --extensions=/lib/libbinary-fs.so`;

// The session's name is given to the launcher as a C string literal inside a
// shell word (the link line's FIXED_START_SESSION) and names the directories
// the session places its files in.
if (!/^[A-Za-z0-9._-]+$/.test(ENCLAVE_NAME_SECURELOCK)) {
  console.error(`ERROR: the securelock's session name ${JSON.stringify(ENCLAVE_NAME_SECURELOCK)} is not letters, digits, dots, dashes and underscores alone.`);
  process.exit(1);
}

console.log('Building etny-securelock');
fs.writeFileSync('Dockerfile', fs.readFileSync('Dockerfile.tpl', 'utf8')
  .replace(/__SECURELOCK_SESSION__/g, ENCLAVE_NAME_SECURELOCK)
  .replace(/__BUCKET_NAME__/g, `${templateName}-v3`)
  .replace(/__SMART_CONTRACT_ADDRESS__/g, row.pox)
  .replace(/__IMAGE_REGISTRY_ADDRESS__/g, row.imageRegistry)
  .replace(/__RPC_URL__/g, row.rpcUrl)
  .replace(/__CHAIN_ID__/g, String(row.chainId))
  .replace(/__TRUSTED_ZONE_IMAGE__/g, templateName)
  .replace(/__NETWORK_TYPE__/g, row.networkType)
  .replace(/__VALIDATOR_REGISTRY_ADDRESS__/g, row.validatorRegistry)
  .replace(/__MEMORY_TO_ALLOCATE__/g, MEMORY_TO_ALLOCATE)
  .replace(/__ESR_ENV__\r?\n/, esrEnvBlock)
  .replace('__SCONE_ALLOW_DLOPEN__', 'ENV SCONE_ALLOW_DLOPEN=1')
  .replace('__SCONE_SIGN__',
    `RUN scone-signer sign ${signFlags}${casProvisioned ? ' --production' : ''} /usr/local/bin/python`));

runCommand(`docker build --build-arg SECURELOCK_SESSION=${ENCLAVE_NAME_SECURELOCK} -t etny-securelock:latest .`);
runCommand('docker tag etny-securelock localhost:5000/etny-securelock');
runCommand('docker push localhost:5000/etny-securelock');

// The securelock this build pushed, recorded for ecld-publish to check the
// image its tree serves against before measuring it (localRegistry.js): the
// digest of the pushed manifest and the MRENCLAVE scone-signer signed, from
// the image's /signed_mrenclave.txt (buildDocker.js pushedImage). A publish
// of a build without these records is refused.
let pushed;
try {
  pushed = buildDocker.pushedImage(process.env.PROJECT_NAME, 'localhost:5000/etny-securelock', 'etny-securelock:latest', 'securelock');
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
}
writeEnv('SECURELOCK_IMAGE_DIGEST', pushed.digest);
writeEnv('MRENCLAVE_SECURELOCK_SIGNED', pushed.signed);
console.log(`\t✔  Securelock image ${pushed.digest}, signed MRENCLAVE ${pushed.signed}`);
process.chdir('..');

writeEnv('ENCLAVE_NAME_TRUSTEDZONE', templateName);

// The trustedzone is not built here: the etny-pynithy CI builds, measures and
// registers it on-chain, and publishes that exact image to the ethernity registry
// under <image_name>/trustedzone:<tag>, the row's trustedzone and tag. Bundling
// anything else would pair the securelock with a trustedzone whose key does not
// match the on-chain cert, so a failed pull fails the build.
const trustedZoneImage = target.reference;
console.log(`Pulling the published trustedzone: ${trustedZoneImage}`);
runCommand(`docker pull ${trustedZoneImage}`);
runCommand(`docker tag ${trustedZoneImage} localhost:5000/etny-trustedzone`);
runCommand('docker push localhost:5000/etny-trustedzone');

// Every network but an -unsafe one runs a LAS beside the enclaves; an -unsafe
// network's compose carries none, and its bundle none either.
if (!unsafe) {
  console.log('Pulling etny-las');
  runCommand(`docker pull ${LAS_IMAGE}`);
  runCommand(`docker tag ${LAS_IMAGE} localhost:5000/etny-las`);
  runCommand('docker push localhost:5000/etny-las');
}

process.chdir(currentDir);
runCommand('docker cp registry:/var/lib/registry registry');

console.log('Cleaning up');
fs.rmSync(destDir, { recursive: true, force: true });
