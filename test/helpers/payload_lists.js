// The payloads outside the form of a dApp that keeps saved state
// (nodenithy/build/securelock/src/payload_form.js) for a backend whose table
// holds hello and handler: the rows of the payloads the form was tried on,
// by their numbers, and the cases beside them. test/payloadForm.test.js
// holds each outside the form, test/payloadRun.test.js runs each through the
// executor.
'use strict';

// Outside the grammar.
const OUTSIDE_GRAMMAR = Object.freeze([
  // 8, 12, 14, 19, 20, 23, 24
  'esrFetch(1)', 'esrFetch(null)', 'esrFetch(["a"])', 'hello("a\nb")', 'hello(`a${1}`)', 'hello(1e999)', 'hello(10n)', 'hello(0x10n)',
  'hello(-1e999)', 'hello(- -1)', 'hello(+1)', 'hello(~1)', 'hello(-true)', 'hello(-"1")',
  // 27, 28
  'hello(True)', 'hello(False)', 'hello(None)', 'hello(undefined)', 'hello(NaN)', 'hello(Infinity)', 'hello(-Infinity)',
  // 30, 32, 33
  'hello([1, , 2])', 'hello([...a])', 'hello([*a])', 'hello({1: "a"})', 'hello({...a})', 'hello({**a})', 'hello({[k]: 1})', 'hello({a})',
  'hello({a() {}})', 'hello({get a() { return 1 }})', 'hello({set a(v) {}})',
  // 35, 37, 38, 39, 40
  'hello({__proto__: 1, __proto__: 2})', 'hello((1, 2))', 'hello({1, 2})', 'hello(...)', 'hello(/a/)', 'hello(/a/g)', 'hello(msg="x")',
  'hello(*["a"])', 'hello(**{"m": 1})', 'hello(...["a"])',
  // 42, 45, 47, 48
  'hello([ecld.input])', 'hello({a: ecld.input})', 'hello([___etny_data_set___])', 'esrOwner(ecld.input)',
  'ecld.result("x", hello())', 'ecld.result(esrFetch("k"))', 'ecldResult(ecldResult("x"))', 'hello(hello("x"))',
  'ecld.result(hello(hello("x")))', 'ecld.result(___etny_result___(hello()))',
  'a.b()', 'hello.call(null)', 'ecld.state.get("k")', 'globalThis.hello("x")', 'ecld["result"]("x")', 'ecld?.result("x")',
  'a()()', 'hello("x").then(f)',
  // 57, 58, 59
  'import("fs")', 'import fs from "fs"', 'await hello()', 'new hello()', 'hello?.()', 'hello`x`', 'void hello()', 'hello() || 1',
  // 61, 63
  'hello("a"); hello("b")', 'hello("x");;', ';hello("x")', '', '   \n\t', '// a comment', '/* a comment */',
  // a declaration, a function written into the payload, an operator, a name as an argument
  'function hello() {}', 'var x = hello("x")', 'hello(() => 1)', 'hello(function () {})', '"a" + "b"', 'hello("a" + "b")', 'hello(key)',
  // a plain task's assignment (75)
  'ecld.onInput = handler',
  // a Literal that carries a regex or a bigint, whatever its value
  'hello(/(?:)/)', 'hello(/a/v)', 'hello(0n)', 'hello(-0n)', 'hello({a: 1n})', 'hello([/x/])',
]);

// Names outside the table (49 to 56).
const OUTSIDE_TABLE = Object.freeze([
  '_private()', '___etny_on_input___("x")', 'imported()', 'constructor()', 'toString()', 'hasOwnProperty("a")', '__proto__()', 'valueOf()',
  '__class__()', '__import__("os")', 'eval("1")', 'exec("1")', 'open("f")', 'Function("return 1")', 'require("fs")', 'ecld()', 'ecld.input()',
]);

// The management calls (10), where the table holds none of their names.
const MANAGEMENT = Object.freeze([
  "esrGrant('k', '0x1111111111111111111111111111111111111111')", "esrRevoke('k', '0x1111111111111111111111111111111111111111')",
  "esrSetPublicRead('k', true)", "esrTransfer('k', '0x1111111111111111111111111111111111111111')",
]);

module.exports = { OUTSIDE_GRAMMAR, OUTSIDE_TABLE, MANAGEMENT };
