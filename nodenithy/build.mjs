// ecld-build of a Nodenithy project: the securelock's image, built from the
// project's src/serverless, and the image tree the publish uploads.
//
// The build's own docker objects are the registry it pushes to
// (`ecld-build-<project>-registry`, on 127.0.0.1 at a port free there, its
// storage a volume of its own; localRegistry.js LocalRegistry.forBuild), the
// container it reads its images' files with (`ecld-build-<project>-read`),
// the image it builds (`etny-securelock:latest`) and the tags of its
// registry's address; it removes no other container and no other image.
// Every docker command runs from an argument list, without a shell
// (buildDocker.js), and one that fails ends the build with status 1 and its
// reason. The registry, with its volume and those tags, and the copy of
// src/serverless in the build's context are removed when the build ends, on
// every end: a good one, a step that fails, an interrupt, end or hang-up
// signal.
//
// The tree is the build registry's storage, copied out as
// <project>/registry: the securelock, the trustedzone the network's pipeline
// published and, but on an -unsafe network, the LAS, each in its repository
// with the tag latest. The digest of each manifest pushed is recorded in
// .env, and the publish holds the tree to the three.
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
const { LocalRegistry } = require('../localRegistry.js');
const buildDocker = require('../buildDocker.js');
const serverlessEnvFiles = require('../serverlessEnvFiles.js');
const serverlessFiles = require('../serverlessFiles.js');
const { buildTarget, dockerfileValues } = require('../buildTarget.js');
const { targetRecord } = require('../publishChecks.js');
const networks = require('../networks.js');
const payloadForm = require('./build/securelock/src/payload_form.js');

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
writeEnv('TRUSTED_ZONE_IMAGE', target.trustedzone);
if (target.stateRegistry) {
  writeEnv('ESR_CONTRACT_ADDRESS', target.stateRegistry);
  console.log(`\t✔  ESR registry [the state registry of the network's PoX 2.0]: ${target.stateRegistry}`);
}

// The tree of a build before.
const treeDir = path.join(currentDir, 'registry');
fs.rmSync(treeDir, { recursive: true, force: true });
const buildDir = path.join(currentDir, 'node_modules/@ethernity-cloud/sdk-js/nodenithy/build');

const srcDir = './src/serverless';
const destDir = path.join(buildDir, 'securelock/src/serverless');

// Fail the build NOW if the backend is missing. The image's build loads it
// with the packages the image holds (Dockerfile.tmpl, the stage backend),
// and a module it requires that the image does not hold ends the build
// there.
const backendFile = path.join(srcDir, 'backend.js');
if (!fs.existsSync(backendFile)) {
  console.error(`ERROR: ${backendFile} not found.`);
  console.error('       The securelock enclave loads your functions from src/serverless/backend.js;');
  console.error('       without it no backend function will exist inside the enclave.');
  console.error('       Run ecld-init to scaffold it, or create the file before building.');
  process.exit(1);
}
// The dApp's packages are installed in the image with npm ci, which installs
// the tree of a package-lock.json alone.
if (fs.existsSync(path.join(srcDir, 'package.json')) && !fs.existsSync(path.join(srcDir, 'package-lock.json'))) {
  console.error('ERROR: src/serverless holds a package.json and no package-lock.json beside it, and the image installs the dApp\'s packages with npm ci from that lock file alone: run npm install in src/serverless, then build again.');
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

// With saved state on a payload of the dApp is one call of a function the
// backend declares, or of the SDK's calls (payload_form.js, the securelock's
// own module): the names the file's text declares callable are printed, a
// file the parser refuses ends the build, and the project's sample payload,
// ECLD_TEST_CODE, is held to a plain task's form.
if (networks.stateOn(process.env)) {
  let names;
  try {
    names = payloadForm.declaredFunctions(fs.readFileSync(backendFile, 'utf8'));
  } catch (e) {
    console.error(`ERROR: src/serverless/backend.js is not read as a script (line ${e && e.loc ? e.loc.line : '?'}). `
      + 'With saved state on, a payload calls the functions this file declares, and none can be listed.');
    process.exit(1);
  }
  console.log('Saved state is on: a payload of this dApp is one call of one of these functions, with literal values.');
  console.log(`  of src/serverless/backend.js: ${names.length ? names.join(', ') : 'none'}`);
  console.log(`  of the SDK: ${payloadForm.SDK_CALLS.join(', ')}`);
  console.log('Any other payload ends with task code 5 (PAYLOAD_NOT_DEFINED).');
  console.log('A name that is bound again when the backend loads is not called.');
  if (!names.length) {
    console.warn('WARNING: src/serverless/backend.js declares no function a payload can call. A function is called where the file '
      + 'declares it at its top as "function name(...)" or "async function name(...)" and exports it under that name.');
  }
  const sample = String(process.env.ECLD_TEST_CODE || '').trim();
  if (sample && payloadForm.payloadForm(sample, names) === null) {
    console.warn(`WARNING: ECLD_TEST_CODE is not a payload this dApp takes ("${payloadForm.PAYLOAD_REFUSED_TEXT}"). The build goes on.`);
  }
}

// What the image holds of src/serverless (serverlessFiles.js): an entry the
// image cannot hold, and a .env* or key file or a link that leads out of
// src/serverless that ECLD_BAKE does not name, end the build here; every
// file and link baked is printed.
let baked;
try {
  baked = serverlessFiles.bakedFiles(serverlessFiles.entriesOf(srcDir),
    serverlessFiles.bakedExceptions(process.env[serverlessFiles.BAKE_SETTING]));
} catch (e) {
  (e.lines || [`ERROR: ${e.message}`]).forEach((line) => console.error(line));
  process.exit(1);
}
serverlessFiles.bakeNotice(baked).forEach((line) => console.log(line));

// The build's own objects, removed when the build ends, on every end: the
// registry with its volume and the tags of its address, and the copy of
// src/serverless in the build's context. An interrupt, end or hang-up
// signal ends the build through process.exit, status 130, so that the
// 'exit' listener runs.
const project = process.env.PROJECT_NAME || 'build';
const registry = LocalRegistry.forBuild(project);
process.on('exit', () => {
  registry.stop();
  fs.rmSync(destDir, { recursive: true, force: true });
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

// src/serverless as it is, its links kept as links, in place of what the
// build's context held.
console.log(`Copying ${srcDir} to ${destDir}`);
try {
  serverlessFiles.copyServerless(srcDir, destDir);
} catch (e) {
  console.error(`ERROR: src/serverless could not be copied into the build's context: ${e.message}`);
  process.exit(1);
}

process.chdir(buildDir);

const ENCLAVE_NAME_TRUSTEDZONE = target.trustedzone;
const ENCLAVE_NAME_SECURELOCK = `${process.env.PROJECT_NAME}-SECURELOCK-V3-${casConfig.sessionTag(process.env.BLOCKCHAIN_NETWORK)}-${VERSION}`.replace(/\//g, '_').replace(/-/g, '_');
// The image the build makes of the securelock.
const SECURELOCK_BUILT = 'etny-securelock:latest';
// The first line of the packages the build prints of that image.
const PACKAGES_HEADING = '\u276f\u276f The packages the securelock\'s enclave holds, as npm ci installed them:';

// The images of the tree, pushed to the build's registry, and the tree
// copied out of it; each is recorded in .env as it is pushed. Throws where a
// docker command fails (buildDocker.js BuildError) and where the registry
// does not start or its storage cannot be copied.
async function buildImages() {
  console.log(`Starting the build's registry ${registry.container}`);
  await registry.start();
  console.log(`\t✔  The build's registry answers at ${registry.host}`);

  console.log(`ENCLAVE_NAME_SECURELOCK: ${ENCLAVE_NAME_SECURELOCK}`);
  writeEnv('ENCLAVE_NAME_SECURELOCK', ENCLAVE_NAME_SECURELOCK);

  // The trustedzone is not built here: the etny-nodenithy CI builds, measures and
  // registers it on-chain, and publishes that exact image to the ethernity registry
  // under <image_name>/trustedzone:<tag>, the row's trustedzone and tag. Bundling
  // anything else would pair the securelock with a trustedzone whose key does not
  // match the on-chain cert, so a failed pull fails the build.
  const trustedZoneImage = target.reference;
  console.log(`Pulling the published trustedzone: ${trustedZoneImage}`);
  buildDocker.docker(['pull', trustedZoneImage]);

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
    console.error('       securelock/src/ (see scripts/README-keygen.md) before building.');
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
    console.error('       securelock/src/ (see scripts/README-keygen.md) before building.');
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
  buildDocker.docker(['build', '--build-arg', `SCONE_NODE=${trustedZoneImage}`,
    '--build-arg', `ENCLAVE_NAME_SECURELOCK=${ENCLAVE_NAME_SECURELOCK}`, '-t', SECURELOCK_BUILT, '.']);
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
  process.chdir('..');

  console.log(`ENCLAVE_NAME_TRUSTEDZONE: ${ENCLAVE_NAME_TRUSTEDZONE}`);
  writeEnv('ENCLAVE_NAME_TRUSTEDZONE', ENCLAVE_NAME_TRUSTEDZONE);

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

  process.chdir(currentDir);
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
for (const [key, value] of Object.entries(targetRecord(target, 'Nodenithy'))) writeEnv(key, value);
