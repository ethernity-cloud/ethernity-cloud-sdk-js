// ecld-build of a Pynithy project: the securelock's image, built from the
// package's mirror of ethernity-cloud-sdk-py's securelock
// (pynithy/build/securelock) and the project's src/serverless, and the image
// tree the publish uploads.
//
// The build's context is a directory of its own, the package's
// pynithy/build/staged, made anew at each build of the mirror's files as
// the Python SDK's build stages them (securelockDockerfile.js stageContext)
// and of src/serverless; no file under pynithy/build/securelock is written.
// In it the build makes three images, in the Python SDK's order:
// etny-securelock-base:latest (Dockerfile.base, the SCONE Python base by
// its digest), etny-securelock-serverless:latest (src/serverless/
// Dockerfile.serverless where the project holds one, else a tag of the
// base) and etny-securelock:latest (Dockerfile). Its other docker objects
// are the registry it pushes to (`ecld-build-<project>-registry`, on
// 127.0.0.1 at a port free there, its storage a volume of its own;
// localRegistry.js LocalRegistry.forBuild), the container it reads its
// images' files with (`ecld-build-<project>-read`) and the tags of its
// registry's address; it removes no other container and no other image.
// Every docker command runs from an argument list, without a shell
// (buildDocker.js), and one that fails ends the build with status 1 and its
// reason. The registry, with its volume and those tags, and the staged
// directory are removed when the build ends, on every end: a good one, a
// step that fails, an interrupt, end or hang-up signal.
//
// The tree is the build registry's storage, copied out as
// <project>/registry: the securelock, the trustedzone the network's pipeline
// published and, but on an -unsafe network, the LAS, each in its repository
// with the tag latest. The digest of each manifest pushed is recorded in
// .env.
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
const securelockDockerfile = require('./securelockDockerfile.js');
const pythonBackend = require('./pythonBackend.js');
const { LocalRegistry } = require('../localRegistry.js');
const buildDocker = require('../buildDocker.js');
const serverlessEnvFiles = require('../serverlessEnvFiles.js');
const serverlessFiles = require('../serverlessFiles.js');
const { buildTarget, dockerfileValues } = require('../buildTarget.js');
const { targetRecord } = require('../publishChecks.js');
const networks = require('../networks.js');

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
writeEnv('TRUSTED_ZONE_IMAGE', target.trustedzone);
if (target.stateRegistry) {
  writeEnv('ESR_CONTRACT_ADDRESS', target.stateRegistry);
  console.log(`\t✔  ESR registry [the state registry of the network's PoX 2.0]: ${target.stateRegistry}`);
}

// The tree of a build before.
const treeDir = path.join(currentDir, 'registry');
fs.rmSync(treeDir, { recursive: true, force: true });
const packageBuildDir = path.join(currentDir, 'node_modules/@ethernity-cloud/sdk-js/pynithy/build');
// The package's mirror of the Python SDK's securelock, and the build's context.
const mirrorDir = path.join(packageBuildDir, 'securelock');
const stagedDir = path.join(packageBuildDir, 'staged');

const srcDir = './src/serverless';

// Fail the build NOW if the backend is missing: an enclave built without one
// runs every task into "name 'X' is not defined" on-chain. The file is not
// read here; the image's build imports it, and a backend that does not load
// ends the build there.
if (!fs.existsSync(path.join(srcDir, 'backend.py'))) {
  console.error(`ERROR: ${path.join(srcDir, 'backend.py')} not found.`);
  console.error('       The securelock enclave loads your functions from src/serverless/backend.py.');
  console.error('       Run ecld-init to scaffold it, or create the file before building.');
  process.exit(1);
}

// With saved state on, a payload of the dApp is one call of a backend
// function with literal values, which the securelock holds it to; this
// build checks nothing of it.
if (networks.stateOn(process.env)) console.log(pythonBackend.PYTHON_NOT_READ);

// What the image holds of src/serverless (serverlessFiles.js), a directory
// named __pycache__ no entry: an entry the image cannot hold, and a .env* or
// key file or a link that leads out of src/serverless that ECLD_BAKE does
// not name, end the build here; every file and link baked is printed.
let baked;
try {
  baked = serverlessFiles.bakedFiles(serverlessFiles.entriesOf(srcDir, pythonBackend.NOT_ENTRIES),
    serverlessFiles.bakedExceptions(process.env[serverlessFiles.BAKE_SETTING]));
} catch (e) {
  (e.lines || [`ERROR: ${e.message}`]).forEach((line) => console.error(line));
  process.exit(1);
}
serverlessFiles.bakeNotice(baked).forEach((line) => console.log(line));

// The SGX key-gen module ships as a PREBUILT get_sgx_report.so (never the .c
// source), a build artifact of the etny-pynithy pipeline, which the
// securelock's Dockerfile bakes into the enclave's root and does not
// compile: a package without it ends the build here.
if (!fs.existsSync(path.join(mirrorDir, 'src', 'get_sgx_report.so'))) {
  console.error('ERROR: securelock/src/get_sgx_report.so not found.');
  console.error('       The SDK ships the SGX key-gen module as a prebuilt .so, not source.');
  console.error('       It is a build artifact of the etny-pynithy pipeline; copy it into');
  console.error('       securelock/src/ (see scripts/README-keygen.md) before building.');
  process.exit(1);
}

// The build's own objects, removed when the build ends, on every end: the
// registry with its volume and the tags of its address, and the staged
// directory, which is left as the working directory before it is removed.
// An interrupt, end or hang-up signal ends the build through process.exit,
// status 130, so that the 'exit' listener runs.
const project = process.env.PROJECT_NAME || 'build';
const registry = LocalRegistry.forBuild(project);
process.on('exit', () => {
  registry.stop();
  process.chdir(currentDir);
  fs.rmSync(stagedDir, { recursive: true, force: true });
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

// The build's context: the mirror's files, then src/serverless as it is, its
// links kept as links, a directory named __pycache__ left out.
console.log(`Staging the build's context in ${stagedDir}`);
try {
  securelockDockerfile.stageContext(mirrorDir, stagedDir);
} catch (e) {
  console.error(`ERROR: the securelock's files could not be staged into the build's context: ${e.message}`);
  process.exit(1);
}
const destDir = path.join(stagedDir, 'src', 'serverless');
console.log(`Copying ${srcDir} to ${destDir}`);
try {
  serverlessFiles.copyServerless(srcDir, destDir, pythonBackend.NOT_ENTRIES);
} catch (e) {
  console.error(`ERROR: src/serverless could not be copied into the build's context: ${e.message}`);
  process.exit(1);
}

// The securelock's protected heap (SCONE_HEAP), signed into the enclave and
// set on the run/docker-compose securelock service; ECLD_MEMORY_TO_ALLOCATE
// overrides the default. Read back by ecld-publish (run.js), which renders
// it into the composes.
const MEMORY_TO_ALLOCATE = (process.env.ECLD_MEMORY_TO_ALLOCATE || '').trim() || '1024M';
writeEnv('MEMORY_TO_ALLOCATE', MEMORY_TO_ALLOCATE);

const ENCLAVE_NAME_TRUSTEDZONE = target.trustedzone;
const ENCLAVE_NAME_SECURELOCK = `${process.env.PROJECT_NAME}-SECURELOCK-V3-${casConfig.sessionTag(process.env.BLOCKCHAIN_NETWORK)}-${VERSION}`.replace(/\//g, '_').replace(/-/g, '_');
// The images the build makes, by the tags the Dockerfiles name them.
const BASE_IMAGE = 'etny-securelock-base:latest';
const SERVERLESS_IMAGE = 'etny-securelock-serverless:latest';
const SECURELOCK_BUILT = 'etny-securelock:latest';
// The first line of the packages the build prints of the securelock image.
const PACKAGES_HEADING = '\u276f\u276f The packages the securelock\'s enclave holds, as pip resolved them:';

// The images of the tree, pushed to the build's registry, and the tree
// copied out of it; each is recorded in .env as it is pushed. Throws where a
// docker command fails (buildDocker.js BuildError) and where the registry
// does not start or its storage cannot be copied.
async function buildImages() {
  console.log(`Starting the build's registry ${registry.container}`);
  await registry.start();
  console.log(`\t✔  The build's registry answers at ${registry.host}`);

  // The session's name is given to the launcher as a C string literal inside
  // a shell word (the link line's FIXED_START_SESSION) and names the
  // directories the session places its files in.
  console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
  if (!/^[A-Za-z0-9._-]+$/.test(ENCLAVE_NAME_SECURELOCK)) {
    console.error(`ERROR: the securelock's session name ${JSON.stringify(ENCLAVE_NAME_SECURELOCK)} is not letters, digits, dots, dashes and underscores alone.`);
    process.exit(1);
  }
  writeEnv('ENCLAVE_NAME_SECURELOCK', ENCLAVE_NAME_SECURELOCK);

  process.chdir(stagedDir);
  console.log('Building etny-securelock-base');
  fs.writeFileSync('Dockerfile.base', securelockDockerfile.renderBaseDockerfile(fs.readFileSync('Dockerfile.base.tpl', 'utf8')));
  buildDocker.docker(['build', '-f', 'Dockerfile.base', '-t', BASE_IMAGE, '.']);

  // src/serverless/Dockerfile.serverless builds on etny-securelock-base and
  // adds what the dApp needs at the system level.
  if (fs.existsSync('src/serverless/Dockerfile.serverless')) {
    console.log('Adding customizations from Dockerfile.serverless');
    buildDocker.docker(['build', '-f', 'src/serverless/Dockerfile.serverless', '-t', SERVERLESS_IMAGE, '.']);
  } else {
    buildDocker.docker(['tag', BASE_IMAGE, SERVERLESS_IMAGE]);
  }

  // A securelock of a row that is no twin is signed --production: its CAS
  // session admits production enclaves only, and a debug-signed one is refused
  // at attestation. A twin's securelock self-signs and is signed debug with the
  // same explicit params.
  console.log('Building etny-securelock');
  fs.writeFileSync('Dockerfile', securelockDockerfile.renderSecurelockDockerfile(fs.readFileSync('Dockerfile.tpl', 'utf8'),
    dockerfileValues(target, { enclaveName: ENCLAVE_NAME_SECURELOCK, memory: MEMORY_TO_ALLOCATE })));
  buildDocker.docker(['build', '--build-arg', `SECURELOCK_SESSION=${ENCLAVE_NAME_SECURELOCK}`, '-t', SECURELOCK_BUILT, '.']);
  buildDocker.packagesNotice(project, SECURELOCK_BUILT, PACKAGES_HEADING).forEach((line) => console.log(line));
  buildDocker.push(SECURELOCK_BUILT, registry, 'etny-securelock');

  // The securelock this build pushed, recorded for ecld-publish to check the
  // image its tree serves against before measuring it (localRegistry.js): the
  // digest of the pushed manifest and the MRENCLAVE scone-signer signed, from
  // the image's /signed_mrenclave.txt. A publish of a build without these
  // records is refused.
  const pushed = buildDocker.pushedImage(project, registry.image('etny-securelock'), SECURELOCK_BUILT, 'securelock');
  writeEnv('SECURELOCK_IMAGE_DIGEST', pushed.digest);
  writeEnv('MRENCLAVE_SECURELOCK_SIGNED', pushed.signed);
  console.log(`\t✔  Securelock image ${pushed.digest}, signed MRENCLAVE ${pushed.signed}`);
  process.chdir(currentDir);

  console.log(`ENCLAVE_NAME_TRUSTEDZONE: ${ENCLAVE_NAME_TRUSTEDZONE}`);
  writeEnv('ENCLAVE_NAME_TRUSTEDZONE', ENCLAVE_NAME_TRUSTEDZONE);

  // The trustedzone is not built here: the etny-pynithy CI builds, measures and
  // registers it on-chain, and publishes that exact image to the ethernity registry
  // under <image_name>/trustedzone:<tag>, the row's trustedzone and tag. Bundling
  // anything else would pair the securelock with a trustedzone whose key does not
  // match the on-chain cert, so a failed pull fails the build.
  const trustedZoneImage = target.reference;
  console.log(`Pulling the published trustedzone: ${trustedZoneImage}`);
  buildDocker.docker(['pull', trustedZoneImage]);
  buildDocker.push(trustedZoneImage, registry, 'etny-trustedzone');

  // The trustedzone this build bundles, recorded for ecld-publish
  // (publishChecks.js): the tag it was pulled by, the digest of the manifest
  // pushed into the tree and the measurement it is signed with.
  const bundled = buildDocker.pushedImage(project, registry.image('etny-trustedzone'), trustedZoneImage, 'trustedzone');
  writeEnv('TRUSTEDZONE_IMAGE_REF', trustedZoneImage);
  writeEnv('TRUSTEDZONE_IMAGE_DIGEST', bundled.digest);
  writeEnv('MRENCLAVE_TRUSTEDZONE_SIGNED', bundled.signed);
  console.log(`\t✔  Trustedzone image ${bundled.digest}, signed MRENCLAVE ${bundled.signed}`);

  // Every network but an -unsafe one runs a LAS beside the enclaves: the SCONE
  // 6.0.7 LAS the trustedzones are built and attested with. An -unsafe
  // network's compose carries none, and its tree none either. The digest of
  // the LAS's manifest pushed is recorded for ecld-publish (publishChecks.js),
  // empty where none is.
  const lasDigest = buildDocker.pushLas(target.row, registry);
  writeEnv('LAS_IMAGE_DIGEST', lasDigest);
  if (lasDigest) console.log(`\t✔  LAS image ${lasDigest}`);

  console.log(`Saving the image tree to ${treeDir}`);
  registry.saveTree(treeDir);
}

try {
  await buildImages();
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
}

// The build's target, written last: a build that stopped before records
// none, and ecld-publish refuses it (publishChecks.js targetRefusal).
for (const [key, value] of Object.entries(targetRecord(target, 'Pynithy'))) writeEnv(key, value);
