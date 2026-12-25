// The Pynithy road's composes (pynithy/run/docker-compose.yml.tmpl and
// docker-compose-final.yml.tmpl) beside the mirror of the Python SDK's
// securelock: the securelock runs one argument vector, the launcher's
// (fixed-start/securelock.h FIXED_START_ARGS), which the session's command,
// the session's pwd being the launcher's working directory
// (FIXED_START_PWD), the image's ENTRYPOINT (Dockerfile.tpl) and both
// composes' securelock command name, on a row whose securelock the CAS
// provisions and on a twin (cas/config.js renderCompose); both composes run
// the trustedzone's interpreter with -I; the trustedzone's heap in both
// rendered composes is pynithy/run.js's TRUSTEDZONE_HEAP, read from the
// file's text, and neither template holds a heap's value for it.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const casConfig = require('../cas/config.js');

const ROOT = path.join(__dirname, '..');
const MIRROR = path.join(ROOT, 'pynithy', 'build', 'securelock');
const RUN = path.join(ROOT, 'pynithy', 'run');
const COMPOSES = ['docker-compose.yml.tmpl', 'docker-compose-final.yml.tmpl'];
const VECTOR = ['/usr/local/bin/python', '-I', '/etny-securelock/securelock.py'];
const TRUSTEDZONE_VECTOR = ['/usr/local/bin/python', '-I', '/etny-trustedzone/trustedzone.py'];
// The rows a compose is rendered for: [name, cas, unsafe].
const ROWS = [['a row that attests', true, false], ['a twin', false, true]];

const lf = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// The C string literals of the body of `#define <name>` in `header`, joined,
// each \0 a NUL.
function macro(header, name) {
  const m = new RegExp(`^#define ${name}\\b(.*)$`, 'm').exec(header.replace(/\\\n/g, ' '));
  assert.ok(m, name);
  return [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((s) => s[1].replace(/\\0/g, '\0')).join('');
}

// The lines of the service `name` of a compose, its own line left out.
function service(compose, name) {
  const lines = compose.split('\n');
  const at = lines.indexOf(`    ${name}:`);
  assert.ok(at >= 0, name);
  const end = lines.findIndex((line, i) => i > at && /^ {0,4}\S/.test(line));
  return lines.slice(at + 1, end === -1 ? lines.length : end);
}

// The argument vector of a service's one `command: [ ... ]` line.
function command(lines) {
  const found = lines.filter((line) => /^\s+command:/.test(line));
  assert.equal(found.length, 1);
  return JSON.parse(found[0].replace(/^\s+command:\s*/, ''));
}

// The values of `- SCONE_HEAP=<value>` among a service's lines.
const heaps = (lines) => lines.map((line) => /^\s+- SCONE_HEAP=(\S+)$/.exec(line)).filter(Boolean).map((m) => m[1]);

// TRUSTEDZONE_HEAP of pynithy/run.js, and the run's text.
function runJs() {
  const src = fs.readFileSync(path.join(ROOT, 'pynithy', 'run.js'), 'utf8');
  const found = [...src.matchAll(/^const TRUSTEDZONE_HEAP = '([^']+)';$/gm)];
  assert.equal(found.length, 1);
  return { src, heap: found[0][1] };
}

test('the Pynithy securelock\'s vector is one: the launcher\'s, the session\'s command with its pwd the launcher\'s working directory, the image\'s ENTRYPOINT and both composes\' command, on a row that attests and on a twin', () => {
  const header = lf(path.join(MIRROR, 'fixed-start', 'securelock.h'));
  assert.deepEqual(macro(header, 'FIXED_START_ARGS').split('\0'), VECTOR);
  const session = lf(path.join(RUN, 'etny-securelock-test.yaml.tpl'));
  const commands = [...session.matchAll(/^\s+command: (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(commands.map((line) => line.split(' ')), [VECTOR]);
  const pwds = [...session.matchAll(/^\s+pwd: (\S+)$/gm)].map((m) => m[1]);
  assert.deepEqual(pwds, [macro(header, 'FIXED_START_PWD')]);
  assert.equal(pwds[0], path.posix.dirname(VECTOR[2]));
  const entrypoints = [...lf(path.join(MIRROR, 'Dockerfile.tpl')).matchAll(/^ENTRYPOINT (\[.*\])\s*$/gm)].map((m) => JSON.parse(m[1]));
  assert.deepEqual(entrypoints, [VECTOR]);
  for (const file of COMPOSES) {
    for (const [row, cas, unsafe] of ROWS) {
      const compose = casConfig.renderCompose(lf(path.join(RUN, file)), cas, unsafe);
      assert.deepEqual(command(service(compose, 'etny-securelock')), VECTOR, `${file}, ${row}`);
      assert.deepEqual(command(service(compose, 'etny-trustedzone')), TRUSTEDZONE_VECTOR, `${file}, ${row}`);
    }
  }
});

test('the trustedzone\'s heap in both rendered composes is pynithy/run.js\'s TRUSTEDZONE_HEAP, 512M, and neither template holds a heap\'s value for it', () => {
  const { src, heap } = runJs();
  assert.equal(heap, '512M');
  // run.js renders the token where it renders the securelock's heap.
  assert.ok(src.includes('.replace(/__TRUSTEDZONE_HEAP__/g, TRUSTEDZONE_HEAP)\n            .replace(/__MEMORY_TO_ALLOCATE__/g, memory);'));
  for (const file of COMPOSES) {
    const template = lf(path.join(RUN, file));
    assert.deepEqual(heaps(service(template, 'etny-trustedzone')), ['__TRUSTEDZONE_HEAP__'], file);
    assert.deepEqual(heaps(service(template, 'etny-securelock')), ['__MEMORY_TO_ALLOCATE__'], file);
    for (const [row, cas, unsafe] of ROWS) {
      const compose = casConfig.renderCompose(template, cas, unsafe)
        .replace(/__MEMORY_TO_ALLOCATE__/g, '1024M').replace(/__TRUSTEDZONE_HEAP__/g, heap);
      assert.deepEqual(heaps(service(compose, 'etny-trustedzone')), [heap], `${file}, ${row}`);
      assert.deepEqual(heaps(service(compose, 'etny-securelock')), ['1024M'], `${file}, ${row}`);
      assert.doesNotMatch(compose, /__(TRUSTEDZONE_HEAP|MEMORY_TO_ALLOCATE)__/, `${file}, ${row}`);
    }
  }
});
