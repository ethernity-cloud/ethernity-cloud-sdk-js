// A read of a state another run saved (spec/agent-objects.json states): the
// securelock asks for its object by state.want.<cid>, its body the CID, and
// looks for state.<cid>.enc every stateLookSeconds, each look made again
// until the store answers; bytes that do not give the CID are not taken and
// the look goes on; the read throws at the first look answered absent
// stateWantSeconds or more after the want was taken (pox-smart-contract-litvm
// spec session-rows.json times.figures at SOURCE_COMMIT). The chain and the
// store are esr_local's in-memory stand-ins; the clock and the timers are
// node:test's.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { emulation } = require('./helpers/securelock_app');
const { notHeld } = require('./helpers/litvmCheckout');
const { timesFigure } = require('./helpers/sessionTimes');

const SRC = path.join(__dirname, '../nodenithy/build/securelock/src');
const CALLER = '0x' + '11'.repeat(20);

// A run that saved the counter once, its record landed without its object in
// the store: the read of a run of its own, started, with the store and the
// saved object.
async function started() {
  delete require.cache[path.join(SRC, 'ecld_state.js')];
  const ecldState = require(path.join(SRC, 'ecld_state.js'));
  const esrLocal = emulation();
  let saved = null;
  let contract = null;
  // The run's save envelope: its record landed, its object kept.
  const leave = async (text) => {
    const { esr } = JSON.parse(text);
    const [record] = esr.commits;
    saved = { record, blob: Buffer.from(esr.objects[record.cid], 'base64') };
    contract.land(esrLocal.LOCAL_ORDER_ID, record);
  };
  const installed = esrLocal.install(ecldState, { caller: CALLER, filePrefix: null, run: { putOutput: leave } });
  const { swift } = installed;
  ({ contract } = installed);
  await new ecldState.StateRegistry().commit('counter', () => ({ n: 1 }));
  esrLocal.install(ecldState, { caller: CALLER, filePrefix: null, swift, contract });
  const read = new ecldState.StateRegistry().get('counter');
  let outcome = 'pending';
  read.then(() => { outcome = 'read'; }, () => { outcome = 'thrown'; });
  const objectName = `state.${saved.record.cid}.enc`;
  const put = (bytes) => swift.putFileContent(esrLocal.LOCAL_BUCKET, objectName, '', bytes);
  return { ecldState, esrLocal, swift, saved, read, put, objectName, outcome: () => outcome };
}

const settle = async () => { for (let i = 0; i < 64; i += 1) await Promise.resolve(); };

async function seconds(t, n) {
  for (let i = 0; i < n; i += 1) {
    await settle();
    t.mock.timers.tick(1000);
  }
  await settle();
}

test('the want names the CID; a state object put after it is taken at the next look', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const env = await started();
  await seconds(t, 3);
  assert.equal(env.outcome(), 'pending');
  assert.equal(await env.swift.getFileContent(env.esrLocal.LOCAL_BUCKET, `state.want.${env.saved.record.cid}`), env.saved.record.cid);
  await env.put(env.saved.blob);
  await seconds(t, 1);
  assert.deepEqual(await env.read, { n: 1 });
});

test('a state object that does not come: the read throws at the first look answered absent STATE_WANT_SECONDS, session-rows.json\'s stateWantSeconds, after the want, the looks stateLookSeconds apart', { skip: timesFigure('stateWantSeconds') === null ? notHeld() : false }, async (t) => {
  const want = timesFigure('stateWantSeconds');
  const look = timesFigure('stateLookSeconds');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const env = await started();
  assert.equal(env.ecldState.STATE_WANT_SECONDS, want);
  const looks = [];
  const read = env.swift.getFileContentBytes.bind(env.swift);
  env.swift.getFileContentBytes = async (bucket, name) => {
    if (name === env.objectName) looks.push(Date.now());
    return read(bucket, name);
  };
  await seconds(t, want - 1);
  assert.equal(env.outcome(), 'pending');
  await seconds(t, 1);
  await assert.rejects(env.read, new RegExp(`did not come within ${want} s of its want`));
  assert.ok(looks.length >= 2, 'the object is looked for again');
  assert.deepEqual(looks.slice(1).map((at, i) => at - looks[i]), Array(looks.length - 1).fill(look * 1000));
});

test('bytes that do not give the CID are not taken and the look goes on past STATE_WANT_SECONDS; absent then, the read throws', { skip: timesFigure('stateWantSeconds') === null ? notHeld() : false }, async (t) => {
  const want = timesFigure('stateWantSeconds');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const env = await started();
  await env.put(Buffer.from('not the object'));
  await seconds(t, want + 10);
  assert.equal(env.outcome(), 'pending');
  env.swift._store.delete(`${env.esrLocal.LOCAL_BUCKET}/${env.objectName}`);
  await seconds(t, 1);
  await assert.rejects(env.read, new RegExp(`did not come within ${want} s`));
});

test('a look the store does not answer is no absence: made again until it answers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const env = await started();
  const read = env.swift.getFileContentBytes.bind(env.swift);
  env.swift.getFileContentBytes = async () => { throw Object.assign(new Error('503 Slow Down'), { code: 'SlowDown' }); };
  await seconds(t, 130);
  assert.equal(env.outcome(), 'pending');
  env.swift.getFileContentBytes = read;
  await env.put(env.saved.blob);
  await seconds(t, 1);
  assert.deepEqual(await env.read, { n: 1 });
});
