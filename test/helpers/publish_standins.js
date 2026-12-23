// Preloaded with NODE_OPTIONS --require into nodenithy/run.js and every node
// child it starts (image_registry.js, public_key_service.js): docker, the
// chain, IPFS, the members' REST and the extraction service stood in for,
// the folders and the files real. Nothing reaches a network or a container.
//
//   ECLD_STANDIN_SDK       the package copy the run is of
//   ECLD_STANDIN_CHAIN     the stand-in chain's state (standin_chain.js)
//   ECLD_STANDIN_SCENARIO  what docker answers: { measured: {service: hex},
//                          signed: {service: hex}, digests: {repository:
//                          digest}, harvest: {output, status|null},
//                          unpinned: [cid], service: {publicKey, suite2Key} }
//   ECLD_STANDIN_LOG       one line a step: a docker command, a harvest, an
//                          IPFS action, a pin asked
'use strict';

const childProcess = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const SDK = process.env.ECLD_STANDIN_SDK;
const scenario = JSON.parse(fs.readFileSync(process.env.ECLD_STANDIN_SCENARIO, 'utf8'));
const log = (line) => fs.appendFileSync(process.env.ECLD_STANDIN_LOG, `${line}\n`);
const { ethers } = require(path.join(SDK, 'node_modules', 'ethers'));
require(path.join(__dirname, 'standin_chain.js')).install(ethers, process.env.ECLD_STANDIN_CHAIN);

// A CID of the bytes of a file or a tree: Qm and 44 characters of their
// SHA-256, stable for the same bytes.
const walk = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]));
const cidOf = (target) => {
  const h = crypto.createHash('sha256');
  if (fs.statSync(target).isDirectory()) {
    for (const f of walk(target).sort()) h.update(f.replace(/\\/g, '/')).update(fs.readFileSync(path.join(target, f)));
  } else {
    h.update(fs.readFileSync(target));
  }
  return `Qm${h.digest('hex').slice(0, 44)}`;
};

const { execSync, execFileSync } = childProcess;
childProcess.execSync = (command, options = {}) => {
  const text = String(command);
  if (/node .*(image_registry|public_key_service)\.js/.test(text)) return execSync(command, options);
  let m = /SCONE_HASH=1 (\S+)$/.exec(text);
  if (m) { log(`measure ${m[1]}`); return Buffer.from(`${scenario.measured[m[1]]}\n`); }
  m = /--entrypoint cat (\S+) \/signed_mrenclave\.txt$/.exec(text);
  if (m) return Buffer.from(`${(scenario.signed || {})[m[1]] || scenario.measured[m[1]]}\n`);
  if (/^docker image inspect /.test(text)) return Buffer.from('SCONE_HEAP=512M\n');
  m = /^docker inspect (\S+) --format/.exec(text);
  if (m) return Buffer.from(`${m[1]}@${scenario.digests[m[1].split('/').pop()]}\n`);
  if (/^docker pull |^docker-compose -f docker-compose\.yml pull$/.test(text)) { log(text); return Buffer.from(''); }
  throw new Error(`the stand-ins answer no command ${text}`);
};
childProcess.execFileSync = (file, args = [], options = {}) => {
  if (file === 'docker') { log(`docker ${args.join(' ')}`); return Buffer.from(''); }
  if (!/ipfs\.mjs$/.test(String(args[0]))) return execFileSync(file, args, options);
  const at = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const action = at('--action');
  if (action === 'pinned') {
    log(`pinned? ${at('--hhash')} on ${at('--host')}`);
    return Buffer.from(`${!(scenario.unpinned || []).includes(at('--hhash'))}\n`);
  }
  const target = at('--folderPath') || at('--filePath');
  const cid = cidOf(target);
  log(`ipfs ${action} ${at('--folderPath') ? 'tree' : 'compose'} ${cid}`);
  if (action === 'upload') fs.writeFileSync(at('--folderPath') ? 'IPFS_HASH.ipfs' : 'IPFS_DOCKER_COMPOSE_HASH.ipfs', cid);
  return Buffer.from(`${cid}\n`);
};
childProcess.spawn = (command, args) => {
  if (command !== 'docker-compose') throw new Error(`the stand-ins start no ${command}`);
  log(`harvest ${args.join(' ')}`);
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => setImmediate(() => child.emit('close', null));
  setImmediate(() => {
    child.stdout.emit('data', Buffer.from(scenario.harvest.output));
    if (scenario.harvest.status !== null) child.emit('close', scenario.harvest.status);
  });
  return child;
};

const { LocalKubo } = require(path.join(SDK, 'localKubo.js'));
Object.assign(LocalKubo.prototype, {
  async start() { this.apiUrl = 'http://127.0.0.1:1'; },
  async peerMultiaddr() { return '/p2p/QmbohHhXrfkpnzg7uGQ1LHRA1jXD6K12PWTkpiRGXUmPa1'; },
  async provide(cid) { log(`provide ${cid}`); },
  release() { log(`release serving ${this.serving}`); },
});
const { LocalRegistry } = require(path.join(SDK, 'localRegistry.js'));
Object.assign(LocalRegistry.prototype, { async start() { this.host = '127.0.0.1:2'; }, stop() {} });

const axios = require(path.join(SDK, 'node_modules', 'axios'));
axios.get = async (url) => {
  if (/\/validator\/identity$/.test(url)) return { data: { address: '0x0000000000000000000000000000000000000001' } };
  if (/\/api\/checkHash\//.test(url)) return { data: scenario.service };
  throw new Error(`the stand-ins answer no GET ${url}`);
};
axios.post = async (url) => {
  if (/\/api\/v0\/add\?cid-version=1/.test(url)) return { data: { Hash: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' } };
  throw new Error(`the stand-ins answer no POST ${url}`);
};
