// The figures of pox-smart-contract-litvm spec/session-rows.json
// times.figures at SOURCE_COMMIT ("each holder holds its figures to this
// member by a test of its own"): the seconds or the count of a figure by its
// name.
'use strict';

const { specJson } = require('./litvmCheckout');

// The seconds, else the count, of the figure `name`; null where no copy and
// no checkout holds the file. A name the member does not hold throws.
function timesFigure(name) {
  const rows = specJson('session-rows.json');
  if (rows === null) return null;
  const figure = rows.times.figures.find((f) => f.name === name);
  if (figure === undefined) throw new Error(`session-rows.json times.figures holds no ${name}`);
  return figure.seconds !== undefined ? figure.seconds : figure.count;
}

module.exports = { timesFigure };
