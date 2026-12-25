'use strict';

/* The files of the project's src/serverless that ecld-build, of a Nodenithy
 * and of a Pynithy project, bakes into the securelock's image, which is
 * published: everything in it is readable by anyone. The entries are walked
 * depth first in name order without following a link; a directory whose
 * name the build gives as no entry (the Pynithy build's `__pycache__`,
 * pynithy/pythonBackend.js NOT_ENTRIES; none on the Nodenithy build) is
 * neither listed, baked nor copied. An entry the enclave's image cannot hold
 * ends the build; a .env* or key file and a link that leads out of
 * src/serverless end it unless ECLD_BAKE names them; an empty directory is
 * said and not baked; every file and link baked is printed. The refusal of
 * a .env or .env.<name> file (serverlessEnvFiles.js) stands before this
 * rule, and ECLD_BAKE takes nothing of it back. */

const fs = require('fs');
const path = require('path');
const { BuildRefusal } = require('./buildTarget.js');

// The setting that names the entries of src/serverless the build bakes
// though HELD_NAMES or a link that leads out of the directory holds them
// back: paths relative to src/serverless, commas between them.
const BAKE_SETTING = 'ECLD_BAKE';
// The names, matched in lower case, of the files the build bakes only where
// BAKE_SETTING names them: .env* and key files.
const HELD_NAMES = Object.freeze(['.env*', '*.pem', '*.key', '*.p12', 'id_*']);
// Where the enclave holds src/serverless.
const SERVERLESS_IN_ENCLAVE = '/etny-securelock/serverless';
// The launcher's bounds of an entry (fixed-start/fixed_start.c): at most 64
// names below the root, a path of fewer than 4096 bytes.
const DEPTH_MAX = 64;
const PATH_MAX = 4096;

// HELD_NAMES as patterns over a whole name: `*` is any run of characters.
const HELD = HELD_NAMES.map((name) => new RegExp(`^${name.split('*').map((part) => part.replace(/[.]/g, '\\.')).join('.*')}$`, 's'));

// The paths BAKE_SETTING's `text` names, relative to src/serverless with /
// between the names: each trimmed, a backslash read as /, normalised, a
// leading ./ dropped; none for an unset or empty setting.
function bakedExceptions(text) {
  const found = new Set();
  for (const part of String(text || '').split(',')) {
    const name = part.trim().replace(/\\/g, '/');
    if (name) found.add(path.posix.normalize(name).replace(/^\.\//, ''));
  }
  return found;
}

// { path, kind, target } of the entries below `directory`, depth first in
// name order, without following links: kind 'file', 'link' (its target as
// it reads), 'empty' for a directory that holds no entry the image holds,
// 'other' for an entry that is neither a regular file, a directory nor a
// symbolic link. A directory whose name `notEntries` holds is no entry; a
// file or a link of such a name is one. `rel` is the path of `directory`
// below src/serverless.
function entriesOf(directory, notEntries = [], rel = '') {
  const entries = [];
  const names = fs.readdirSync(directory).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    const at = rel ? `${rel}/${name}` : name;
    const full = path.join(directory, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) entries.push({ path: at, kind: 'link', target: fs.readlinkSync(full) });
    else if (stat.isDirectory() && notEntries.includes(name)) continue;
    else if (stat.isDirectory()) entries.push(...entriesOf(full, notEntries, at));
    else if (stat.isFile()) entries.push({ path: at, kind: 'file', target: null });
    else entries.push({ path: at, kind: 'other', target: null });
  }
  if (rel && !entries.some((entry) => entry.kind !== 'empty')) return [{ path: rel, kind: 'empty', target: null }];
  return entries;
}

// Whether the link at `rel` (relative to src/serverless) names a target
// outside src/serverless: an absolute one (beginning with /, a drive letter
// or a backslash), or a relative one that leaves the directory, read from
// the link's own directory.
function leadsOut(rel, target) {
  if (target.startsWith('/') || /^[A-Za-z]:[\\/]/.test(target) || target.startsWith('\\')) return true;
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(rel), target.replace(/\\/g, '/')));
  return joined === '..' || joined.startsWith('../');
}

// The entries `entries` (entriesOf) the build bakes, `exceptions` the paths
// BAKE_SETTING names (bakedExceptions): { baked, empty }, baked the files
// and links ({ path, target }, target null for a file) in name order, empty
// the paths of the directories that hold nothing. Throws BuildRefusal with
// the lines the build prints where an entry is neither a regular file, a
// directory nor a link, lies more than DEPTH_MAX names below the enclave's
// root or at a path of PATH_MAX bytes or more, or holds a newline in its
// path or its target; and where a file of HELD_NAMES or a link that leads
// out of src/serverless is not among `exceptions`, or `exceptions` names a
// path that is neither.
function bakedFiles(entries, exceptions) {
  const refusals = [];
  const held = [];
  const empty = [];
  for (const { path: at, kind, target } of entries) {
    const inEnclave = `${SERVERLESS_IN_ENCLAVE}/${at}`;
    if (at.includes('\n') || (target !== null && target.includes('\n'))) {
      refusals.push(`src/serverless/${JSON.stringify(at)}: a path or a link's target holds a newline`);
    } else if (kind === 'other') {
      refusals.push(`src/serverless/${at} is neither a regular file, a directory nor a symbolic link: the image holds no such entry`);
    } else if (inEnclave.split('/').length - 1 > DEPTH_MAX) {
      refusals.push(`src/serverless/${at} lies more than ${DEPTH_MAX} names below the enclave's root`);
    } else if (Buffer.byteLength(inEnclave, 'utf8') >= PATH_MAX) {
      refusals.push(`src/serverless/${at} takes ${PATH_MAX} bytes or more as the enclave's path ${inEnclave}`);
    } else if (kind === 'empty') {
      empty.push(at);
    } else if (kind === 'link' && leadsOut(at, target)) {
      held.push([at, `a link to ${target}, outside src/serverless`]);
    } else if (kind === 'file' && HELD.some((pattern) => pattern.test(path.posix.basename(at).toLowerCase()))) {
      held.push([at, 'a .env* or key file']);
    }
  }
  if (refusals.length) {
    throw new BuildRefusal(['ERROR: src/serverless holds what the enclave\'s image cannot hold:', ...refusals.map((refusal) => `       ${refusal}`)]);
  }
  const heldPaths = new Set(held.map(([at]) => at));
  const stray = [...exceptions].filter((at) => !heldPaths.has(at)).sort();
  const unnamed = held.filter(([at]) => !exceptions.has(at));
  if (unnamed.length || stray.length) {
    throw new BuildRefusal([
      'ERROR: src/serverless holds files the build bakes only where they are named:',
      ...unnamed.map(([at, why]) => `       src/serverless/${at} (${why})`),
      ...stray.map((at) => `       ${BAKE_SETTING} names ${at}, which src/serverless holds as no such file`),
      '       Everything in src/serverless is published with the enclave image and readable by anyone.',
      `       Remove each file listed, or name it in ${BAKE_SETTING} (paths under src/serverless, commas between them).`,
    ]);
  }
  return {
    baked: entries.filter((entry) => entry.kind === 'file' || entry.kind === 'link').map(({ path: at, target }) => ({ path: at, target })),
    empty,
  };
}

// The lines the build prints of `found` (bakedFiles): each empty directory,
// then every file and link baked, a link with its target.
const bakeNotice = (found) => [
  ...found.empty.map((at) => `\t   src/serverless/${at}/ holds nothing: the image holds no empty directory, and it is not baked.`),
  '❯❯ The files of src/serverless the securelock\'s image holds, published and readable by anyone:',
  ...found.baked.map(({ path: at, target }) => `\t   src/serverless/${at}${target === null ? '' : ` -> ${target}`}`),
];

// Copies `src`, the project's src/serverless, to `dest` in the build's
// context, in place of what `dest` held: its directories with their files,
// a link as a link with its target as it reads, a directory whose name
// `notEntries` holds left out (entriesOf).
function copyServerless(src, dest, notEntries = []) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (from) => !(notEntries.includes(path.basename(from)) && fs.lstatSync(from).isDirectory()),
  });
}

module.exports = {
  BAKE_SETTING, HELD_NAMES, SERVERLESS_IN_ENCLAVE, DEPTH_MAX, PATH_MAX, bakedExceptions, entriesOf, leadsOut, bakedFiles, bakeNotice, copyServerless,
};
