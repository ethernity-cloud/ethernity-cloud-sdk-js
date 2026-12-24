// Runs before `react-scripts start` (the project's `npm start`): fills the
// constants at the top of src/ec_helloworld_example.js from the project's
// .env, the way ecld-run reads the same values. BLOCKCHAIN_NETWORK names a
// row of the SDK's network table; a name of no row and a row that holds no
// PoX end the start with the sentence ecld-run gives. PROJECT_NAME and
// TRUSTED_ZONE_IMAGE take their -unsafe form on an -unsafe network; the
// network's token address, chain id and -unsafe (network, type) come from
// the runner's own enums through the SDK's network table; IPFS_ENDPOINT is
// the IPFS API of the dApp's own the task's files go to, or '' (no setting,
// or the public API, which takes no writes without a token), on which the
// dApp starts no task; EXECUTION is the order's execution object from the
// EXEC_* keys (the SDK's execution.js: the defaults where .env has none, an
// invalid key refused with its message).
import fs from 'fs';
import { createRequire } from 'module';
import dotenv from 'dotenv';
import * as enums from '@ethernity-cloud/runner/enums.js';

dotenv.config();
const require = createRequire(import.meta.url);
const casConfig = require('@ethernity-cloud/sdk-js/cas/config.js');
const networks = require('@ethernity-cloud/sdk-js/networks.js');
const poxCheck = require('@ethernity-cloud/sdk-js/poxCheck.js');
const { networkFor } = require('@ethernity-cloud/sdk-js/network.js');
const { dappEndpoint } = require('@ethernity-cloud/sdk-js/localKubo.js');
const execution = require('@ethernity-cloud/sdk-js/execution.js');

const { PROJECT_NAME, TRUSTED_ZONE_IMAGE, BLOCKCHAIN_NETWORK, IPFS_ENDPOINT } = process.env;
if (!PROJECT_NAME || !BLOCKCHAIN_NETWORK) {
  console.error('preStart: PROJECT_NAME and BLOCKCHAIN_NETWORK are not set in .env; run `npx ecld-init` first.');
  process.exit(1);
}
const row = networks.rowOf(BLOCKCHAIN_NETWORK);
if (row === null) {
  console.error(`preStart: ${networks.unknownNetwork(BLOCKCHAIN_NETWORK)}`);
  process.exit(1);
}
if (!row.pox) {
  console.error(`preStart: ${poxCheck.noContract(row)}`);
  process.exit(1);
}
const { network } = networkFor(enums, row.name);

let EXECUTION;
try {
  EXECUTION = execution.validate(execution.fromEnv(process.env));
} catch (e) {
  console.error(`preStart: ${e.message} (the EXEC_* keys of .env; run \`npx ecld-init\` to rewrite them).`);
  process.exit(1);
}

const constants = {
  PROJECT_NAME: casConfig.nameOnNetwork(PROJECT_NAME, row.name),
  TRUSTED_ZONE_IMAGE: casConfig.nameOnNetwork(TRUSTED_ZONE_IMAGE, row.name) || '',
  NETWORK_ADDRESS: network.address,
  CHAIN_ID: network.chainId,
  UNSAFE_NETWORK: network.unsafe,
  IPFS_ENDPOINT: dappEndpoint(IPFS_ENDPOINT),
  EXECUTION,
};

const filePath = 'src/ec_helloworld_example.js';
let content = fs.readFileSync(filePath, 'utf8');
for (const [name, value] of Object.entries(constants)) {
  const line = new RegExp(`^const ${name} = .*;$`, 'm');
  if (!line.test(content)) {
    console.error(`preStart: ${filePath} has no 'const ${name} = ...;' line to fill.`);
    process.exit(1);
  }
  content = content.replace(line, `const ${name} = ${JSON.stringify(value)};`);
}
fs.writeFileSync(filePath, content, 'utf8');
