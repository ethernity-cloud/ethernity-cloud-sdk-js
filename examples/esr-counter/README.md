# esr-counter — Enclave State Registry end-to-end example (Nodenithy)

A minimal dApp that exercises the whole ESR path: encrypted state written by the
enclave, relayed and paid for by the node, pointed to on-chain, and read back on
the next run. The JavaScript twin of the Python SDK's `examples/esr-counter`.

Use it to verify an ESR deployment, or as the smallest working reference for
using `StateRegistry` in your own backend.

## What it does

```javascript
const { StateRegistry } = require('../ecld_state');

const state = new StateRegistry();
await state.commit('e2e-counter', (s) => ({ ...s, n: (s.n || 0) + 1 }));
```

Run `esrIncrement` twice: the counter advances and the on-chain version
increments. That is the proof state actually persisted and was read back — not
just that a call returned.

## Functions

| Function | Touches chain | Purpose |
|---|---|---|
| `esrSelftest()` | no | Wallet derives, CID matches a known IPFS vector, nonce readable |
| `esrAddress()` | no | The enclave's address — the namespace commits are filed under |
| `esrRead(key)` | no | Read state without writing |
| `esrIncrement(key)` | **yes** | Read-modify-write, commits on-chain |
| `esrIncrementOnce(nonce, key)` | **yes** | Exactly-once commit — a number that is not the next returns task code 36 (`ESR_NONCE_VIOLATION`, the text naming the next) and leaves state untouched |

Start with `esrSelftest`. It touches no chain, so if it fails the problem is the
enclave build; if only `esrIncrement` fails, the problem is the chain or the
operator.

## Try it locally first — free

`ecld-test` emulates ESR by default (no chain, no gas; state persists between
runs in `.ecld-esr-local.*.json`):

```sh
npx ecld-test 'esrSelftest()'
npx ecld-test 'esrIncrement()'        # run twice: n advances, version advances
npx ecld-test 'esrIncrementOnce(1)'   # run twice: second returns task code 36
```

## Running it on the network

```sh
cp .env.example .env
npx ecld-build          # bakes the ESR registry address in; fails if the network has none
npx ecld-publish        # asks for the wallet's key and a password; keeps the key encrypted in .env
npx ecld-run 'esrIncrement()'   # asks for that password
```

`ecld-publish` writes the key to `.env` as `ENC_PRIVATE_KEY`, encrypted under
the password, and `WALLET_ADDRESS`; it writes no `PRIVATE_KEY`. Without a
terminal, set `ECLD_PRIVATE_KEY` in the environment (with `ECLD_KEY_PASSWORD`
it is stored encrypted too), or `ECLD_KEY_PASSWORD` to decrypt the stored key.

**Nothing to fund**: the node that runs your task lands each record with the
row that carries it and pays the gas, so a published dApp is autonomous. `ECLD_ESR_ENABLE=true` is all the
configuration ESR needs — `ecld-build` resolves the canonical per-network
registry address itself (on Polygon Amoy the securelocks commit to
`0x1DC58496ed1cA66FD1E0b51fA28A9E7451970843`; `npx ecld-info network` prints
each network's).

The order's execution object (the SDK README, "The order's execution object")
carries `esr.expectedCommits`, the commits the dApp expects to relay per order
(`EXEC_ESR_EXPECTED_COMMITS` in `.env`, written by `ecld-init`; `ecld-run
--expected-commits <n>` overrides it): `esrIncrement` makes one commit per
run. With `ESR_ENABLED=true` the relays-per-hour default is `1 + expected
inputs` rows plus 10 commits per hour (`npx ecld-info execution` prints it);
the task price may be fractional:

```sh
npx ecld-run --task-price 2.5 --expected-commits 1 'esrIncrement()'
```

A commit is a record the securelock signs for the order and an encrypted state
object, which leave the securelock in the envelope of an output alone
(`{ack, code, data, esr: {wallet, commits, objects}}`, the SDK README, "The
saved state"): a session step's in the step's output, a plain task's in a save
envelope of its own as it is made. The trustedzone puts the state object as
`state.<cid>.enc`, and the PoX lands the record with the row that carries it.
A step cut by the trustedzone's `transfer` control leaves no record and is
replayed by the successor order, so `esrIncrement` may run twice for one
input; a save made on a state another order saved first is passed over by the
registry, and `esrIncrementOnce` saves once for one number: a save under the
number n is made where the key's version is n - 1.

Confirm a commit landed (free, read-only):

```sh
npx ecld-info esr state --enclave <wallet-from-esrAddress> --key e2e-counter
```

## State is enclave-private

Every function returns plain data because the client **cannot decrypt** the
state: it is encrypted with a key derived from the enclave identity. Anything
the caller should see must be returned explicitly — the payload decides what
leaves the enclave.

A client can still observe *metadata* (version, cid) for free via the runner:
`runner.esrVersion(...)`, and wait for a commit to land with
`runner.esrWaitForVersion(...)`.

## Caveat on testnet

The testnet enclave identity is reproducible by anyone who runs the published
image — there is no attestation. Treat testnet state as functional testing
only, and do not store real user data in it.
