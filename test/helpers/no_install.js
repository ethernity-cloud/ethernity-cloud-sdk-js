// Preloaded with `node -r` into ecld-init: an `npm install` it runs is not
// run, and is written as a line to the file ECLD_INSTALLS names; every other
// command runs as it would.
'use strict';

const childProcess = require('child_process');
const fs = require('fs');

const run = childProcess.execSync;
childProcess.execSync = (command, options) => {
  if (/^npm install /.test(String(command))) {
    fs.appendFileSync(process.env.ECLD_INSTALLS, `${command}\n`);
    return Buffer.from('');
  }
  return run(command, options);
};
