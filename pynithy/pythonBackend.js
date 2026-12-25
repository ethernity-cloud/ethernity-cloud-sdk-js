'use strict';

/* What the commands of this SDK hold of a Pynithy dApp's backend,
 * src/serverless/backend.py: they read no Python. ecld-build checks that the
 * file stands and bakes src/serverless by the rule of serverlessFiles.js,
 * a directory of NOT_ENTRIES left out; the image's build imports the
 * backend (pynithy/build/securelock/Dockerfile.tpl), and a backend that does
 * not load ends the build there. */

// The line ecld-build prints of a project with saved state on.
const PYTHON_NOT_READ = 'This command does not read Python: it lists no function of src/serverless/backend.py and checks no payload. '
  + 'With saved state on, the securelock takes one call of a function of that file, or of the SDK\'s result and read calls, with literal values.';

// The names of the directories of src/serverless that are no entry, neither
// listed, baked nor copied: the bytecode Python writes beside the modules it
// imports.
const NOT_ENTRIES = Object.freeze(['__pycache__']);

module.exports = { PYTHON_NOT_READ, NOT_ENTRIES };
