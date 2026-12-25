'use strict';

/* The docker commands of ecld-build. Each runs from an argument list,
 * without a shell, and one that exits other than 0 throws BuildError, whose
 * message the build prints as its reason before it ends with status 1. A file
 * of an image is read in a container of the build's own,
 * `ecld-build-<project>-read`, removed before each read and as it ends. */

const childProcess = require('child_process');
const { SDK_REGISTRY } = require('./buildTarget.js');
const { REPO_DIGESTS_FORMAT, containerName, repoDigestIn, mrenclaveIn } = require('./localRegistry.js');

// The SCONE 6.0.7 LAS the composes of every network but an -unsafe one run
// beside the enclaves, named by its tag and by the digest docker pulls.
const LAS_IMAGE = `${SDK_REGISTRY}/sconecuratedimages/las:scone6.0.7`
  + '@sha256:ef62f107aa9b8c72444b334e5f654b5c6728aa76f5a48bb2da63aa90d99f10c8';
// The file of a securelock's and a trustedzone's image that holds the
// measurement it is signed with.
const SIGNED_MRENCLAVE_FILE = '/signed_mrenclave.txt';
// The file of a securelock's image that lists the packages its enclave's
// root holds, one a line: in a Nodenithy image each package's path in the
// enclave and its version (nodenithy/build/securelock/scripts/packages.js),
// in a Pynithy image what pip freeze prints of the enclave's site-packages
// (pynithy/build/securelock/Dockerfile.tpl).
const PACKAGES_FILE = '/securelock_packages.txt';

// A docker command of the build that failed; its message names the command
// and its reason.
class BuildError extends Error {}

// Runs `docker <args>`. With `capture` its standard output is answered and
// its error output is kept for the reason; otherwise both go to the terminal
// and '' is answered. Throws BuildError where docker cannot be run, naming
// why, and where it exits other than 0: `docker <args> exited with
// <status>`, with docker's error output after a colon where it was captured.
function docker(args, { capture = false } = {}) {
  const run = childProcess.spawnSync('docker', args, { stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8' });
  if (run.error) throw new BuildError(`docker ${args.join(' ')} could not be run: ${run.error.message}`);
  if (run.status !== 0) {
    const errorOutput = capture ? String(run.stderr || '').trim() : '';
    throw new BuildError(`docker ${args.join(' ')} exited with ${run.status === null ? run.signal : run.status}${errorOutput ? `: ${errorOutput}` : ''}`);
  }
  return capture ? String(run.stdout || '') : '';
}

// Tags `image` as `repository` of `registry` (localRegistry.js
// LocalRegistry) with the tag latest and pushes it; answers the reference
// pushed.
function push(image, registry, repository) {
  const reference = `${registry.image(repository)}:latest`;
  docker(['tag', image, reference]);
  docker(['push', reference]);
  return reference;
}

// The digest of the manifest of `image` as pushed (`sha256:` and 64 hex
// digits, docker's RepoDigest of the registry's tag). Throws BuildError
// where docker records none.
function pushedDigest(image) {
  const digests = docker(['inspect', image, '--format', REPO_DIGESTS_FORMAT], { capture: true });
  const digest = repoDigestIn(digests, image);
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
    throw new BuildError(`docker records no digest of ${image} after the push (got '${digests.trim()}').`);
  }
  return digest;
}

// The container a build of `project` reads the files of its images in.
const readContainer = (project) => `${containerName('ecld-build', project || 'build')}-read`;

// The text of the file `filePath` of `image`, read with cat in the read
// container of `project`'s build.
function imageFile(project, image, filePath) {
  const container = readContainer(project);
  try {
    docker(['rm', '-f', container], { capture: true });
  } catch (e) {
    if (!(e instanceof BuildError)) throw e;
  }
  return docker(['run', '--rm', '--name', container, '--entrypoint', 'cat', image, filePath], { capture: true });
}

// The 64 hex digits of `image`'s /signed_mrenclave.txt, the measurement it
// is signed with; `what` names the image in the reason. Throws BuildError
// where the read fails or the file holds none.
function signedMrenclave(project, image, what) {
  let text;
  let mrenclave = '';
  try {
    text = imageFile(project, image, SIGNED_MRENCLAVE_FILE);
    mrenclave = mrenclaveIn(text);
  } catch (e) {
    if (!(e instanceof BuildError)) throw e;
    text = e.message;
  }
  if (!mrenclave) {
    throw new BuildError(`the ${what} image holds no signed MRENCLAVE in ${SIGNED_MRENCLAVE_FILE} (got '${text.trim()}').`);
  }
  return mrenclave;
}

// The lines that print the packages the enclave's root of the securelock
// image `image` holds, read in the read container of `project`'s build:
// `heading`, the build's first line, then each line its PACKAGES_FILE
// lists. Throws BuildError where the read fails.
function packagesNotice(project, image, heading) {
  const listed = imageFile(project, image, PACKAGES_FILE).split('\n').map((line) => line.trim()).filter(Boolean);
  return [heading, ...listed.map((line) => `\t   ${line}`)];
}

// The image `built` a build of `project` pushed as `pushed`, as .env
// records it: the digest of the pushed manifest and the measurement it is
// signed with.
function pushedImage(project, pushed, built, what) {
  return { digest: pushedDigest(pushed), signed: signedMrenclave(project, built, what) };
}

// Pulls the LAS and pushes it to `registry` as its repository etny-las, on
// `row` (networks.js) unless it is a twin: an -unsafe network's compose runs
// no LAS, so its tree carries none. Answers the digest of the manifest
// pushed, '' where none is.
function pushLas(row, registry) {
  if (row.twinOf) return '';
  docker(['pull', LAS_IMAGE]);
  push(LAS_IMAGE, registry, 'etny-las');
  return pushedDigest(registry.image('etny-las'));
}

module.exports = {
  LAS_IMAGE, SIGNED_MRENCLAVE_FILE, PACKAGES_FILE, BuildError, docker, push, pushedDigest, readContainer, imageFile, signedMrenclave,
  packagesNotice, pushedImage, pushLas,
};
