// The form of a payload on a start that keeps saved state
// (nodenithy/build/securelock/src/payload_form.js): one call of a function of
// the backend's table, or of the SDK's result, fetch and read calls, with
// literal values; on a session the assignment of a function of the table to
// the input handler's slot; the bounds of the text and of its nesting; the
// backend's table read from the entry file's text and the loaded backend;
// the refusal's text and the two bounds held to the Pynithy securelock's
// (pynithy/build/securelock/src/payload_form.py, read as text). Each table
// below is a list of payloads, each entry named in a failure.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const { OUTSIDE_GRAMMAR, OUTSIDE_TABLE, MANAGEMENT } = require('./helpers/payload_lists');

const ROOT = path.join(__dirname, '..');
const form = require(path.join(ROOT, 'nodenithy', 'build', 'securelock', 'src', 'payload_form.js'));

// The backend's table of the tests: two functions of a backend.
const TABLE = new Set(['hello', 'handler']);
const plain = (payload, names = TABLE) => form.payloadForm(payload, names);
const session = (payload, names = TABLE) => form.payloadForm(payload, names, { session: true });

// Each payload of `payloads` is inside the form: its call's callee.
function inside(payloads, callee = null, names = TABLE) {
  for (const payload of payloads) {
    const made = plain(payload, names);
    assert.ok(made !== null && made.call, `inside: ${JSON.stringify(payload)}`);
    if (callee !== null) assert.equal(made.call.callee, callee, JSON.stringify(payload));
  }
}

// Each payload of `payloads` is outside the form.
function outside(payloads, names = TABLE) {
  for (const payload of payloads) assert.equal(plain(payload, names), null, `outside: ${JSON.stringify(payload)}`);
}

// The value of the first argument of the call `payload` makes.
const firstValue = (payload) => plain(payload).call.args[0].value;

test('each form inside the grammar gives its call and its values', () => {
  const cases = [
    ['hello("World")', 'hello', ['World']],
    ['hello("World");', 'hello', ['World']],
    ['hello()', 'hello', []],
    ['/* a call */\nhello(\n  "World" // the name\n)\n', 'hello', ['World']],
    ["hello('World')", 'hello', ['World']],
    ['hello("a\\"b")', 'hello', ['a"b']],
    ["hello('a\\'b')", 'hello', ["a'b"]],
    ['hello("a\\nb")', 'hello', ['a\nb']],
    ['hello(`a b`)', 'hello', ['a b']],
    ['hello(`a\nb`)', 'hello', ['a\nb']],
    ['hello(1)', 'hello', [1]],
    ['hello(1.5)', 'hello', [1.5]],
    ['hello(1e3)', 'hello', [1000]],
    ['hello(0x1F)', 'hello', [31]],
    ['hello(0o17)', 'hello', [15]],
    ['hello(0b11)', 'hello', [3]],
    ['hello(1_000)', 'hello', [1000]],
    ['hello(017)', 'hello', [15]],
    ['hello(-1)', 'hello', [-1]],
    ['hello(-0x10)', 'hello', [-16]],
    ['hello(true)', 'hello', [true]],
    ['hello(false)', 'hello', [false]],
    ['hello(null)', 'hello', [null]],
    ['hello([1, [2, "a"]])', 'hello', [[1, [2, 'a']]]],
    ['hello({a: 1, "b": [2]})', 'hello', [{ a: 1, b: [2] }]],
    ['hello({a: 1, a: 2})', 'hello', [{ a: 2 }]],
    ['(hello("x"))', 'hello', ['x']],
    ['hello(("x"))', 'hello', ['x']],
    ['hello("x") // c', 'hello', ['x']],
    ['/* c */ hello("x")', 'hello', ['x']],
    [' hello("x")', 'hello', ['x']],
    ['ecld.result("done")', 'ecld.result', ['done']],
    ['ecld.result("done", { keys: ["p"] })', 'ecld.result', ['done', { keys: ['p'] }]],
    ["esrFetch('profile')", 'esrFetch', ['profile']],
    ["ecld.fetch('a', 'b')", 'ecld.fetch', ['a', 'b']],
    ['esrFetch()', 'esrFetch', []],
    ['esrFetch(`k`)', 'esrFetch', ['k']],
    ['taskCaller()', 'taskCaller', []],
    ["esrOwner('k')", 'esrOwner', ['k']],
    ["esrAcl('k')", 'esrAcl', ['k']],
    ["esrNonce('k')", 'esrNonce', ['k']],
  ];
  for (const [payload, callee, values] of cases) {
    const made = plain(payload);
    assert.ok(made !== null, JSON.stringify(payload));
    assert.equal(made.call.callee, callee, JSON.stringify(payload));
    assert.deepEqual(made.call.args.map((a) => a.value), values, JSON.stringify(payload));
  }
  // An own key __proto__, built as JSON.parse builds it.
  for (const payload of ['hello({__proto__: 1})', 'hello({"__proto__": 1})']) {
    const value = firstValue(payload);
    assert.ok(Object.prototype.hasOwnProperty.call(value, '__proto__'), payload);
    assert.equal(Object.getPrototypeOf(value), Object.prototype, payload);
    assert.deepEqual(Object.keys(value), ['__proto__'], payload);
  }
  // The input's names.
  for (const payload of ['hello(___etny_data_set___)', 'hello(ecld.input)', '___etny_result___(___etny_data_set___)']) {
    assert.deepEqual(plain(payload).call.args, [{ input: true }], payload);
  }
  assert.equal(plain('___etny_result___(hello("World"))').call.args[0].call.callee, 'hello');
  assert.equal(plain('ecld.result(esrOwner("k"))').call.args[0].call.callee, 'esrOwner');
});

test('the SDK\'s calls: each result function over literals and its options, the fetch under both names, the four read calls', () => {
  for (const callee of ['___etny_result___', 'ecldResult', 'ecld.result']) {
    inside([`${callee}("x")`, `${callee}(1, 2)`, `${callee}({ a: [1] })`, `${callee}()`], callee);
  }
  inside([
    "ecld.result('done', { keys: ['profile'] })", "ecld.result('done', { state: false })", "ecld.result('done', { state: 'meta' })",
    "ecldResult('done', { keys: ['profile'], state: 'meta' })",
  ]);
  for (const callee of ['esrFetch', 'ecld.fetch']) inside([`${callee}()`, `${callee}('a')`, `${callee}('a', "b")`, `${callee}(\`k\`)`], callee);
  inside(['taskCaller()', "esrOwner('k')", "esrAcl('k')", "esrNonce('k')", 'esrNonce(`k`)']);
  assert.deepEqual(form.SDK_CALLS, ['___etny_result___', 'ecldResult', 'ecld.result', 'esrFetch', 'ecld.fetch', 'taskCaller', 'esrOwner', 'esrAcl', 'esrNonce']);
});

test('a result function over one call: a function of the table, a read call, and the input\'s name', () => {
  for (const payload of ['___etny_result___(hello("World"))', 'ecld.result(hello())', 'ecldResult(hello(ecld.input))', 'ecld.result(esrOwner("k"))', 'ecld.result(esrNonce("k"), { state: false })']) {
    const made = plain(payload);
    assert.ok(made && made.call.args[0].call, payload);
  }
  // A table that holds esrIncrement: a function of the backend inside a result function.
  const withIncrement = new Set(['esrIncrement']);
  assert.equal(form.payloadForm('ecld.result(esrIncrement())', withIncrement).call.args[0].call.kind, 'backend');
  assert.deepEqual(plain('___etny_result___(ecld.input)').call.args, [{ input: true }]);
});

test('each form outside the grammar is refused', () => {
  outside(OUTSIDE_GRAMMAR);
  // 64: a payload that is no text.
  for (const payload of [null, undefined, 7, {}, ['hello()'], Buffer.from('hello()')]) assert.equal(plain(payload), null, String(payload));
});

test('a name outside the table is not called', () => {
  outside(OUTSIDE_TABLE);
  // The table read from the file's text: each declaration that is not callable.
  const backend = [
    'function hello() {}',
    'function greet() {}',
    'function notExported() {}',
    'if (true) { function inBlock() {} }',
    'function twice() {}',
    'function twice() {}',
    'function assigned() {}',
    'assigned = function other() {};',
    'function* generator() {}',
    'const arrow = () => 1;',
    'const expression = function expression() {};',
    'class Klass {}',
    'function _hidden() {}',
    'const { reexported } = require("./other");',
    'module.exports = { hello, hi: greet, inBlock, twice, assigned, generator, arrow, expression, Klass, _hidden, reexported, fromPackage: require("pkg").x };',
  ].join('\n');
  assert.deepEqual(form.declaredFunctions(backend), ['hello']);
  const names = form.declaredFunctions(backend);
  outside(['greet()', 'hi()', 'notExported()', 'inBlock()', 'twice()', 'assigned()', 'generator()', 'arrow()', 'expression()', 'Klass()', '_hidden()', 'reexported()', 'fromPackage()'], names);
  inside(['hello()'], 'hello', names);
});

test('the bounds: 65,536 bytes pass and 65,537 are refused with no tree built; 32 open brackets pass and 33 are refused; brackets in a string, a template\'s text and a comment are not counted', (t) => {
  const within = `hello("${'a'.repeat(form.PAYLOAD_TEXT_MAX_BYTES - 9)}")`;
  assert.equal(Buffer.byteLength(within), form.PAYLOAD_TEXT_MAX_BYTES);
  assert.ok(plain(within));
  const over = `hello("${'é'.repeat(32760)}${'a'.repeat(8)}")`;
  assert.equal(Buffer.byteLength(over), form.PAYLOAD_TEXT_MAX_BYTES + 1);
  const parse = t.mock.method(acorn, 'parse');
  const tokenizer = t.mock.method(acorn, 'tokenizer');
  assert.equal(plain(over), null);
  assert.equal(parse.mock.callCount() + tokenizer.mock.callCount(), 0, 'no token read and no tree built');
  assert.ok(plain(within));
  assert.deepEqual([tokenizer.mock.callCount(), parse.mock.callCount()], [1, 1], 'the payload within the bound is read and parsed once');
  t.mock.restoreAll();
  assert.equal(form.PAYLOAD_TEXT_MAX_BYTES, 65536);
  assert.equal(form.PAYLOAD_NESTING_MAX, 32);
  // hello( is one open; each [ one more.
  assert.ok(plain(`hello(${'['.repeat(31)}${']'.repeat(31)})`), '32 open');
  assert.equal(plain(`hello(${'['.repeat(32)}${']'.repeat(32)})`), null, '33 open');
  assert.ok(plain(`hello({a: ${'['.repeat(30)}${']'.repeat(30)}})`), '32 open with a brace');
  const forty = '('.repeat(40);
  for (const payload of [`hello("${forty}")`, `hello(\`${forty}[{\`)`, `/* ${forty} */ hello("x")`, `hello("x") // ${forty}`]) {
    assert.ok(plain(payload), payload);
  }
});

test('the management calls are refused in a payload; a function of the table that bears such a name is the backend\'s', () => {
  outside(MANAGEMENT);
  // A backend function that makes such a call itself is called as any function of the table.
  inside(['shareProfile("0x1111111111111111111111111111111111111111")'], 'shareProfile', new Set(['shareProfile']));
  // The table stands first: a function of it named as a management call or as an SDK call is the backend's.
  for (const name of ['esrGrant', 'esrTransfer', 'esrFetch', 'ecldResult', 'taskCaller']) {
    const made = form.payloadForm(`${name}("k")`, new Set([name]));
    assert.deepEqual([made.call.callee, made.call.kind], [name, 'backend'], name);
  }
});

test('a session\'s payload is the assignment of a function of the table to the input handler\'s slot, and nothing else', () => {
  // 68
  assert.deepEqual(session('ecld.onInput = handler'), { handler: { slot: 'ecld.onInput', handler: 'handler' } });
  assert.deepEqual(session('___etny_on_input___ = handler;'), { handler: { slot: '___etny_on_input___', handler: 'handler' } });
  assert.deepEqual(session('(ecld.onInput = hello)'), { handler: { slot: 'ecld.onInput', handler: 'hello' } });
  for (const payload of [
    // 69 to 74
    'ecld.on_input = handler', 'ecld.onInput = (d) => d', 'ecld.onInput = function (d) {}', 'ecld.onInput = esrFetch', 'ecld.onInput = _private',
    'ecld.onInput = imported', 'a = b = handler', 'ecld.onInput = ecld.onInput = handler', 'ecld.onInput ||= handler', 'var x = handler',
    'x = 1', 'ecld.input = "a"', 'ecld.result = hello', 'module.exports = hello', 'hello("x")', 'ecld["onInput"] = handler',
    'ecld?.onInput = handler', 'ecld.onInput = handler; hello()', 'ecld.onInput = constructor',
  ]) {
    assert.equal(session(payload), null, JSON.stringify(payload));
  }
  // 75: a plain task's assignment.
  assert.equal(plain('ecld.onInput = handler'), null);
});

test('the table of the template\'s backend and of the ESR example\'s is their functions; an entry file the parser refuses gives an empty table', () => {
  const template = fs.readFileSync(path.join(ROOT, 'nodenithy', 'src', 'serverless', 'backend.js'), 'utf8');
  assert.deepEqual(form.declaredFunctions(template), ['hello']);
  const example = fs.readFileSync(path.join(ROOT, 'examples', 'esr-counter', 'src', 'serverless', 'backend.js'), 'utf8');
  assert.deepEqual(form.declaredFunctions(example), ['esrAddress', 'esrIncrement', 'esrIncrementOnce', 'esrRead', 'esrSelftest']);
  // The table holds a name whose loaded property is a function of that name.
  function hello() {}
  function other() {}
  const table = form.backendTable(template, { hello });
  assert.deepEqual([...table.keys()], ['hello']);
  assert.equal(table.get('hello'), hello);
  for (const loaded of [{}, { hello: other }, { hello: 'hello' }, { hello: hello.bind(null) }, Object.create({ hello })]) {
    assert.deepEqual([...form.backendTable(template, loaded).keys()], [], String(Object.keys(loaded)));
  }
  assert.deepEqual([...form.backendTable('function hello( {\nmodule.exports = { hello };', { hello }).keys()], []);
  assert.deepEqual([...form.backendTable(null, { hello }).keys()], []);
  assert.throws(() => form.declaredFunctions('function hello( {'), (e) => e instanceof SyntaxError && e.loc.line === 1);
  // Names an object of the language answers for are no names of the table.
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(table.has(name), false, name);
  // The templates' payloads are inside the form of the template's table.
  for (const road of ['nodenithy', 'pynithy']) {
    const app = fs.readFileSync(path.join(ROOT, road, 'src', 'ec_helloworld_example.js'), 'utf8');
    const code = /^const code = `([^`]*)`;$/m.exec(app);
    assert.ok(code, road);
    assert.equal(plain(code[1], form.declaredFunctions(template)).call.callee, 'hello', road);
  }
});

test('the refusal\'s text and the two bounds are the module\'s constants', () => {
  assert.equal(form.PAYLOAD_REFUSED_TEXT, 'PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments');
});

test('the two securelocks hold the same text and the same two bounds: payload_form.js\'s constants are those of the Pynithy securelock\'s payload_form.py', () => {
  const python = fs.readFileSync(path.join(ROOT, 'pynithy', 'build', 'securelock', 'src', 'payload_form.py'), 'utf8').split(/\r?\n/);
  // The value of the one line of the module that reads `NAME = <literal>`:
  // a string between double quotes, read as JSON reads it, or a whole number.
  const constant = (name) => {
    const lines = python.filter((line) => line.startsWith(`${name} = `));
    assert.equal(lines.length, 1, name);
    const literal = lines[0].slice(name.length + 3);
    assert.match(literal, /^("[^"\\]*"|[0-9]+)$/, name);
    return JSON.parse(literal);
  };
  assert.equal(form.PAYLOAD_REFUSED_TEXT, constant('PAYLOAD_REFUSED_TEXT'));
  assert.equal(form.PAYLOAD_TEXT_MAX_BYTES, constant('PAYLOAD_TEXT_MAX_BYTES'));
  assert.equal(form.PAYLOAD_NESTING_MAX, constant('PAYLOAD_NESTING_MAX'));
});
