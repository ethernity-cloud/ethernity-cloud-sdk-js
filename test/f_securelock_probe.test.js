// The nodenithy securelock's heartbeat and ready object against
// pox-smart-contract-litvm spec/heartbeat.json at SOURCE_COMMIT
// (test/helpers/litvmCheckout.js; the file skips where no checkout holds the
// commit): the beats reproduced from key, seq, record and AAD, the 60-byte
// body, the nonce equal to the seq, the ready plaintext; a MemSwift-backed
// probe under node:test's mock timers: the first beat at start, then one per
// second, a tick skipped while a put is in flight, the beat of a run's start
// put and waited for (after a put in flight, at most BUSY_BEAT_WAIT_MS), the
// busy edges, the idle tail on stop (ten beats over ten seconds); a
// session's first run and each step started once their beat of busy 1 is in
// the store; and the template's wiring: the binding and the probe before the
// payload wait, the mark of the program's start before the beat of a plain
// task and of a session's first run, the waits without an end of their own,
// the put awaited, the tail on every exit path.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { SRC, freshModules, p384KeyPair, StubApp, settle } = require('./helpers/securelock_app');
const { notHeld, specJson } = require('./helpers/litvmCheckout');
const { timesFigure } = require('./helpers/sessionTimes');

const FIXTURE = specJson('heartbeat.json');
if (FIXTURE === null) {
  test('the securelock probe against spec/heartbeat.json', { skip: notHeld() }, () => {});
  return;
}
const KEY = Buffer.from(FIXTURE.key.hex, 'hex');
const AAD = FIXTURE.aad.value;
const BUCKET = 'ecld-local';

// The trustedzone's reading of a beat: the nonce from the body, the AAD, the
// plaintext's fixed widths.
function decodeBeat(bodyBase64, key, aad) {
  const body = Buffer.from(bodyBase64, 'base64');
  assert.equal(body.length, 60);
  const nonce = body.subarray(0, 12);
  const ciphertext = body.subarray(12, 44);
  const tag = body.subarray(44);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(tag);
  const text = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const m = /^ecld-hb\|v1\|([0-9]{10})\|([01])\|([0-9]{6})\|([BTSE])$/.exec(text);
  assert.ok(m, `not a heartbeat record: ${text}`);
  const seq = Number(m[1]);
  assert.equal(nonce.readUInt32BE(0), 0);
  assert.equal(nonce.readBigUInt64BE(4), BigInt(seq));
  return { seq, busy: Number(m[2]), runs: Number(m[3]), phase: m[4], text };
}

test('the fixture beats are reproduced from key, seq, record and AAD', () => {
  const { probe } = freshModules();
  assert.equal(probe.aad(FIXTURE.order.challenge, FIXTURE.order.orderId), AAD);
  for (const name of ['idle', 'busy']) {
    const beat = FIXTURE.beats[name];
    const record = probe.beatRecord(beat.seq, beat.busy, beat.runs, beat.phase);
    assert.equal(record, beat.plaintext);
    assert.equal('0x' + Buffer.from(record, 'utf8').toString('hex'), beat.plaintextHex);
    assert.equal('0x' + probe.beatNonce(beat.seq).toString('hex'), beat.nonceHex);
    const body = probe.encryptBeat(KEY, beat.seq, record, AAD);
    assert.equal(body.length, beat.bodyBytes);
    assert.equal(body.length, probe.BODY_BYTES);
    assert.equal('0x' + body.subarray(12, 44).toString('hex'), beat.ciphertextHex);
    assert.equal('0x' + body.subarray(44).toString('hex'), beat.tagHex);
    const base64 = body.toString('base64');
    assert.equal(base64.length, 80);
    assert.equal(base64, beat.bodyBase64);
    assert.deepEqual(decodeBeat(base64, KEY, AAD), { seq: beat.seq, busy: beat.busy, runs: beat.runs, phase: beat.phase, text: beat.plaintext });
  }
});

test('the ready plaintext is the fixture\'s bytes and names the fixture objects', () => {
  const { probe } = freshModules();
  assert.equal(probe.readyPlaintext(FIXTURE.ready.fields.order_id, FIXTURE.ready.fields.key, FIXTURE.ready.fields.seq0), FIXTURE.ready.plaintext);
  assert.equal(probe.SEQ0, FIXTURE.ready.fields.seq0);
  assert.equal(probe.HEARTBEAT_OBJECT, FIXTURE.objects.nodenithy.heartbeat);
  assert.equal(probe.READY_OBJECT, FIXTURE.objects.nodenithy.ready);
  const p = new probe.SecurelockProbe({ swiftStreamService: null, bucket: BUCKET, challenge: FIXTURE.order.challenge, orderId: FIXTURE.order.orderId, key: KEY });
  assert.equal(p.readyPlaintext(), FIXTURE.ready.plaintext);
  assert.equal(p.aad, AAD);
});

test('a record outside the widths or the phases is refused', () => {
  const { probe } = freshModules();
  assert.throws(() => probe.beatRecord(10 ** 10, 0, 0, 'B'), /seq/);
  assert.throws(() => probe.beatRecord(1, 2, 0, 'B'), /busy/);
  assert.throws(() => probe.beatRecord(1, 0, 10 ** 6, 'B'), /runs/);
  assert.throws(() => probe.beatRecord(1, 0, 0, 'X'), /phase/);
  assert.throws(() => probe.encryptBeat(Buffer.alloc(16), 1, probe.beatRecord(1, 0, 0, 'B'), AAD), /32 bytes/);
});

function probeSetup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const { probe, esrLocal } = freshModules();
  const swift = new esrLocal.MemSwift(null);
  const puts = [];
  const put = swift.putFileContent.bind(swift);
  swift.putFileContent = async (bucket, name, prefix, data) => {
    puts.push({ name, data });
    return put(bucket, name, prefix, data);
  };
  const p = new probe.SecurelockProbe({ swiftStreamService: swift, bucket: BUCKET, challenge: FIXTURE.order.challenge, orderId: FIXTURE.order.orderId, key: KEY });
  const beats = () => puts.filter((x) => x.name === probe.HEARTBEAT_OBJECT).map((x) => decodeBeat(x.data, KEY, AAD));
  return { probe, swift, p, puts, beats };
}

test('requiring the module and building a probe starts no timer and writes nothing', (t) => {
  const { p, puts } = probeSetup(t);
  assert.equal(p._timer, null);
  t.mock.timers.tick(5000);
  assert.deepEqual(puts, []);
});

test('no beat is written before start; the first beat at start and one per second', async (t) => {
  const { probe, p, puts, beats } = probeSetup(t);
  assert.deepEqual(puts, []);
  p.start();
  await settle();
  assert.deepEqual(beats().map((b) => b.seq), [1], 'the first beat is written at start');
  for (let i = 0; i < 2; i += 1) {
    t.mock.timers.tick(1000);
    await settle();
  }
  const seen = beats();
  assert.deepEqual(seen.map((b) => [b.seq, b.busy, b.runs, b.phase]), [[1, 0, 0, 'B'], [2, 0, 0, 'B'], [3, 0, 0, 'B']]);
  // The object is overwritten in place: one object, its size never changing.
  assert.equal(puts.filter((x) => x.name === probe.HEARTBEAT_OBJECT).every((x) => x.data.length === 80), true);
});

test('a tick while the previous put is in flight is skipped, never queued', async (t) => {
  const { swift, p, beats } = probeSetup(t);
  const put = swift.putFileContent;
  let release = null;
  swift.putFileContent = (bucket, name, prefix, data) => new Promise((resolve) => {
    release = () => resolve(put(bucket, name, prefix, data));
  });
  p.start();
  await settle();
  assert.equal(typeof release, 'function');
  const first = release;
  release = null;
  t.mock.timers.tick(1000);
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(release, null, 'no second put while the first is in flight');
  first();
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(typeof release, 'function');
  release();
  await settle();
  // The skipped ticks consumed no seq: the beats are 1 and 2.
  assert.deepEqual(beats().map((b) => b.seq), [1, 2]);
});

test('a run\'s start puts its beat at once and waits for it: busy 1, runs + 1 and the run\'s phase under the next seq; busy 0 at its end', async (t) => {
  const { p, beats } = probeSetup(t);
  p.start();
  await settle();
  await p.busyStart('T');
  assert.deepEqual(beats().map((b) => [b.seq, b.busy, b.runs, b.phase]).at(-1), [2, 1, 1, 'T'], 'the beat is in the store when busyStart ends');
  t.mock.timers.tick(1000);
  await settle();
  p.busyEnd();
  t.mock.timers.tick(1000);
  await settle();
  await p.busyStart('S');
  t.mock.timers.tick(1000);
  await settle();
  p.busyEnd();
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(beats().map((b) => [b.seq, b.busy, b.runs, b.phase]),
    [[1, 0, 0, 'B'], [2, 1, 1, 'T'], [3, 1, 1, 'T'], [4, 0, 1, 'T'], [5, 1, 2, 'S'], [6, 1, 2, 'S'], [7, 0, 2, 'S']]);
});

test('heartbeat.json: busy turns 1 at a payload run\'s start (record.rules), and the beat a run\'s start puts is beats.busy byte for byte', async (t) => {
  assert.ok(FIXTURE.record.rules.some((rule) => rule.startsWith('busy turns 1 at the start of a payload run')));
  const { probe, p, puts } = probeSetup(t);
  const busy = FIXTURE.beats.busy;
  p.seq = busy.seq;
  p.runs = busy.runs - 1;
  await p.busyStart(busy.phase);
  const put = puts.filter((x) => x.name === probe.HEARTBEAT_OBJECT);
  assert.equal(put.length, 1);
  assert.equal(put[0].data, busy.bodyBase64);
  assert.deepEqual(decodeBeat(put[0].data, KEY, AAD), { seq: busy.seq, busy: busy.busy, runs: busy.runs, phase: busy.phase, text: busy.plaintext });
});

test('a put in flight when a run starts: the run\'s beat is put once it ended, and is the store\'s last object', async (t) => {
  const { probe, swift, p, beats } = probeSetup(t);
  const put = swift.putFileContent;
  let release = null;
  swift.putFileContent = (bucket, name, prefix, data) => new Promise((resolve) => {
    release = () => resolve(put(bucket, name, prefix, data));
  });
  p.start();
  await settle();
  const first = release;
  release = null;
  let started = false;
  const run = p.busyStart('T').then(() => { started = true; });
  await settle();
  assert.equal(release, null, 'no put beside the one in flight');
  assert.equal(started, false);
  first();
  await settle();
  assert.equal(typeof release, 'function', 'the run\'s beat is put once the one in flight ended');
  release();
  await run;
  assert.deepEqual(beats().map((b) => [b.seq, b.busy, b.runs, b.phase]), [[1, 0, 0, 'B'], [2, 1, 1, 'T']]);
  const stored = decodeBeat(swift._store.get(`${BUCKET}/${probe.HEARTBEAT_OBJECT}`).toString('utf8'), KEY, AAD);
  assert.deepEqual([stored.seq, stored.busy, stored.runs, stored.phase], [2, 1, 1, 'T']);
});

test('a store that takes no put: a run starts once BUSY_BEAT_WAIT_MS passed, the failure logged; a put that fails is logged and the run starts at once', async (t) => {
  const { probe, swift, p } = probeSetup(t);
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  swift.putFileContent = () => new Promise(() => {});
  let started = false;
  const run = p.busyStart('T').then(() => { started = true; });
  await settle();
  t.mock.timers.tick(probe.BUSY_BEAT_WAIT_MS - 1);
  await settle();
  assert.equal(started, false, 'the run waits for its beat up to the bound');
  t.mock.timers.tick(1);
  await run;
  assert.ok(logs.includes(`heartbeat: the beat of the run's start was not answered within ${probe.BUSY_BEAT_WAIT_MS / 1000} s; the program starts`));
  const failing = new probe.SecurelockProbe({
    swiftStreamService: { putFileContent: async () => { throw new Error('store down'); } },
    bucket: BUCKET, challenge: FIXTURE.order.challenge, orderId: FIXTURE.order.orderId, key: KEY,
  });
  await failing.busyStart('S');
  assert.ok(logs.includes('heartbeat: the beat of the run\'s start was not put: Error'));
  assert.ok(!logs.some((l) => l.includes('store down')), 'the error is logged by its class alone');
});

test('stop ends the beats with the idle tail: IDLE_TAIL_SECONDS, session-rows.json\'s idleTailSeconds, beats of busy 0 and phase E, each followed by a second', { skip: timesFigure('idleTailSeconds') === null ? notHeld() : false }, async (t) => {
  const { probe, p, beats } = probeSetup(t);
  assert.equal(probe.IDLE_TAIL_SECONDS, timesFigure('idleTailSeconds'));
  p.start();
  await settle();
  await p.busyStart('T');
  t.mock.timers.tick(1000);
  await settle();
  const before = beats().length;
  const stopped = p.stop();
  let done = false;
  stopped.then(() => { done = true; });
  await settle();
  assert.equal(beats().length, before + 1, 'the first tail beat is written at once');
  for (let i = 0; i < probe.IDLE_TAIL_SECONDS - 1; i += 1) {
    t.mock.timers.tick(1000);
    await settle();
  }
  assert.equal(beats().length, before + probe.IDLE_TAIL_SECONDS, 'the tail\'s last beat written IDLE_TAIL_SECONDS - 1 seconds after its first');
  assert.equal(done, false, 'the tail ends a second after its last beat');
  t.mock.timers.tick(1000);
  await stopped;
  const seen = beats();
  assert.equal(seen.length, before + probe.IDLE_TAIL_SECONDS);
  assert.deepEqual(seen.slice(0, before).map((b) => [b.busy, b.phase]), [[0, 'B'], [1, 'T'], [1, 'T']]);
  const tail = seen.slice(before);
  assert.deepEqual(tail.map((b) => [b.busy, b.runs, b.phase]), Array(probe.IDLE_TAIL_SECONDS).fill([0, 1, 'E']));
  assert.deepEqual(tail.map((b) => b.seq), Array.from({ length: probe.IDLE_TAIL_SECONDS }, (_, i) => before + 1 + i));
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(beats().length, seen.length, 'no beat after the tail');
  await p.stop();
  assert.equal(beats().length, seen.length, 'a second stop writes nothing');
});

test('a failed put is logged and the next beat follows with the next seq', async (t) => {
  const { swift, p, beats } = probeSetup(t);
  const put = swift.putFileContent;
  let fail = true;
  swift.putFileContent = async (...args) => {
    if (fail) { fail = false; throw new Error('store down'); }
    return put(...args);
  };
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  p.start();
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  assert.ok(logs.includes('heartbeat: put failed: Error'));
  assert.ok(!logs.some((l) => l.includes('store down')), 'the error is logged by its class alone');
  assert.deepEqual(beats().map((b) => b.seq), [2]);
});

test('a tail beat the store does not take is logged by its class and the tail goes on', async (t) => {
  const { swift, p, beats } = probeSetup(t);
  const put = swift.putFileContent;
  let fail = false;
  swift.putFileContent = async (...args) => {
    if (fail) { fail = false; throw new Error('store down'); }
    return put(...args);
  };
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  p.start();
  await settle();
  fail = true;
  const stopped = p.stop();
  for (let i = 0; i < 12; i += 1) {
    await settle();
    t.mock.timers.tick(1000);
  }
  await stopped;
  assert.ok(logs.includes('heartbeat: tail put failed: Error'));
  assert.ok(!logs.some((l) => l.includes('store down')), 'the error is logged by its class alone');
  assert.ok(beats().length > 1, 'the tail beats after the failed one were put');
});

test('the template answers the hand-over and starts the probe before the payload wait, marks the program\'s start before the busy flag, awaits its puts and ends with the tail', () => {
  const tmpl = fs.readFileSync(path.join(SRC, 'securelock.js.tmpl'), 'utf8');
  const rendered = tmpl
    .replace(/__ETNY_CHAIN_ID__/g, '80002')
    .replace(/__ETNY_WEB3_PROVIDER__/g, 'http://rpc')
    .replace(/__ETNY_[A-Z_]+__/g, 'x')
    .replace(/__ENCLAVE_NAME_SECURELOCK__/g, 'name');
  assert.doesNotThrow(() => new vm.Script(rendered, { filename: 'securelock.js' }));
  assert.match(tmpl, /require\("\.\/securelock_probe"\)/);
  const main = tmpl.slice(tmpl.indexOf('async function execute()'));
  const at = (re) => { const i = main.search(re); assert.ok(i >= 0, String(re)); return i; };
  assert.ok(at(/app\.holdKeys\(\)/) < at(/app\.printPublicCert\(\)/));
  assert.ok(at(/app\.printPublicCert\(\)/) < at(/await app\.readEnv\(\)/));
  assert.ok(at(/await app\.answerHandover\(\)/) < at(/await app\.waitForPayloadAndInput\(\)/));
  assert.ok(at(/await app\.waitForPayloadAndInput\(\)/) < at(/await app\.execute\(\)/));
  assert.ok(at(/await reportFailure\(currentApp, e\)/) < at(/await currentApp\.stopProbe\(\)/));
  assert.match(main, /if \(app\.transferred\) \{/);
  assert.match(main, /currentApp\.transferred\) process\.exit\(0\)/);
  const push = tmpl.slice(tmpl.indexOf('async pushForTrustedzone'), tmpl.indexOf('async forwardBytes'));
  assert.match(push, /await this\.putUntilTaken\(name, this\.channel\.back\(name, /);
  assert.doesNotMatch(push, /try \{/);
  const exec = tmpl.slice(tmpl.indexOf('async execute() {'), tmpl.indexOf('async function execute()'));
  assert.match(exec, /task_result === TRANSFERRED/);
  assert.match(exec, /await this\.probe\.busyStart\('T'\)/);
  assert.match(exec, /this\.probe\.busyEnd\(\)/);
  assert.doesNotMatch(exec, /loadOrderMetadata/, 'the metadata is loaded before the payload wait, not in execute()');
  // A plain task's program: the checksums, the state registry, the mark,
  // the busy flag, then the program.
  const run = (re) => { const i = exec.search(re); assert.ok(i >= 0, String(re)); return i; };
  assert.ok(run(/this\.validateClientPayload\(/) < run(/this\.configureStateRegistry\(\)/));
  assert.ok(run(/this\.configureStateRegistry\(\)/) < run(/await this\.markStart\(\)/));
  assert.ok(run(/await this\.markStart\(\)/) < run(/this\.probe\.busyStart\('T'\)/));
  assert.ok(run(/this\.probe\.busyStart\('T'\)/) < run(/await executeTask\(/));
  // A session's first run: the mark, then the beat, then the program; a
  // step: the beat, then the step, then the handler.
  const session = fs.readFileSync(path.join(SRC, 'etny_session_exec.js'), 'utf8');
  const initial = session.slice(session.indexOf('async initialRun('), session.indexOf('async handle('));
  const first = (re) => { const i = initial.search(re); assert.ok(i >= 0, String(re)); return i; };
  assert.ok(first(/await this\.app\.markStart\(\)/) < first(/await this\.busy\(\)/));
  assert.ok(first(/await this\.busy\(\)/) < first(/etny_exec\.executeTask\(/));
  const handle = session.slice(session.indexOf('async handle('), session.indexOf('async emit('));
  const inStep = (re) => { const i = handle.search(re); assert.ok(i >= 0, String(re)); return i; };
  assert.ok(inStep(/await this\.busy\(\)/) < inStep(/beginStep\(seq\)/));
  assert.ok(inStep(/beginStep\(seq\)/) < inStep(/handler\(data\)/));
  assert.match(session, /async busy\(\) \{\s+if \(this\.app\.probe\) await this\.app\.probe\.busyStart\('S'\);/);
  // The waits have no end of their own.
  assert.match(tmpl, /async waitForObjectInBucket\(objectName\) \{/);
  // The hand-over: the order, task.securelock, the trustedzone's key set,
  // the ready object, then the beats.
  const handover = tmpl.slice(tmpl.indexOf('async answerHandover()'), tmpl.indexOf('async stopProbe()'));
  const step = (re) => { const i = handover.search(re); assert.ok(i >= 0, String(re)); return i; };
  assert.ok(step(/await this\.loadOrderMetadata\(\)/) < step(/this\.suite2_public_key === null/));
  assert.ok(step(/this\.suite2_public_key === null/) < step(/waitForObjectInBucket\(s2\.TASK_OBJECT\)/));
  assert.ok(step(/s2\.openEnvelope\(taskBytes/) < step(/await trustedzoneKeySet\(/));
  assert.ok(step(/await trustedzoneKeySet\(/) < step(/s2\.sealEnvelope\(/));
  assert.ok(step(/await this\.putUntilTaken\(s2\.READY_OBJECT, ready\.envelope\)/) < step(/probe\.start\(\)/));
  assert.match(handover, /randomness: hybrid_kem\.freshRandomness\(\)/);
});

const SESSION_ORDER = 4101;
const SESSION_CHALLENGE = 'k7p2x9qv4m1zr8t3hw6n';
const SESSION_CALLER = '0x5d4e1b3cf4ad01a7c7a9c1f6a2d4e8b9c0f1a2b3';

// A session of one input over esr_local's MemSwift, its clock staged, its
// app's probe one of KEY on the same store (not started), under node:test's
// mock timers where `mock`: the app, its probe, the beat the store holds
// (stored(), null where none) and run(payload).
async function sessionWithProbe(t, { mock = true } = {}) {
  if (mock) t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const mods = freshModules();
  const { swift, land } = mods.esrLocal.install(mods.ecldState, { caller: SESSION_CALLER, filePrefix: null });
  const app = new StubApp({ swift, bucket: BUCKET, orderId: SESSION_ORDER, challenge: SESSION_CHALLENGE, caller: SESSION_CALLER, securelock: p384KeyPair(), land });
  const probe = new mods.probe.SecurelockProbe({ swiftStreamService: swift, bucket: BUCKET, challenge: SESSION_CHALLENGE, orderId: SESSION_ORDER, key: KEY });
  app.probe = probe;
  await app.stageClock();
  const aad = mods.probe.aad(SESSION_CHALLENGE, SESSION_ORDER);
  const stored = () => {
    const bytes = swift._store.get(`${BUCKET}/${mods.probe.HEARTBEAT_OBJECT}`);
    return bytes === undefined ? null : decodeBeat(bytes.toString('utf8'), KEY, aad);
  };
  const config = { orderId: SESSION_ORDER, closeAfterSeconds: 3600, maxMessages: 1 };
  return { ...mods, probeModule: mods.probe, swift, app, probe, stored, run: (payload) => mods.sessionExec.runSession(app, config, payload, '') };
}

// Ends a probe's beats without its idle tail.
function halt(probe) {
  probe._stopped = true;
  clearInterval(probe._timer);
  probe._timer = null;
}

const beatOf = (b) => [b.busy, b.runs, b.phase];

test('a step whose handler does not yield for 3 s from its first statement: the store holds the beat of busy 1 with the step\'s runs while it runs', async (t) => {
  const { app, probe, stored, run } = await sessionWithProbe(t, { mock: false });
  probe.start();
  await app.stageFromTrustedzone('a', 'session.input.0');
  const seen = [];
  globalThis.ecldTestBeat = () => { seen.push(stored()); };
  try {
    const [code, summary] = await run("ecld.onInput = () => { const t0 = Date.now(); while (Date.now() - t0 < 3000); ecldTestBeat(); return 'ok'; }; 'context'");
    assert.equal(code, 0);
    assert.equal(JSON.parse(summary).processed, 1);
  } finally {
    delete globalThis.ecldTestBeat;
    halt(probe);
  }
  assert.equal(seen.length, 1);
  assert.deepEqual(beatOf(seen[0]), [1, 2, 'S'], 'the first run is run 1, the step run 2');
});

test('a put in flight when a step starts: the step\'s beat is put once it ended, and is the store\'s last object when the handler runs', async (t) => {
  const { app, probe, swift, stored, run } = await sessionWithProbe(t);
  const put = swift.putFileContent.bind(swift);
  let hold = false;
  const held = [];
  swift.putFileContent = (bucket, name, prefix, data) => {
    if (!hold || name !== 'securelock.heartbeat.securelock') return put(bucket, name, prefix, data);
    return new Promise((resolve) => { held.push(() => resolve(put(bucket, name, prefix, data))); });
  };
  const seen = [];
  globalThis.ecldTestBeat = () => { seen.push(stored()); };
  try {
    probe.start();
    const result = run("ecld.onInput = () => { ecldTestBeat(); return 'ok'; }; 'context'");
    await settle();
    assert.deepEqual(beatOf(stored()), [1, 1, 'S'], 'the first run\'s beat');
    hold = true;
    t.mock.timers.tick(1000);
    await settle();
    assert.equal(held.length, 1, 'a beat of busy 0 in flight');
    await app.stageFromTrustedzone('a', 'session.input.0');
    t.mock.timers.tick(1000);
    await settle();
    assert.deepEqual(seen, [], 'the handler waits for the step\'s beat');
    hold = false;
    held.shift()();
    await settle();
    const [code] = await result;
    assert.equal(code, 0);
    assert.equal(seen.length, 1);
    assert.deepEqual(beatOf(seen[0]), [1, 2, 'S']);
  } finally {
    delete globalThis.ecldTestBeat;
    halt(probe);
  }
});

test('a store that takes no beat: a session\'s first run and its step each start once BUSY_BEAT_WAIT_MS passed, the failure logged', async (t) => {
  const { app, probe, probeModule, swift, run } = await sessionWithProbe(t);
  const bound = probeModule.BUSY_BEAT_WAIT_MS;
  const logs = [];
  t.mock.method(console, 'log', (...a) => { logs.push(a.join(' ')); });
  const put = swift.putFileContent.bind(swift);
  swift.putFileContent = (bucket, name, prefix, data) => (name === 'securelock.heartbeat.securelock' ? new Promise(() => {}) : put(bucket, name, prefix, data));
  globalThis.ecldTestEvents = [];
  try {
    probe.start();
    await app.stageFromTrustedzone('a', 'session.input.0');
    const result = run("ecldTestEvents.push('first run'); ecld.onInput = () => { ecldTestEvents.push('step'); return 'ok'; }; 'context'");
    await settle();
    assert.deepEqual(globalThis.ecldTestEvents, []);
    t.mock.timers.tick(bound - 1);
    await settle();
    assert.deepEqual(globalThis.ecldTestEvents, [], 'the first run waits for its beat up to the bound');
    t.mock.timers.tick(1);
    await settle();
    assert.deepEqual(globalThis.ecldTestEvents, ['first run']);
    t.mock.timers.tick(bound - 1);
    await settle();
    assert.deepEqual(globalThis.ecldTestEvents, ['first run'], 'the step waits for its beat up to the bound');
    t.mock.timers.tick(1);
    const [code] = await result;
    assert.equal(code, 0);
    assert.deepEqual(globalThis.ecldTestEvents, ['first run', 'step']);
  } finally {
    delete globalThis.ecldTestEvents;
    halt(probe);
  }
  assert.equal(logs.filter((l) => l === `heartbeat: the beat of the run's start was not answered within ${bound / 1000} s; the program starts`).length, 2);
});
