// What a network's row (networks.js) says of its CAS and its names.
//
// A row that holds a SessionRegistry is CAS-attested by the ethernity-cas
// validator set: ecld-publish registers the securelock session there (body
// pinned to IPFS as CIDv1/raw/sha2-256), provisions the enclave from a
// validator resolved out of the row's ValidatorRegistry, and the securelock
// takes its certificate from the CAS session and verifies the CAS against the
// registry baked into it. A twin (an -unsafe network) has no CAS: its
// securelock self-signs from MR_ENCLAVE.
const networks = require('../networks.js');

// Whether the securelock of `row` takes its certificate from a CAS session.
const casProvisioned = (row) => Boolean(row && row.sessionRegistry);

// The -unsafe networks, by BLOCKCHAIN_NETWORK, each with the network whose
// chain it is on: no CAS and no LAS, the securelock debug-signed and
// self-signing from MR_ENCLAVE, registered as <project>-unsafe, and run only
// against an -unsafe trustedzone.
const UNSAFE_NETWORKS = Object.freeze(Object.fromEntries(networks.ROWS.filter((r) => r.twinOf).map((r) => [r.name, r.twinOf])));

// Whether `network` names a twin, read without regard to its case.
const isUnsafeNetwork = (network) => Boolean((networks.rowOf(network) || {}).twinOf);

// The name an image is registered and run under on `network`: <name>-unsafe
// on an -unsafe network. A dApp's securelock is <project>-unsafe there, so its
// two variants never share an image name, and an -unsafe network's
// trustedzone is the -unsafe variant of its sibling's.
const nameOnNetwork = (name, network) =>
  !name || !isUnsafeNetwork(network) || name.endsWith('-unsafe') ? name : `${name}-unsafe`;

// The network part of ENCLAVE_NAME_SECURELOCK: the second word of
// BLOCKCHAIN_NETWORK, with _unsafe on an -unsafe network so the two variants
// never share a session name.
const sessionTag = (network) =>
  `${network.split('_')[1].toLowerCase()}${isUnsafeNetwork(network) ? '_unsafe' : ''}`;

// A compose template rendered for its network. A line tagged `# __CAS_ONLY__`
// serves CAS attestation and is kept where a CAS provisions the enclaves, one
// tagged `# __NO_CAS_ONLY__` where they self-sign, and one tagged
// `# __SAFE_ONLY__` (the LAS) on every network but an -unsafe one. Kept lines
// lose their tag.
const renderCompose = (content, cas, unsafe) => content
  .split('\n')
  .filter((line) => !(/# __CAS_ONLY__$/.test(line) && !cas))
  .filter((line) => !(/# __NO_CAS_ONLY__$/.test(line) && cas))
  .filter((line) => !(/# __SAFE_ONLY__$/.test(line) && unsafe))
  .map((line) => line.replace(/\s*# __(?:CAS|NO_CAS|SAFE)_ONLY__$/, ''))
  .join('\n');

// The securelock session's ESR environment entry. A CAS-provisioned enclave
// takes its environment from the session, not from the image's ENV, so the
// state registry the build baked, the row's, is set here too; with saved
// state off, or on a row that holds none, the entry is a YAML comment.
const esrSessionEnvironment = (env, row) => {
  if (!networks.stateOn(env) || !row || !row.stateRegistry) return '# ESR not enabled';
  return `ESR_CONTRACT_ADDRESS: "${row.stateRegistry}"`;
};

module.exports = {
  casProvisioned, UNSAFE_NETWORKS, isUnsafeNetwork, nameOnNetwork, sessionTag, renderCompose, esrSessionEnvironment,
};
