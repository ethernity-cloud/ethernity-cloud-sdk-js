// What the Nodenithy securelock (nodenithy/build/securelock/src) and the
// Pynithy securelock (pynithy/build/securelock/src, the mirror of the Python
// SDK's) hold alike of a request and of a result: the ends of the request's
// checksums, each a code and a text, in the order they are tested; the
// labels of the digests of the payload and the input; the members of
// task.securelock's plaintext; the line of a result in the log. The Python
// side is read as the text of its files, so the tests run on a host with no
// Python; the JavaScript side is the module that holds each, run, or for the
// log's line the template's text. test/payloadForm.test.js holds the two
// payload forms the same way. The specification's vectors are held in
// test/taskDigest.test.js, test/orderRequest.test.js and
// test/suite2Securelock.test.js, and by the Python modules in
// test/suite2SecurelockPython.test.js.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { SRC, securelockTemplate } = require('./helpers/securelock_app');
const maker = require('./helpers/request_digest');

const PYTHON_SRC = path.join(__dirname, '..', 'pynithy', 'build', 'securelock', 'src');
const models = require(path.join(SRC, 'models.js'));
const s2 = require(path.join(SRC, 'suite2_handover.js'));
const task_digest = require(path.join(SRC, 'task_digest.js'));
const { resultLength } = require(path.join(SRC, 'log_text.js'));

const text = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8').replace(/\r\n/g, '\n');
const python = (name) => text(PYTHON_SRC, name);
// A request digest key of the tests: 32 bytes.
const KEY = Buffer.alloc(32, 0x07);

// The block of the Python `source` whose one line, less its indentation,
// begins with `head` ("def name(", "class Name:"): that line and every line
// after it that is empty or indented deeper.
function blockOf(source, head) {
  const lines = source.split('\n');
  const starts = lines.flatMap((line, i) => (line.trimStart().startsWith(head) ? [i] : []));
  assert.equal(starts.length, 1, head);
  const indentation = (line) => line.length - line.trimStart().length;
  const own = indentation(lines[starts[0]]);
  const after = lines.slice(starts[0] + 1);
  const end = after.findIndex((line) => line.trim() !== '' && indentation(line) <= own);
  return [lines[starts[0]], ...(end === -1 ? after : after.slice(0, end))].join('\n').trimEnd();
}

test('the two securelocks hold the same ends of the request\'s checksums, the same codes and texts in the same order', () => {
  // The Python side: checksum_end's tests in their order, each its condition
  // and the end it answers, a name of TaskStatus and a text; the end of an
  // input string without a checksum stands where the string names a file.
  const codes = Object.fromEntries([...blockOf(python('etny_exec.py'), 'class TaskStatus:').matchAll(/^ {4}([A-Z_]+) = ([0-9]+)$/gm)]
    .map(([, name, code]) => [name, Number(code)]));
  const body = blockOf(python('securelock.py.tmpl'), 'def checksum_end(');
  const ends = [...body.matchAll(/^ {8}if (.+):\n {12}return (.+)$/gm)].map(([, when, answer]) => {
    const end = /^\(?TaskStatus\.([A-Z_]+), "([^"\\]+)"(?:\) (if given\.ipfs_hash else None))?$/.exec(answer);
    assert.ok(end !== null, answer);
    return { when, end: [codes[end[1]], end[2]], whereNamed: end[3] !== undefined };
  });
  assert.match(body, /\n {8}return None$/, 'no end where every test holds');

  // The JavaScript side: the template's checksumEnd over strings that meet
  // each condition of the Python side, in the first two an input string that
  // meets a condition of its own too: the payload's tests come first.
  const { checksumEnd } = securelockTemplate().prototype;
  const plaintext = { payload: 'hello("World")', input: 'World' };
  const endOf = (payload, input, inputPlaintext = plaintext.input) => checksumEnd.call({
    _metadata: { payload_metadata_obj: new models.Suite2Metadata(payload), input_metadata_obj: new models.Suite2Metadata(input) },
    request_digest_key: KEY,
  }, Buffer.from(plaintext.payload, 'utf8'), Buffer.from(inputPlaintext, 'utf8'));
  const other = 'aa11'.repeat(16);
  const held = {
    payload: `v4:QmPayload:${maker.requestDigest(KEY, 'payload', plaintext.payload)}`,
    input: `v4:QmInput:${maker.requestDigest(KEY, 'input', plaintext.input)}`,
  };
  const cases = [
    ['not payload.has_checksum', 'v4:QmPayload', 'v4:QmInput'],
    ['not holds("payload", payload_data, payload.checksum)', `v4:QmPayload:${other}`, 'v4:QmInput'],
    ['not given.has_checksum', held.payload, 'v4:QmInput'],
    ['not holds("input", input_data, given.checksum)', held.payload, `v4:QmInput:${other}`],
  ];
  assert.deepEqual(ends.map(({ when }) => when), cases.map(([when]) => when));
  cases.forEach(([when, payload, input], i) => assert.deepEqual(endOf(payload, input), ends[i].end, when));
  assert.deepEqual(ends.map(({ end }) => end[0]), [6, 6, 7, 7]);
  // An input string that names no file and carries no checksum ends nothing.
  assert.deepEqual(ends.map(({ whereNamed }) => whereNamed), [false, false, true, false]);
  assert.equal(endOf(held.payload, 'v4:', ''), null);
  assert.equal(endOf(held.payload, held.input), null);
});

test('the two securelocks hold the same two labels of a request\'s digests, each followed by one byte 0x00', () => {
  const lines = blockOf(python('task_digest.py'), 'REQUEST_LABELS = {').split('\n').slice(1);
  const labels = lines.map((line) => {
    const entry = /^ {4}"([a-z]+)": b"([^"\\]+)\\x00",$/.exec(line);
    assert.ok(entry !== null, line);
    return entry.slice(1);
  });
  assert.deepEqual(labels, Object.entries(task_digest.REQUEST_LABEL));
  for (const [role, label] of labels) {
    const alone = crypto.createHmac('sha256', KEY).update(Buffer.from(`${label}\0`, 'latin1')).digest();
    assert.ok(task_digest.requestDigest(KEY, role).digest().equals(alone), role);
  }
});

test('the two securelocks hold the same members of task.securelock\'s plaintext in the same order', () => {
  const lines = python('suite2_handover.py').split('\n').filter((line) => line.startsWith('TASK_KEYS = '));
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0].slice('TASK_KEYS = '.length)), [...s2.TASK_KEYS]);
  assert.equal(s2.TASK_KEYS.length, 7);
});

test('the two securelocks write a result\'s line in the log in the same form: its code, and its length in UTF-8 bytes or "not text"', () => {
  // The one line of each template that names a result, the JavaScript one's
  // fields written as the Python one writes them.
  const line = [...python('securelock.py.tmpl').matchAll(/^ *logging\.info\(f"(TASK RESULT[^"]*)"\)$/gm)].map((m) => m[1]);
  const own = [...text(SRC, 'securelock.js.tmpl').matchAll(/^ *console\.log\(`(TASK RESULT[^`]*)`\);$/gm)].map((m) => m[1]);
  assert.deepEqual(line, ['TASK RESULT: code {self.task_code}, {result_length(self.task_result)}']);
  assert.deepEqual(own.map((form) => form.replaceAll('${', '{').replaceAll('this.', 'self.').replace('resultLength(', 'result_length(')), line);
  for (const source of [python('securelock.py.tmpl'), text(SRC, 'securelock.js.tmpl')]) assert.equal(source.split('TASK RESULT').length, 2);

  const body = blockOf(python('log_text.py'), 'def result_length(');
  const bytes = /^ {4}try:\n {8}return f"\{len\(str\(result\)\.encode\('utf-8'\)\)\}([^"{}\\]+)"$/m.exec(body);
  const notText = /^ {4}except Exception:\n {8}return "([^"\\]+)"$/m.exec(body);
  assert.ok(bytes !== null && notText !== null, body);
  for (const result of ['', 'World', '\u00e9\u20ac\u{1f600}']) assert.equal(resultLength(result), `${Buffer.byteLength(result, 'utf8')}${bytes[1]}`);
  assert.equal(resultLength(Object.create(null)), notText[1]);
  // Where the two differ: a text that holds a lone surrogate, which UTF-8
  // does not encode. The Python encoding names no error handler and refuses
  // it, and the line says "not text"; the JavaScript one counts the three
  // bytes of U+FFFD in its place.
  assert.equal(resultLength('a\ud800'), `4${bytes[1]}`);
});
