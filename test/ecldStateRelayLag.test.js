// The nodenithy securelock's state registry while the records of a run's
// saves have not landed yet: a read in the same run gets the run's own state,
// a second save is made on the first (its version and its pointer), a later
// run reads the registry's state once they landed and the state they landed
// before that, and a state object above one block saves under its UnixFS
// root and reads back. The chain and the store are esr_local's in-memory
// stand-ins; a record lands only when land() runs, as the trustedzone puts
// its object and the PoX sends it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const SRC = path.join(__dirname, '../nodenithy/build/securelock/src');
const CALLER = '0x' + '11'.repeat(20);

function setup() {
  for (const name of ['ecld_state.js', 'esr_local.js']) delete require.cache[path.join(SRC, name)];
  const ecldState = require(path.join(SRC, 'ecld_state.js'));
  const esrLocal = require(path.join(SRC, 'esr_local.js'));
  const { swift, contract } = esrLocal.install(ecldState, { caller: CALLER, filePrefix: null });
  const pending = [];
  const newRun = () => {
    esrLocal.install(ecldState, { caller: CALLER, filePrefix: null, swift, contract });
    ecldState.setLocalCommitApply(async (record, blob) => { pending.push([record, blob]); });
    return new ecldState.StateRegistry();
  };
  const land = async () => {
    while (pending.length) {
      const [record, blob] = pending.shift();
      // eslint-disable-next-line no-await-in-loop
      await swift.putFileContent(esrLocal.LOCAL_BUCKET, `state.${record.cid}.enc`, '', blob);
      assert.equal(contract.land(esrLocal.LOCAL_ORDER_ID, record), true);
    }
  };
  return { ecldState, esrLocal, swift, contract, pending, land, newRun };
}

const increment = (state) => ({ ...(state || {}), n: ((state || {}).n || 0) + 1 });

test('a read after a save in the same run gets the run\'s own state', async () => {
  const { pending, newRun } = setup();
  const registry = newRun();
  await registry.commit('counter', increment);
  assert.equal(pending.length, 1);
  assert.deepEqual(await registry.get('counter'), { n: 1 });
  assert.equal(await registry.getNonce('counter'), 1);
});

test('a second save in the same run is made on the first: its version and its pointer', async () => {
  const { pending, land, newRun } = setup();
  const registry = newRun();
  await registry.commit('counter', increment);
  await registry.commit('counter', increment);
  const [[first], [second]] = pending;
  assert.deepEqual([first.expectedVersion, first.previous], [0, '']);
  assert.deepEqual([second.expectedVersion, second.previous], [1, first.cid]);
  await land();
  assert.deepEqual(await newRun().get('counter'), { n: 2 });
});

test('a later run reads the state that landed: before the run\'s saves land the one before them', async () => {
  const { land, newRun } = setup();
  await newRun().commit('counter', increment);
  await land();
  await newRun().commit('counter', increment);
  assert.deepEqual(await newRun().get('counter'), { n: 1 });
  await land();
  assert.deepEqual(await newRun().get('counter'), { n: 2 });
});

test('a run whose read saw its own save landed keeps its own newest state', async () => {
  const { land, newRun } = setup();
  const registry = newRun();
  await registry.commit('counter', increment);
  await registry.commit('counter', increment);
  await land();
  assert.deepEqual(await registry.get('counter'), { n: 2 });
  await registry.commit('counter', increment);
  assert.deepEqual(await registry.get('counter'), { n: 3 });
});

test('a state object above one block saves under its UnixFS root and reads back', async () => {
  // A state object is stored as IPFS blocks of 256 KiB; above one block its
  // CID is the root of the UnixFS tree over them, computed in the enclave as
  // the node's Kubo computes it.
  const { ecldState, esrLocal, swift, pending, land, newRun } = setup();
  const payload = { payload: 'x'.repeat(300000) };
  await newRun().commit('big', () => payload);
  const [[record, blob]] = pending;
  assert.ok(blob.length > 262144);
  assert.match(record.cid, /^bafybei/);
  assert.equal(ecldState.unixfsCid(blob), record.cid);
  await land();
  assert.ok(swift._store.has(`${esrLocal.LOCAL_BUCKET}/state.${record.cid}.enc`));
  assert.deepEqual(await newRun().get('big'), payload);
});

test('a read neither reads nor writes state.<key>.enc or state.<key>.cid', async () => {
  const { esrLocal, swift, land, newRun } = setup();
  await newRun().commit('counter', increment);
  await land();
  await newRun().get('counter');
  const names = [...swift._store.keys()].map((k) => k.slice(esrLocal.LOCAL_BUCKET.length + 1));
  assert.deepEqual(names.filter((n) => n.startsWith('state.counter.')), []);
});
