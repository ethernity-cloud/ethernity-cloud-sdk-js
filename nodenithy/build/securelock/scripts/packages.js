// The packages of the enclave's root, from the record npm ci writes of what
// it installed in a directory's node_modules (node_modules/.package-lock.json):
// for each directory named on the command line, in that order, one line a
// package, in the record's order: the package's path in the enclave and its
// version, a space between them. A directory whose node_modules holds no
// record gives no line.
'use strict';

const fs = require('fs');
const path = require('path');

for (const dir of process.argv.slice(2)) {
  let record;
  try {
    record = fs.readFileSync(path.join(dir, 'node_modules', '.package-lock.json'), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') continue;
    throw e;
  }
  for (const [at, entry] of Object.entries(JSON.parse(record).packages || {})) {
    if (at.startsWith('node_modules/')) console.log(`${path.posix.join(dir, at)} ${entry.version}`);
  }
}
