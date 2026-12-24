// The Pynithy securelock's crypto copy against the trustedzone's: every
// function pynithy/build/securelock/src/etny_crypto.py shares with
// etny-pynithy's v3/build/trustedzone/src/etny_crypto.py is the same text as
// `git show <commit>:<path>` of the trustedzone (each line compared without
// its trailing white space), comment lines that hold a print call left out
// on both sides: the Python securelock carries none (its log confidentiality
// tests refuse them). The copy holds no function of its own but the ones
// listed, no function of it carries the trustedzone's statement form
// (`ecld-stmt-1`, spec reserved-prefixes.json), and its header states that
// the statement signer is the trustedzone's alone. The checkout of the
// trustedzone is ETNY_PYNITHY, else a directory of its name beside this
// repository or beside a directory above it. The Nodenithy securelock holds
// no copy of the trustedzone's crypto module.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
// The trustedzone commit the copy is compared with: etny-pynithy
// feature/matching.
const COPIES = [
  {
    trustedzone: 'etny-pynithy', env: 'ETNY_PYNITHY', commit: '4d5a525',
    source: 'v3/build/trustedzone/src/etny_crypto.py', copy: 'pynithy/build/securelock/src/etny_crypto.py',
    own: ['encrypt'],
    // encrypted_data_from_base64_json is the trustedzone's with its point
    // test replaced by the one of this repository's 6849eb8, which refuses a
    // coordinate outside [0, p) before the curve test (PQC-MIGRATION-PLAN.md
    // 10.1 F1 and 10.2 F3; the trustedzone's text holds the curve test alone).
    replaced: {
      encrypted_data_from_base64_json: [
        [
          "        # The coordinates come from an untrusted ciphertext tuple. tinyec's",
          '        # Point only warns when (x, y) is not on the curve and multiplies it',
          "        # anyway, and its scalar multiplication never uses the curve's b, so",
          '        # an off-curve point multiplied by the identity scalar would leak that',
          "        # scalar modulo the point's order through the AES-GCM tag oracle.",
          '        # Reject any point not on secp384r1; the curve has cofactor 1, so every',
          '        # on-curve point other than infinity has the full group order.',
          "        point = ec.Point(etny_crypto.curve, int(json_load['x'], 16),",
          "                         int(json_load['y'], 16))",
        ].join('\n'),
        [
          '        # The coordinates come from an untrusted ciphertext tuple, which the',
          "        # securelock reads from the node's object store. tinyec's Point only",
          '        # warns when (x, y) is not on the curve and multiplies it anyway, so',
          '        # the point is refused before decrypt_ecc multiplies it by the',
          "        # identity scalar unless both coordinates lie in [0, p) (tinyec's",
          '        # on_curve reads them modulo p) and (x, y) is on secp384r1. The curve',
          '        # has cofactor 1, so every on-curve point other than infinity has the',
          '        # full group order; an affine (x, y) pair has no encoding of infinity.',
          "        x = int(json_load['x'], 16)",
          "        y = int(json_load['y'], 16)",
          '        p = etny_crypto.curve.field.p',
          '        if not (0 <= x < p and 0 <= y < p):',
          '            raise ValueError("ECIES public point rejected: not on secp384r1")',
          '        point = ec.Point(etny_crypto.curve, x, y)',
        ].join('\n'),
      ],
    },
  }
];

const checkoutOf = ({ trustedzone, env }) => {
  const candidates = [];
  if (process.env[env]) candidates.push(path.resolve(process.env[env]));
  for (let dir = ROOT; ; dir = path.dirname(dir)) {
    candidates.push(path.join(path.dirname(dir), trustedzone));
    if (path.dirname(dir) === dir) break;
  }
  return candidates.find((c) => fs.existsSync(path.join(c, '.git'))) || null;
};

const shown = (checkout, commit, file) => {
  try {
    return execFileSync('git', ['-C', checkout, 'show', `${commit}:${file}`],
      { maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
  } catch (e) {
    return null;
  }
};

// The methods of a Python module's class by name, each its lines from its
// decorator or declaration to the end of its body, trailing white space
// removed, ending before the next member or the class's end.
function functionsOf(text) {
  const lines = text.split('\n').map((l) => l.replace(/[ \t]+$/, ''));
  const found = {};
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^    def (\w+)\(/.exec(lines[i]);
    if (!m) continue;
    const start = i > 0 && lines[i - 1] === '    @staticmethod' ? i - 1 : i;
    let j = i + 1;
    while (j < lines.length && !/^    (@|def )/.test(lines[j]) && !(lines[j] && !lines[j].startsWith(' '))) j += 1;
    found[m[1]] = lines.slice(start, j).join('\n').replace(/\n+$/, '');
    i = j - 1;
  }
  return found;
}

for (const entry of COPIES) {
  test(`${entry.copy}: every function it shares with ${entry.trustedzone} ${entry.commit} is the trustedzone's`, (t) => {
    const checkout = checkoutOf(entry);
    if (checkout === null) {
      t.skip(`no ${entry.trustedzone} checkout found (set ${entry.env})`);
      return;
    }
    const source = shown(checkout, entry.commit, entry.source);
    assert.ok(source !== null, `${checkout} holds no ${entry.commit}:${entry.source}`);
    const commentedLog = /^\s*#\s*print\(/;
    const code = (text) => text.split('\n').filter((line) => !commentedLog.test(line)).join('\n');
    const theirs = functionsOf(code(source));
    const ours = functionsOf(code(fs.readFileSync(path.join(ROOT, entry.copy), 'utf8')));
    const shared = Object.keys(ours).filter((name) => Object.hasOwn(theirs, name));
    assert.ok(shared.length > 10, `${shared.length} shared functions`);
    for (const name of shared) {
      const replaced = (entry.replaced || {})[name];
      if (replaced) {
        assert.ok(theirs[name].includes(replaced[0]), `${entry.trustedzone} ${name} holds the replaced lines`);
        assert.equal(ours[name], theirs[name].replace(replaced[0], replaced[1]), `${entry.copy} ${name}`);
      } else {
        assert.equal(ours[name], theirs[name], `${entry.copy} ${name}`);
      }
    }
    assert.deepEqual(Object.keys(ours).filter((name) => !Object.hasOwn(theirs, name)).sort(), entry.own);
  });

  test(`${entry.copy} holds no statement signer and its header says so`, () => {
    const text = fs.readFileSync(path.join(ROOT, entry.copy), 'utf8');
    for (const [name, body] of Object.entries(functionsOf(text))) {
      assert.ok(!body.includes('ecld-stmt-1'), `${entry.copy} ${name}`);
    }
    const header = text.slice(0, text.search(/^from __future__/m));
    assert.ok(header.includes('statement signer') && header.includes('"ecld-stmt-1"')
      && header.includes('not in this copy'), entry.copy);
  });
}
