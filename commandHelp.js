'use strict';

// The use of ecld-init, ecld-build, ecld-publish, ecld-test and ecld-info,
// printed for --help or -h before anything is read from a chain, staged or
// written to the project. ecld-run prints its own (run.js HELP).
const USAGE = {
  'ecld-init': [
    'Usage: ecld-init',
    'Sets the project up in the current directory: its name, its template (Nodenithy, Pynithy), its network (a row of',
    'this release\'s PoX 2.0 networks), its IPFS API, the Hello World template, saved state and the order\'s execution.',
    'Run again, it keeps each file that stands and VERSION.',
  ],
  'ecld-build': [
    'Usage: ecld-build',
    'Checks the network against its PoX, counts VERSION on and builds the securelock with the network\'s trustedzone',
    'into registry/, recording the build in .env.',
  ],
  'ecld-publish': [
    'Usage: ecld-publish',
    'Checks the network, the wallet\'s balance and the name\'s owner, then registers the build\'s image, its session,',
    'its key set and its certificate on the network. A publish that stopped goes on where it stood when run again.',
    'ECLD_PRIVATE_KEY (and ECLD_KEY_PASSWORD) give the key without a terminal; DEVELOPER_FEE the publisher\'s fee;',
    'ECLD_ASSUME_YES (1, true or yes) answers the question of the extraction service; ECLD_REMOTE_CERT_EXTRACTION=always',
    'uses it without a terminal, ECLD_REMOTE_CERT_EXTRACTION=never not at all.',
  ],
  'ecld-test': [
    'Usage: ecld-test <code> | ecld-test --file <payload.js> [--input <file> | --input-text <text>] [--caller <address>]',
    '       ecld-test serve [--port 8745] [--host 127.0.0.1]',
    'Runs a payload against src/serverless/backend.js with the securelock\'s own executor, without SGX and without a chain;',
    'saved state is emulated in .ecld-esr-local.*.json. With saved state on a payload is one call of a function of the backend,',
    'or of the SDK\'s result and read calls, with literal values; without it a script. serve starts the local API of the',
    'runner\'s LOCAL mode, which answers this machine\'s loopback alone and runs one task at a time.',
    'A Pynithy project (backend.py and no backend.js) ends it with status 2: run ecld-test of ethernity-cloud-sdk-py there.',
  ],
  'ecld-info': [
    'Usage: ecld-info [network | trustedzone | securelock | execution | esr address|count|state|version|nonce|list]',
    '       [--network <name>] [--ipfs <hash>] [--name <name>] [--enclave <wallet>] [--key <key>] [--json]',
    'Reads the network, the registrations of the trustedzone and the securelock, the saved state and the order\'s execution',
    'object; sends nothing and needs no key.',
  ],
};

// Prints the use of `command` and ends the process with status 0 where
// `argv` asks for it.
function exitOnHelp(command, argv) {
  if (!argv.includes('--help') && !argv.includes('-h')) return;
  console.log(USAGE[command].join('\n'));
  process.exit(0);
}

module.exports = { USAGE, exitOnHelp };
