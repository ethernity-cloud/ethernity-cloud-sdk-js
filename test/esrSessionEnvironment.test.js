// A CAS-provisioned securelock takes its environment from its session, not
// from the image's ENV, so the state registry the build bakes, the row's,
// must also reach the session's `environment`. Both securelock session
// templates are rendered here the way run.js renders them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { esrSessionEnvironment } = require('../cas/config.js');
const networks = require('../networks.js');

const ROW = networks.rowOf('Bloxberg_Testnet');
const ESR = ROW.stateRegistry;
const TEMPLATES = ['../nodenithy/run/etny-securelock-test.yaml.tpl', '../pynithy/run/etny-securelock-test.yaml.tpl'];

const render = (template, env, row = ROW) => fs.readFileSync(path.join(__dirname, template), 'utf8')
  .replace(/__ESR_ENVIRONMENT__/g, esrSessionEnvironment(env, row));

// The lines of the `application` service's `environment` block.
const environmentOf = (yaml) => {
  const lines = yaml.split('\n');
  const start = lines.findIndex((l) => /^\s+environment:\s*$/.test(l));
  assert.ok(start >= 0, 'no environment block');
  const indent = lines[start].search(/\S/);
  const out = [];
  for (const l of lines.slice(start + 1)) {
    if (l.trim() === '') continue;
    if (l.search(/\S/) <= indent) break;
    out.push(l.trim());
  }
  return out;
};

test('saved state on sets ESR_CONTRACT_ADDRESS to the row\'s state registry, whatever .env names', () => {
  for (const env of [{ ESR_ENABLED: 'true' }, { ESR_ENABLED: 'YES', ESR_CONTRACT_ADDRESS: '0x' + 'ab'.repeat(20) }]) {
    assert.equal(esrSessionEnvironment(env, ROW), `ESR_CONTRACT_ADDRESS: "${ESR}"`);
  }
});

test('saved state off, or a row that holds no state registry, sets nothing', () => {
  assert.equal(esrSessionEnvironment({}, ROW), '# ESR not enabled');
  assert.equal(esrSessionEnvironment({ ESR_ENABLED: 'false', ESR_CONTRACT_ADDRESS: ESR }, ROW), '# ESR not enabled');
  assert.equal(esrSessionEnvironment({ ESR_ENABLED: 'true' }, networks.rowOf('IoTeX_Testnet')), '# ESR not enabled');
  assert.equal(esrSessionEnvironment({ ESR_ENABLED: 'true' }, null), '# ESR not enabled');
});

for (const template of TEMPLATES) {
  test(`${template}: the rendered session puts the address in the service environment`, () => {
    const yaml = render(template, { ESR_ENABLED: 'true' });
    assert.ok(!/__ESR_ENVIRONMENT__/.test(yaml));
    assert.ok(environmentOf(yaml).includes(`ESR_CONTRACT_ADDRESS: "${ESR}"`));
  });

  test(`${template}: without ESR the session has no address and no placeholder`, () => {
    const yaml = render(template, {});
    assert.ok(!/__ESR_ENVIRONMENT__/.test(yaml));
    assert.ok(!/ESR_CONTRACT_ADDRESS/.test(yaml));
  });
}
