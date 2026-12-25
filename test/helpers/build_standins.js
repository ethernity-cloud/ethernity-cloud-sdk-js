// Preloaded with NODE_OPTIONS --require into a road's build entry
// (nodenithy/build.mjs, pynithy/build.mjs): docker stood in for by a machine
// of the test's own, held in a file, and every other program real. Nothing
// reaches a docker daemon.
//
//   ECLD_BUILD_STANDIN_STATE  the machine, read before and written after each
//                             command: { containers: {name: {port}}, images:
//                             {reference: id}, pushed: {"<host>/<repository>":
//                             digest}, contexts: [[path]], builds: [{file,
//                             tag, context: [path], dockerfile}], fails: a
//                             pattern or null, interrupt: {at: a pattern,
//                             signal} or null, signed: 64 hex digits,
//                             packages: the text of a securelock image's
//                             /securelock_packages.txt }
//   ECLD_BUILD_STANDIN_LOG    one docker argument list a line, as JSON
//
// A command whose argument list, joined with spaces, matches `fails` exits 1
// with "the stand-in fails it" on its error output; one that matches
// `interrupt.at` is logged and then delivers `interrupt.signal` to the
// process. `docker run -d ... -p 127.0.0.1:<port>:5000 <image>` serves a
// registry's /v2/ on that loopback port until the container is removed;
// `docker build` reads the Dockerfile its -f names, else `Dockerfile`, of
// the working directory, the build's context, and records the entries of
// the context's src/serverless in `contexts`, and in `builds` the file, the
// tag, the entries of the whole context and the Dockerfile's text.
'use strict';

const childProcess = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const STATE = process.env.ECLD_BUILD_STANDIN_STATE;
const LOG = process.env.ECLD_BUILD_STANDIN_LOG;
const servers = new Map();

const load = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const save = (state) => fs.writeFileSync(STATE, JSON.stringify(state, null, 1));
const full = (ref) => (/:[^/]+$/.test(ref) ? ref : `${ref}:latest`);
const digestOf = (text) => `sha256:${crypto.createHash('sha256').update(text).digest('hex')}`;
const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const failed = (stderr) => ({ status: 1, stdout: '', stderr });

// The entries below `dir` as paths relative to it, a link as
// `<path> -> <target>`, in name order.
function listing(dir, rel = '') {
  if (!fs.existsSync(path.join(dir, rel))) return [];
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    const at = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) return [`${at} -> ${fs.readlinkSync(path.join(dir, at))}`];
    if (e.isDirectory()) return [`${at}/`, ...listing(dir, at)];
    return [at];
  });
}

function stopServer(name) {
  const server = servers.get(name);
  if (!server) return;
  servers.delete(name);
  server.closeAllConnections();
  server.close();
}

const commands = {
  rm(state, args) {
    const name = args[args.length - 1];
    if (!(name in state.containers)) return failed(`Error response from daemon: No such container: ${name}`);
    delete state.containers[name];
    stopServer(name);
    return ok(`${name}\n`);
  },
  rmi(state, args) {
    const refs = args.filter((a) => !a.startsWith('-')).map(full);
    const missing = refs.filter((ref) => !(ref in state.images));
    for (const ref of refs) delete state.images[ref];
    return missing.length ? failed(`Error response from daemon: No such image: ${missing[0]}`) : ok();
  },
  run(state, args) {
    if (args.includes('-d')) {
      const name = args[args.indexOf('--name') + 1];
      const published = /^127\.0\.0\.1:(\d+):5000$/.exec(args[args.indexOf('-p') + 1] || '');
      state.containers[name] = { port: published ? Number(published[1]) : null, image: args[args.length - 1] };
      if (published) {
        const server = http.createServer((req, res) => {
          res.writeHead(req.url === '/v2/' ? 200 : 404, { 'Content-Length': '0', Connection: 'close' });
          res.end();
        });
        server.listen(Number(published[1]), '127.0.0.1');
        server.unref();
        servers.set(name, server);
      }
      return ok('c0ffee\n');
    }
    const [image, file] = args.slice(-2);
    if (!(full(image) in state.images)) return failed(`Unable to find image '${image}' locally`);
    if (file === '/signed_mrenclave.txt') return ok(`${state.signed}\n`);
    if (file === '/securelock_packages.txt' && full(image) === 'etny-securelock:latest') return ok(state.packages);
    return failed(`cat: can't open '${file}': No such file or directory`);
  },
  build(state, args) {
    const file = args.includes('-f') ? args[args.indexOf('-f') + 1] : 'Dockerfile';
    const dockerfile = path.join(process.cwd(), file);
    if (!fs.existsSync(dockerfile)) return failed('failed to read dockerfile');
    state.contexts.push(listing(path.join(process.cwd(), 'src', 'serverless')));
    const tag = full(args[args.indexOf('-t') + 1]);
    state.builds.push({ file, tag, context: listing(process.cwd()), dockerfile: fs.readFileSync(dockerfile, 'utf8') });
    state.images[tag] = digestOf(`built ${tag} ${state.contexts.length}`);
    return ok();
  },
  tag(state, args) {
    const [source, target] = args.map(full);
    if (!(source in state.images)) return failed(`Error response from daemon: No such image: ${source}`);
    state.images[target] = state.images[source];
    return ok();
  },
  pull(state, args) {
    const ref = full(args[0]);
    if (!(ref in state.images)) state.images[ref] = digestOf(`pulled ${ref}`);
    return ok();
  },
  push(state, args) {
    const ref = full(args[0]);
    const host = ref.split('/')[0];
    const repository = ref.slice(host.length + 1).replace(/:[^/:]+$/, '');
    const serving = Object.values(state.containers).some((c) => c.port !== null && host === `127.0.0.1:${c.port}`);
    if (!(ref in state.images) || !serving) return failed(`An image does not exist locally with the tag: ${ref}`);
    state.pushed[`${host}/${repository}`] = digestOf(`manifest of ${state.images[ref]}`);
    return ok();
  },
  inspect(state, args) {
    const repository = args[0].replace(/:[^/:]+$/, '');
    const digest = state.pushed[repository];
    return ok(digest ? `${repository}@${digest}\n` : '\n');
  },
  cp(state, args) {
    const [source, dest] = args;
    const container = state.containers[source.split(':')[0]];
    if (!container) return failed(`Error response from daemon: No such container: ${source.split(':')[0]}`);
    const repositories = path.join(dest, 'docker', 'registry', 'v2', 'repositories');
    fs.mkdirSync(repositories, { recursive: true });
    for (const [reference, digest] of Object.entries(state.pushed)) {
      const [host, repository] = [reference.split('/')[0], reference.split('/').slice(1).join('/')];
      if (host !== `127.0.0.1:${container.port}`) continue;
      const link = path.join(repositories, repository, '_manifests', 'tags', 'latest', 'current', 'link');
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.writeFileSync(link, digest);
    }
    return ok();
  },
};

// What docker answers `args`, the state of the machine changed as it would.
function answer(args) {
  fs.appendFileSync(LOG, `${JSON.stringify(args)}\n`);
  const state = load();
  const line = args.join(' ');
  if (state.fails && new RegExp(state.fails).test(line)) return failed('the stand-in fails it');
  if (state.interrupt && new RegExp(state.interrupt.at).test(line)) {
    const { signal } = state.interrupt;
    state.interrupt = null;
    save(state);
    process.emit(signal);
  }
  const command = commands[args[0]];
  const result = command ? command(state, args.slice(1)) : failed(`the stand-in answers no docker ${args[0]}`);
  save(state);
  return result;
}

const realSpawnSync = childProcess.spawnSync;
const realExecFileSync = childProcess.execFileSync;

childProcess.spawnSync = (file, args = [], options = {}) => {
  if (file !== 'docker') return realSpawnSync(file, args, options);
  const r = answer(args);
  const captured = Array.isArray(options.stdio) && options.stdio[1] === 'pipe';
  const encode = (text) => (options.encoding && options.encoding !== 'buffer' ? text : Buffer.from(text));
  const stdout = captured ? encode(r.stdout) : null;
  const stderr = captured ? encode(r.stderr) : null;
  return { pid: 0, status: r.status, signal: null, stdout, stderr, output: [null, stdout, stderr] };
};

childProcess.execFileSync = (file, args = [], options = {}) => {
  if (file !== 'docker') return realExecFileSync(file, args, options);
  const r = answer(args);
  if (r.status !== 0) {
    throw Object.assign(new Error(`Command failed: docker ${args.join(' ')}`), { status: r.status, stdout: Buffer.from(r.stdout), stderr: Buffer.from(r.stderr) });
  }
  return Buffer.from(r.stdout);
};
