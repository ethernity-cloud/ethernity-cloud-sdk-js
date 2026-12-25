// The CID the stand-ins of publish_standins.js give a file or a tree: Qm and
// 44 characters of the SHA-256 of its bytes, a tree's taken over the paths
// and the bytes of its files in their order; stable for the same bytes.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const walk = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(dir, path.join(rel, e.name)) : [path.join(rel, e.name)]));

function cidOf(target) {
  const h = crypto.createHash('sha256');
  if (fs.statSync(target).isDirectory()) {
    for (const f of walk(target).sort()) h.update(f.replace(/\\/g, '/')).update(fs.readFileSync(path.join(target, f)));
  } else {
    h.update(fs.readFileSync(target));
  }
  return `Qm${h.digest('hex').slice(0, 44)}`;
}

module.exports = { cidOf };
