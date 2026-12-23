// Preloaded with `node -r` into publish.js after fake_publish_children.js:
// spawn gives a run that stays up, prints the signal it is killed with and
// then exits 130; once the run is started the publish is sent the signal
// ECLD_SIGNAL names.
'use strict';

const childProcess = require('child_process');
const { EventEmitter } = require('events');

childProcess.spawn = () => {
  const run = new EventEmitter();
  run.kill = (signal) => {
    process.stdout.write(`run killed ${signal}\n`);
    setImmediate(() => run.emit('exit', 130));
  };
  setTimeout(() => process.emit(process.env.ECLD_SIGNAL), 50);
  return run;
};
