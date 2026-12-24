'use strict';

/* ecld-run's report of a finished run.
 *
 * A run that delivered a result prints it; a task the enclave reported with a
 * non-zero task code (an exception in the dApp, a checksum mismatch, ...)
 * prints that code and its result, which is the enclave's error report. The
 * runner signals such a task with its ERROR event, carrying getLastError().
 */

/* The JSON text of `value`, a bigint in it written as its decimal string
 * (the runner answers figures in wei as bigints); `space` as JSON.stringify
 * takes it. */
function jsonText(value, space) {
  return JSON.stringify(value, (key, v) => (typeof v === 'bigint' ? v.toString() : v), space);
}

/**
 * Print the outcome of a run and return the exit code.
 * outcome: 'SUCCESS', or { error } from the ERROR event or a rejected run().
 * With `json` the report's JSON alone goes to `out`, every other line to
 * `err`.
 */
async function reportRun(runner, outcome, { json = false, out = console.log, err = console.error } = {}) {
  // { code, name } of the enclave's task code, or null when no result came.
  const taskCode = runner.getResultTaskCode();
  const error = outcome && outcome.error;
  if (!taskCode && error) {
    err('\nstatus     : ERROR');
    err(`error      : ${error}`);
    return 1;
  }
  const result = await runner.getResult();
  const typed = (runner.getStructuredResult && runner.getStructuredResult()) || null;
  if (json) {
    out(jsonText({
      task_code: taskCode ? taskCode.code : undefined,
      task_code_name: taskCode ? taskCode.name : undefined,
      value: result,
      structured: typed,
    }, 2));
  } else {
    if (taskCode && taskCode.code !== 0) out(`task code  : ${taskCode.code} (${taskCode.name})`);
    out('result     :');
    out(result);
  }
  if (taskCode && taskCode.code !== 0) {
    err(`error      : ${runner.getLastError() || error || taskCode.name}`);
    return 1;
  }
  return error ? 1 : 0;
}

module.exports = { reportRun, jsonText };
