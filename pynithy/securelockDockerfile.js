'use strict';

/* The Pynithy securelock's build context and its two Dockerfiles. The
 * package's pynithy/build/securelock is ethernity-cloud-sdk-py's securelock
 * tree (scripts/sync-pynithy.mjs), which a build reads and never writes:
 * stageContext makes the build's context of it as that SDK's build stages
 * it (commands/pynithy/build.py copy_from_module_to_build_dir), and
 * renderBaseDockerfile and renderSecurelockDockerfile write Dockerfile.base
 * and Dockerfile of its two templates, every occurrence of each token
 * replaced (render_base_dockerfile, render_securelock_dockerfile). */

const fs = require('fs');
const path = require('path');
const { SDK_REGISTRY } = require('../buildTarget.js');

// The SCONE Python base of the securelock, by its repository, its tag and
// its digest: the interpreter and the standard library of the enclave's
// root are its (ethernity-cloud-sdk-py commands/enums.py BASE_IMAGE_TAG).
const BASE_IMAGE_REPO = `${SDK_REGISTRY}/sconecuratedimages/apps`;
const BASE_IMAGE_TAG = 'python-3.14.6-alpine3.24-scone6.0.7'
  + '@sha256:55b63a0ad36d77b30aec17a96db0a7dc44b0667c6e132f6b2b8e869c2adddf89';
// The build scripts Dockerfile.tpl copies out of the context's scripts/.
const BUILD_SCRIPTS = Object.freeze(['binary-fs-build.sh', 'pyfreeze.sh', 'enclave-root.sh']);
// The template pyfreeze.sh renders securelock.py from: the build's file, not
// the enclave's, which the context holds in template/.
const SECURELOCK_TEMPLATE = 'securelock.py.tmpl';
// The securelock's CAS session name. The link line gives it to the launcher
// as a C string literal inside a shell word (FIXED_START_SESSION), and it
// names the directories the session places its files in: letters, digits,
// dots, dashes and underscores alone.
const SESSION_NAME = /^[A-Za-z0-9._-]+$/;

// The enclave-creation parameters scone-signer signs /usr/local/bin/python
// with, the interpreter the ENTRYPOINT runs. They match the runtime
// environment the image's ENV and the composes give it: scone-signer embeds
// SCONE's defaults for anything not passed as a flag, and a drift makes SCONE
// recompute MRENCLAVE and re-sign the enclave as debug at load.
const signFlags = (heap) =>
  `--key=/enclave-key.pem --env --heap=${heap} --stack=4M --tcs=64 --dlopen=1 --extensions=/lib/libbinary-fs.so`;

// `template` with every occurrence of `token` replaced by `value`, taken as
// it stands.
const every = (template, token, value) => template.split(token).join(String(value));

/**
 * Makes `staged` anew as the build's context, of the mirror `mirror`: its
 * Dockerfile.base.tpl, Dockerfile.tpl and requirements.txt, BUILD_SCRIPTS
 * under scripts/, fixed-start/ whole, src/ less SECURELOCK_TEMPLATE and every
 * entry named __pycache__, and SECURELOCK_TEMPLATE under template/. Writes
 * nothing under `mirror`.
 */
function stageContext(mirror, staged) {
  fs.rmSync(staged, { recursive: true, force: true });
  fs.mkdirSync(path.join(staged, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(staged, 'template'));
  for (const file of ['Dockerfile.base.tpl', 'Dockerfile.tpl', 'requirements.txt']) {
    fs.copyFileSync(path.join(mirror, file), path.join(staged, file));
  }
  for (const script of BUILD_SCRIPTS) fs.copyFileSync(path.join(mirror, 'scripts', script), path.join(staged, 'scripts', script));
  fs.cpSync(path.join(mirror, 'fixed-start'), path.join(staged, 'fixed-start'), { recursive: true });
  const src = path.join(mirror, 'src');
  const template = path.join(src, SECURELOCK_TEMPLATE);
  fs.cpSync(src, path.join(staged, 'src'), {
    recursive: true,
    filter: (from) => from !== template && path.basename(from) !== '__pycache__',
  });
  fs.copyFileSync(template, path.join(staged, 'template', SECURELOCK_TEMPLATE));
}

/** Dockerfile.base of `template`, the text of Dockerfile.base.tpl: the base by its repository, tag and digest. */
function renderBaseDockerfile(template) {
  return every(every(template, '__DOCKER_REPO_URL__', BASE_IMAGE_REPO), '__BASE_IMAGE_TAG__', BASE_IMAGE_TAG);
}

/**
 * @param {string} template the text of Dockerfile.tpl
 * @param {object} v the build's values (buildTarget.js dockerfileValues):
 *   enclaveName (the session's name), bucket, smartContractAddress,
 *   imageRegistryAddress, rpcUrl, chainId, trustedZoneImage, networkType,
 *   validatorRegistryAddress ('' for none), memory (SCONE_HEAP), esrEnvBlock
 *   (the ENV line of the state registry, '' with saved state off) and
 *   production (sign --production)
 * @returns {string} the Dockerfile: each line __ESR_ENV__ the ESR line or
 *   nothing, each __SCONE_ALLOW_DLOPEN__ ENV SCONE_ALLOW_DLOPEN=1, and
 *   __SCONE_SIGN__ the signer's line
 * @throws where enclaveName holds a character other than letters, digits,
 *   dots, dashes and underscores
 */
function renderSecurelockDockerfile(template, v) {
  if (!SESSION_NAME.test(String(v.enclaveName))) {
    throw new Error(`the session name ${JSON.stringify(v.enclaveName)} is not letters, digits, dots, dashes and underscores alone`);
  }
  const tokens = [
    ['__SECURELOCK_SESSION__', v.enclaveName],
    ['__BUCKET_NAME__', v.bucket],
    ['__SMART_CONTRACT_ADDRESS__', v.smartContractAddress],
    ['__IMAGE_REGISTRY_ADDRESS__', v.imageRegistryAddress],
    ['__RPC_URL__', v.rpcUrl],
    ['__CHAIN_ID__', v.chainId],
    ['__TRUSTED_ZONE_IMAGE__', v.trustedZoneImage],
    ['__NETWORK_TYPE__', v.networkType],
    ['__VALIDATOR_REGISTRY_ADDRESS__', v.validatorRegistryAddress || ''],
    ['__MEMORY_TO_ALLOCATE__', v.memory],
    ['__SCONE_ALLOW_DLOPEN__', 'ENV SCONE_ALLOW_DLOPEN=1'],
    ['__SCONE_SIGN__', `RUN scone-signer sign ${signFlags(v.memory)}${v.production ? ' --production' : ''} /usr/local/bin/python`],
  ];
  const rendered = template.replace(/^__ESR_ENV__\r?\n/gm, () => (v.esrEnvBlock ? `${v.esrEnvBlock}\n` : ''));
  return tokens.reduce((text, [token, value]) => every(text, token, value), rendered);
}

module.exports = { stageContext, renderBaseDockerfile, renderSecurelockDockerfile };
