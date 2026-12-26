// The ethernity-cloud-runner-js checkout the tests read the runner's names
// from, and its files at RUNNER_COMMIT with `git show`: the checkout
// ETHERNITY_CLOUD_RUNNER_JS names, else the first ethernity-cloud-runner-js
// beside this repository or beside a directory above it. Where none holds
// the commit the tests that read it skip. enums.js, which imports nothing,
// is imported from its bytes.
'use strict';

const fs = require('fs');
const path = require('path');
const { REPOSITORY, shownAt } = require('./litvmCheckout');

const RUNNER_ENV = 'ETHERNITY_CLOUD_RUNNER_JS';
// The runner's commit whose names ecld-run, the template and network.js are
// held to.
const RUNNER_COMMIT = '721647f';

function runnerCheckout() {
  const candidates = [];
  if (process.env[RUNNER_ENV]) candidates.push(path.resolve(process.env[RUNNER_ENV]));
  for (let dir = REPOSITORY; ; dir = path.dirname(dir)) {
    candidates.push(path.join(path.dirname(dir), 'ethernity-cloud-runner-js'));
    if (path.dirname(dir) === dir) break;
  }
  return candidates.find((c) => fs.existsSync(path.join(c, '.git'))) || null;
}

// The bytes of `file` at RUNNER_COMMIT, or null where no checkout holds it.
function runnerFile(file) {
  const checkout = runnerCheckout();
  return checkout === null ? null : shownAt(checkout, file, RUNNER_COMMIT);
}

// The skip reason of a test that reads the runner at RUNNER_COMMIT.
function runnerNotHeld() {
  return `no ethernity-cloud-runner-js checkout holding ${RUNNER_COMMIT} (set ${RUNNER_ENV})`;
}

// The runner's enums.js at RUNNER_COMMIT as a module, or null.
async function runnerEnums() {
  const bytes = runnerFile('enums.js');
  return bytes === null ? null : import(`data:text/javascript;base64,${bytes.toString('base64')}`);
}

// The strings of the array literal `export const <name> = [...]` of the
// module text `source`.
function exportedList(source, name) {
  const m = new RegExp(`export const ${name} = \\[([^\\]]*)\\];`).exec(source);
  if (!m) throw new Error(`no list ${name}`);
  return [...m[1].matchAll(/'([^']*)'/g)].map((s) => s[1]);
}

module.exports = { RUNNER_COMMIT, RUNNER_ENV, runnerCheckout, runnerFile, runnerNotHeld, runnerEnums, exportedList };
