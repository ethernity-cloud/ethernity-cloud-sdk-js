// Preloaded with `node -r` into a command: its standard input, a pipe of the
// test's own, is taken for a terminal.
'use strict';

Object.defineProperty(process.stdin, 'isTTY', { value: true });
