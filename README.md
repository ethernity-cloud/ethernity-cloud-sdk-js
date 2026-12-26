
# Ethernity Cloud SDK JS

This project provides a set of tools and scripts to work with the Ethernity Cloud SDK in a JavaScript environment.

## Table of Contents

- [Installation](#installation)
- [Usage](#usage)
  - [Scripts](#scripts)
- [Project Structure](#project-structure)
- [Contributing](#contributing)
- [License](#license)

## Installation

To install the package and its dependencies into your project, run in the
project's directory:

```sh
npm install @ethernity-cloud/sdk-js
```

The package runs no script at its install and writes nothing into your
project's `package.json`.

## Usage

The package installs its commands as the binaries of `node_modules/.bin`,
run with `npx` from the project's directory: `npx ecld-init`,
`npx ecld-build`, `npx ecld-publish`, `npx ecld-test`, `npx ecld-run` and
`npx ecld-info`. Each, asked for `--help` or `-h`, prints its use and does
nothing else.

## Pre-requisites
The sdk requires the following to be installed on your system:
- Node.js v20.04 or higher
- npm
- docker (daemon running in the background for build and publish scripts)


## Operating System compatibility
The sdk has been tested on the following operating systems:
- MacOS
- Ubuntu 20.04
- Windows 10

## Blockchain compatibility
This release builds and publishes for the PoX 2.0 networks alone, the rows
of one table (`networks.js`) that `ecld-init`, `ecld-build`, `ecld-publish`
and `ecld-info` read. A project of any other network, a mainnet among them,
is built and published with the 1.x line:
`npm install "@ethernity-cloud/sdk-js@<2"`.

- Bloxberg:
    - Testnet - its PoX 2.0 is deployed. CAS-attested: the securelock is
      provisioned by the ethernity-cas validator set. `ecld-publish`
      registers the image in the image registry (ECImageRegistryV4,
      `0xB7542D799ACcC15b9d30254213C5FCB785402EBD`) before anything discloses
      its name, which makes the name the publishing wallet's; then registers
      the securelock session on-chain in the SessionRegistry
      (`0xD072e75294549d4b0b418B72fFe08Edc659896c4`, rules of form 2), which
      takes it only from that wallet, resolves a CAS from the
      ValidatorRegistry (`0xb45C727484870C93Df477f1C6e93F6449f3ad76A`, or
      `ECLD_CAS_ADDR=host:port`) for the compose and the certificate
      harvest, takes the trustedzone session name from the image registry,
      and links the session to the published image. Its PoX is
      `0x692De5b4AB4f782a97CCBf795903824710D4DB71` and its state registry
      `0x375C4812Da3E13eE62F09bf3B12AB6067DbD238e`; the bundled trustedzone
      is `etny-nodenithy-testnet-pox20` (`etny-pynithy-testnet-pox20` for a
      Pynithy dApp), pulled by the tag `bloxberg_testnet_pox20`. `ecld-build`
      signs the securelock `--production`. The certificate is harvested on
      an SGX host or, without one, extracted by publickey.ethernity.cloud
      (see "How the image reaches the network").
    - Testnet Unsafe - the unsafe network beside the testnet (see below).
- Polygon: Amoy Testnet, and Amoy Testnet Unsafe beside it.
- IoTeX: Testnet.
- Ethereum: Sepolia, and Sepolia Unsafe beside it.
- LitVM: LiteForge, and LiteForge Unsafe beside it.

`ecld-init` offers every row. A row whose PoX 2.0 is not deployed holds no
address yet, and `ecld-build` and `ecld-publish` refuse it before anything
else (`This release holds no PoX 2.0 contract of <network>.`). On a row that
holds them, both first read the PoX once: `VERSION()` has to answer `2.0`,
`imageRegistryAddress()` the row's image registry and, with saved state on,
`stateRegistryAddress()` the row's state registry. Every session of a
securelock admits a production enclave alone: its template tolerates
`[hyperthreading, outdated-tcb, software-hardening-needed]`, ignores every
Intel advisory (`["*"]`) and is registered with `debugAllowed` false.

### The testnets and their unsafe networks
A network that is no twin runs your securelock in an enclave attested
through that chain's ethernity-cas validator set, on nodes whose platform the
CAS can attest (DCAP); its securelock bakes the network type `testnet_cas`.
Each of `Bloxberg Testnet`, `Polygon Amoy Testnet`, `Ethereum Sepolia` and
`LitVM LiteForge` has an unsafe network beside it, `Bloxberg Testnet Unsafe`
(`Bloxberg_Testnet_Unsafe`), `Polygon Amoy Testnet Unsafe`
(`Polygon_Amoy_Testnet_Unsafe`), `Ethereum Sepolia Unsafe`
(`Ethereum_Sepolia_Unsafe`) and `LitVM LiteForge Unsafe`
(`LitVM_LiteForge_Unsafe`): the same chain, for hardware SGX platforms the
CAS cannot attest (EPID-only, SGX1), with no address of its own until its
contracts are deployed. No CAS and no LAS: the enclaves are debug-signed and
sign their own certificates from their measurement (network type `testnet`),
so a result proves which image ran but not that an enclave ran it. You choose
an unsafe network by name in `ecld-init`, and the runner runs an `-unsafe`
trustedzone on nothing else, so a dApp that runs without a CAS always says so
in the network it names. A dApp publishes one securelock per network from two
project directories with the same project name: the unsafe one is registered
as `<project>-unsafe` and runs on the trustedzone of its row's name with
`-unsafe` after it (`etny-<nodenithy|pynithy>-testnet-pox20-unsafe`, and so
on). Both dApp types build for both networks. No mainnet is a row. The certificate a
securelock signs for itself records its MR_ENCLAVE in the extension
`1.3.6.1.4.1.99999.1` (not critical, the 64 hex digits as ASCII), as the
`-unsafe` trustedzones' certificates do; the Nodenithy securelock's does from
2.0.0-beta.3 on (1.10.1 on the PoX 1.0 line), so a Nodenithy dApp built with
an earlier release carries a certificate without it until it is built again.

### Pynithy dApps
The Pynithy securelock is `ethernity-cloud-sdk-py`'s, built in the steps its
build takes: `pynithy/build/securelock` is that SDK's securelock tree at its
commit `6c1edf0` (see "The pynithy mirror" below), a SCONE 6.0.7 Python 3.14
enclave your backend is frozen into. The securelock's own packages are the
46 its `requirements.txt` pins, each by version and SHA-256, installed from
wheels alone. `src/serverless/requirements.txt` lists the Python packages
your backend imports; the image installs them after the securelock's, with
pip from that list, only where the file stands (a project without one
installs none), and then imports `src/serverless/backend.py`, so a package
the backend needs that no list installs ends the build there.
`src/serverless/Dockerfile.serverless` adds system packages to the
securelock base image (`FROM etny-securelock-base`): the image it builds,
`etny-securelock-serverless`, is the one the enclave's interpreter is taken
from and the securelock's signing and final stages start from; without the
file that image is the base. A directory named `__pycache__` in `src/serverless` is
not baked. `ECLD_MEMORY_TO_ALLOCATE` (the environment or `.env`) sets the
enclave heap on both roads (default `1024M`); the `MEMORY_TO_ALLOCATE` a
build writes into `.env` is its record, and no input of the next build. A
Nodenithy securelock built with a
heap under `1024M` (`ECLD_MEMORY_TO_ALLOCATE=256M`, for nodes with little
memory) runs node with `--jitless`, since V8's JIT reserves a 512 MB code
range that fits no smaller heap; the backend's JavaScript then runs
interpreted, about ten times slower in its crypto. The default `1024M` keeps
the JIT. `ECLD_NODE_JITLESS=0` or `1` overrides the choice.

### Scripts

- **Initialize**: To initialize the project, run:
  ```sh
  npx ecld-init
  ```
  at this step, all the initial configurations will be set up and the project will be ready to be built, published and run.
  Run again in a project, it keeps what stands: each file of the Hello World
  template (`src/`, `public/`) is written only where no file stands, and
  each is listed as `written` or `kept`; `VERSION` is written where none
  stands, as `v1`, and kept where one does (`VERSION <n> kept: ecld-build
  counts on from it`), since it names the securelock's session: a project's
  first build counts `v1` on to `2`. On a network that holds an image
  registry `ecld-init` reads the owner of the project's image name, and a
  name another wallet owns, or an owner that cannot be read, ends it with
  status 1 after the sentence that says so.
  Its last step is the order's execution object (see "The order's execution
  object" below): a yes/no question, "no" writing the defaults, "yes" asking
  each key; every key is written to `.env` as `EXEC_*`, and every other `.env`
  line that sets an `EXEC_*` variable is removed. For an unattended run
  set the same keys with the `ECLD_` prefix (`ECLD_EXEC_MODE`,
  `ECLD_EXEC_DURATION_HOURS`, ...): any one set skips the questions, the set
  keys are taken and the rest default; an `ECLD_EXEC_*` variable that is not
  one of them ends the init with its name and the list of the keys.

- **Build**: To build the project, run:
  ```sh
  npx ecld-build
  ```
    the project will be built and the docker repository output will be stored in the `registry/` directory. This is the stage where the backend functions are added to the secure images.
  Everything in `src/serverless` is published with the enclave image and
  readable by anyone, so the build stops, before it copies or builds
  anything, when the directory holds a file named `.env` or `.env.<anything>`
  at any depth, and names each such file; a secret belongs in the task's
  payload or input, which are encrypted for the enclave.
  The build, of a Nodenithy and of a Pynithy project alike, then reads
  `src/serverless` depth first without following a link, a Pynithy build
  leaving out every directory named `__pycache__` (neither listed, baked nor
  copied), and stops, naming each, at an entry the enclave's image
  cannot hold (neither a regular file, a directory nor a symbolic link; more
  than 64 names below the enclave's root; a path in the enclave of 4,096
  bytes or more; a line break in a path or a link's target), and at a
  `.env*`, `*.pem`, `*.key`, `*.p12` or `id_*` file (the name read in lower
  case) and a link that leads out of `src/serverless`, unless `ECLD_BAKE`
  (the environment or `.env`) names it: paths under `src/serverless`, commas
  between them. A name `ECLD_BAKE` holds that is no such file stops it too,
  and `ECLD_BAKE` takes nothing of the `.env` refusal back. The build says
  each empty directory, which the image does not hold, prints every file and
  link it bakes, and copies `src/serverless` into its context with each link
  kept as a link.
  A Nodenithy securelock's image installs the securelock's packages with `npm ci`
  from the lock file the SDK ships
  (`nodenithy/build/securelock/src/package-lock.json`), on `node:22-alpine`
  named by its digest. Where `src/serverless` holds a `package.json` it
  installs the dApp's packages there the same way, from the
  `package-lock.json` beside it, its `devDependencies` left out; a
  `package.json` with no `package-lock.json` beside it stops the build before
  docker runs. The image's build then loads `src/serverless/backend.js` with
  those packages, as the securelock loads it, so a module the backend
  requires that the image does not hold stops the build there, and the build
  prints the packages the enclave's root holds, each with its version. The
  enclave's signing key is made in a stage of the image's build of its own,
  and no layer of the published image holds it.
  The build first checks the network against its PoX (see "Blockchain
  compatibility") and takes everything of the network from its row: the
  trustedzone it bundles, written into `.env` as `TRUSTED_ZONE_IMAGE` at
  every build, and with saved state on the row's state registry alone.
  A build, of a Nodenithy and of a Pynithy project alike, works with docker
  objects of its own and touches no other container or image of the
  machine: it pushes the images of the tree to a registry of its own,
  `ecld-build-<project>-registry` (registry:2 by its digest, on `127.0.0.1`
  at a port free there, its storage a volume of its own), reads a file of an
  image in a container named `ecld-build-<project>-read`, and copies the
  registry's storage out as `registry/`. That registry, with its volume and
  the tags of its address, and the copy of `src/serverless` in the build's
  context (on the Pynithy road the whole staged directory below) are
  removed when the build ends, however it ends: a good end, a docker
  command that fails (the build ends with status 1 and names the command
  and its exit status), an interrupt, end or hang-up signal. Every docker
  command of the build runs from an argument list, without a shell. The
  images it pulls are the trustedzone by the row's tag and, on every network
  but an `-unsafe` one, the SCONE 6.0.7 LAS by its digest.
  The build also records in `.env` the securelock it pushed:
  `SECURELOCK_IMAGE_DIGEST`, the digest of the pushed image manifest, and
  `MRENCLAVE_SECURELOCK_SIGNED`, the enclave measurement it was signed with;
  the trustedzone it bundled: `TRUSTEDZONE_IMAGE_REF` (the tag it was pulled
  by), `TRUSTEDZONE_IMAGE_DIGEST` and `MRENCLAVE_TRUSTEDZONE_SIGNED`; the LAS
  it pushed: `LAS_IMAGE_DIGEST` (empty on an `-unsafe` network, whose tree
  holds no LAS); and, last, its target: `BUILD_NETWORK`, `BUILD_TEMPLATE`
  (the `SERVICE_TYPE`) and `BUILD_STATE_REGISTRY`. `ecld-build` clears the
  seven records of the trustedzone, the LAS and the target at its start, so
  a build that stopped records no target. `ecld-publish` checks the
  `registry/` tree against the records, and refuses a build of another
  network or template than the project is set to.
  A Pynithy build stages its context in the package's
  `pynithy/build/staged`, made anew at each build of the files
  `ethernity-cloud-sdk-py`'s build stages (`Dockerfile.base.tpl`,
  `Dockerfile.tpl`, `requirements.txt`, the three build scripts,
  `fixed-start/`, `src/` with `securelock.py.tmpl` under `template/`) and of
  `src/serverless`, and writes no file of `pynithy/build/securelock`. A
  package without `pynithy/build/securelock/src/get_sgx_report.so` stops it
  before docker runs. In the staged directory it builds, in the Python
  SDK's order, `etny-securelock-base:latest` (the SCONE Python base by its
  digest), `etny-securelock-serverless:latest`
  (`src/serverless/Dockerfile.serverless` where the project holds one, else
  a tag of the base) and `etny-securelock:latest`, the three images it
  builds and leaves in the machine's store beside the trustedzone and the
  LAS it pulls, prints the packages the enclave's site-packages holds as
  pip resolved them, and then pulls the trustedzone. The enclave's signing
  key is made in a stage of its own, `signing-key`, and read in the signing
  stage alone. The build reads no Python: with saved state on it prints
  once `This command does not read Python: it lists no function of
  src/serverless/backend.py and checks no payload. With saved state on, the
  securelock takes one call of a function of that file, or of the SDK's
  result and read calls, with literal values.` and checks no payload.

- **Publish**: To publish the project, run:
  ```sh
  npx ecld-publish
  ```
  Required after build, to build and integrate the secure certificates that will be used during executions and to register the project to the Ethernity Cloud Image Register.
  Before its first send the publish, of a Nodenithy and of a Pynithy build
  alike (`pynithy/run.js` makes the steps of `nodenithy/run.js`), checks, in
  this order, and ends with nothing sent at the first that fails: the
  network against its PoX; the
  key; the fee (`DEVELOPER_FEE`, at most the registry's `maximumFee()`); the
  wallet's balance, which has to cover the publish's 4,000,000 gas at the fee
  ceiling (on the bloxberg testnet 8,000,000,000,000 wei); the name's owner;
  the build's records (the securelock's, the trustedzone's, the LAS's on a
  network that is not `-unsafe`, and its target);
  whether the registry is seeding; `ECLD_EPC_MIB`; the session name; the
  bundled trustedzone (the tree serves the recorded digest, it measures what
  it is signed with and the build recorded, and its network admits that
  measurement: listed by the rules of its session, on a twin recorded by the
  newest certificate of its name); the LAS, on a network that is not
  `-unsafe` (the tree serves the recorded `LAS_IMAGE_DIGEST`); that the
  session name's latest version holds no other body; and that the registry
  holds suite-2 key sets. With
  saved state on and an image the registry does not hold yet, it then says
  that a new version starts with empty saved state (its enclave is a new
  identity with a state wallet of its own), reads `keyCount` of the state
  wallet of the version before (`ESR_WALLET_ADDRESS` in `.env`, which each
  publish records from the first line of its harvest that ends in
  `ESR_WALLET_ADDRESS: 0x` and 40 hex digits, whatever stands before the
  name: the Python securelock's log writes its time and level there)
  in the row's state registry, and says the count: those keys stay readable
  by that version alone. Where it is above 0 it asks on a terminal whether
  to publish with empty saved state, and an answer other than `y` or `yes`
  ends the publish with nothing registered (status 1); without a terminal it
  goes on, and a read that fails ends it. Then,
  in this order: `registerImage` with the reward address `REWARD_ADDRESS`
  names (set where it differs); the EPC need; the upload; the session's
  registration; the members' record of the session's key set, awaited up to
  1,800 s with a line a minute; the harvest; `setImageKeySet`, read back
  until it is the value written and held to the readers' checks; the wait
  until the network's IPFS node holds the tree and the compose pinned
  (`pin/ls` every 30 s up to 3,600 s, on `https://ipfs.ethernity.cloud` with
  `IPFS_TOKEN` where the publish runs its own IPFS node, on your own API
  otherwise); `setImageCert`, the PEM block alone; `linkImage`. A read made
  directly after a mined send that answers the state before it (the reward
  address, the EPC write, the session's registration) is made again every
  15 s for 600 s. A publish that stopped is run again and goes on: each step
  that stands on chain is passed over, and an image already certified goes
  on to its link. The tree is never written after the build. A send on a
  legacy row carries the row's gas price; on an EIP-1559 row the latest
  block's base fee and a tenth of it plus the row's priority fee, never
  above `ECLD_MAX_FEE_PER_GAS` (whole gwei) or the row's ceiling.
  The publish first reads whether the network's image registry is seeding
  the owners of its securelock names (ECImageRegistryV4's `seedingOpen()`):
  such a registry refuses every securelock registration with `SeedingOpen()`
  until its owner closes seeding, so the publish stops there, naming
  `SeedingOpen()`, before anything is started; it stops too when the
  registry's answer cannot be read.
  `ECLD_EPC_MIB` (the environment or `.env`) is the EPC your securelock's
  work needs, in MiB, a whole number of 1 to 4,194,240; the publish stops at
  its start on any other value. Rounded up to units of 64 MiB, a need above
  one unit is recorded with the image on ECImageRegistryV4
  (`setImageEpcUnits`), once, after the image's registration and before its
  certificate, and every runner's request for the image states at least that
  need. A need of one unit (64 MiB, or the setting left out) records none. The
  record is written once: a publish of an image whose recorded need equals
  the setting leaves it, and one whose recorded need differs stops, naming
  both.
  The securelock's suite-2 key set (pox-smart-contract-litvm
  `spec/key-set.json`): the securelock prints `SUITE2_KEY:0051:` and its
  1,665-byte public key in hex where it prints its certificate, and the
  publish reads that line from the same output (or from the extraction
  service's answer, its member `suite2Key`; the certificate is its member
  `publicKey`). On a CAS-attested network it stops before anything is
  registered when the session name is not 1 to 247 bytes or holds a `/` (the
  members record a key set under `<session>/keyset/2`), waits for the
  members' record of the session's key set, builds the value at the record's
  version and requires its SHA-256 to be the record's key; on an `-unsafe`
  network it builds the value at keyVersion 1 and reads no record. On both it
  stops before the certificate when the output holds no such line, a line of
  another form or two different keys, and when the key fails the value's
  checks, and it writes the key set with `setImageKeySet` after the image's
  registration and before its certificate (a value already held is kept
  where it is the same and stops the publish where it is another). A network
  that is neither has no securelock of its own: its image would sign its own
  certificate, and such an image gets no key set and no certificate.
  The local harvest runs `docker-compose run --rm --name
  ecld-harvest-<project> etny-securelock`, the container removed before and
  after, and reads its output as it comes; it ends once the output holds the
  certificate and the key's line, or after 900 s. A harvest refused because
  the members do not hold the session yet is tried again inside the
  members' bound; any other failure ends the publish with the output's last
  lines. The extraction service is used on an `-unsafe` network alone, where
  the machine has no SGX device (the publish says `This machine has no
  /dev/sgx_enclave: the securelock's certificate cannot be harvested
  here.`): asked on a terminal (`ECLD_ASSUME_YES` of `1`, `true` or `yes`, in
  any case, answers yes; any other text is no), used without a question
  where `ECLD_REMOTE_CERT_EXTRACTION=always`, and not used where
  `ECLD_REMOTE_CERT_EXTRACTION=never`, which ends the publish with status 1;
  without a terminal the question cannot be asked and the publish ends with
  status 2, and an answer of no ends it with status 1.
  The publish measures the securelock out of the project's own `registry/`
  tree, served by a registry container of its own (`ecld-registry-<project>`,
  registry:2 by its digest, on a loopback port chosen free) and not out of
  the machine's `localhost:5000` registry, which holds whatever was pushed
  there last. It refuses to publish when the tree's securelock is not the one
  the build recorded, and when `.env` carries no record (a build by an older
  SDK): run `ecld-build` again. The published compose keeps `localhost:5000`.
  Both composes run the trustedzone with the heap its image is signed with:
  on the Nodenithy road the `SCONE_HEAP` of the bundled image, on the
  Pynithy road `512M` (`TRUSTEDZONE_HEAP` of `pynithy/run.js`); a
  trustedzone that measures otherwise under the local compose than the
  build recorded ends the publish.
  This registry container is removed when the publish ends, however it ends;
  so is the IPFS node below, unless the publish ends with the image registered
  and its certificate not yet on chain, when the node is kept running.
  `DEVELOPER_FEE` in `.env` is your fee as the image's publisher, in percent of
  each task's base price (the node's price): the network adds it to what the
  dApp user pays and pays it to the image's reward address when the task is
  validated. The registry takes at most its `maximumFee()` (15), which the
  publish reads before anything is started: unset or empty, the fee is asked
  on a terminal (an empty answer is 0, an answer that is no whole number from
  0 to the bound is asked again) and is 0 without one; set to anything else
  than such a number, it ends the publish. The fee is fixed once the image is
  registered. The reward address is the publishing wallet
  unless `REWARD_ADDRESS` names another one; the image's owner can change it
  later with the registry's `changeImageRewardAddress`.

  ecld-publish keeps the publishing wallet's key in `.env` encrypted and never
  writes it in plain text. A publish on a terminal with no key asks whether
  you have a wallet, then for its private key and for a password (twice), and
  writes the key encrypted under that password as `ENC_PRIVATE_KEY`, with the wallet's
  address as `WALLET_ADDRESS`; a later publish asks for the password (again
  after a wrong one). `ENC_PRIVATE_KEY` is the form ethernity-cloud-sdk-py
  keeps in `.config.json`: base64 of a 16-byte salt, a 16-byte IV and the key
  encrypted with AES-256-CBC (PKCS#7 padding) under PBKDF2-HMAC-SHA256 of the
  password (100000 iterations), so either SDK decrypts the other's. The
  password is read without echo. For a publish without a terminal (a script,
  CI) set the environment variable `ECLD_PRIVATE_KEY`, which is used before
  any other source and, with `ECLD_KEY_PASSWORD` also set, is written as
  `ENC_PRIVATE_KEY` and `WALLET_ADDRESS`; `ECLD_KEY_PASSWORD` alone decrypts
  the stored key. Both are read from the environment, not from `.env`. A
  publish without a terminal that has neither a key nor the password of the
  stored one exits 2 before it reaches the chain. `PRIVATE_KEY` of the
  environment or of `.env` is used as given, after `ECLD_PRIVATE_KEY` and
  before `ENC_PRIVATE_KEY`, where it is a private key: 64 hex digits, with or
  without `0x` before them, of a secp256k1 scalar. Any other value that is
  set ends the publish with status 2 and one sentence that names
  `PRIVATE_KEY` and that form and holds nothing of the value; an empty one is
  one that is not set. ecld-publish writes no `PRIVATE_KEY` line, and
  when it reads one from `.env` it prints that the key is stored there in
  plain text: remove the line and publish again to store it encrypted. With
  a forgotten password, remove `ENC_PRIVATE_KEY` and `WALLET_ADDRESS` from
  `.env` and publish again to enter the key. The publish hands the key to
  `nodenithy/run.js` or `pynithy/run.js` in its environment as `PRIVATE_KEY`.

  How the image reaches the network: leave `IPFS_ENDPOINT` in `.env` empty
  unless it names an IPFS API of your own (`IPFS_TOKEN` is the Authorization
  header value that API takes, when it takes one); the public API
  `ipfs.ethernity.cloud` takes no adds or pins without a writer token. With
  no API of your own the publish runs its own IPFS node in docker
  (`ipfs/kubo` by its digest, or the image `ECLD_KUBO_IMAGE` names), adds the
  image and its compose there and peers it with the
  network's bootnode, which pins every registered image. The publish
  registers the image from your wallet first (`registerImage`, with your
  node's address), has the certificate extracted (on your SGX host, or on an
  `-unsafe` network by publickey.ethernity.cloud, which fetches the image
  from your node or the bootnode and reports its progress), waits until the
  network's IPFS node holds the tree and the compose pinned, and writes the
  certificate from the same wallet (`setImageCert`); a wait that passes its
  3,600 s ends the publish, which goes on from there when it is run again.
  Keep the publish running until it prints the registration:
  your node is the image's first source, and the registration names its peer
  id. A publish that ends between the registration and the certificate (an
  extraction that failed, a bootnode pin that timed out, Ctrl+C) leaves its
  IPFS node running, the docker container `ecld-kubo-<project>`, so the
  registered image stays fetchable from the peer id on chain; the next publish
  of the project takes that node over (starting it again when a restart of
  docker stopped it), finds the image registered and goes on to the
  certificate, and keeps the node in turn should it end before the
  certificate. `docker rm -f -v ecld-kubo-<project>` stops it and removes its
  IPFS repo; a new node has a
  new peer id, which matches nothing on chain, so the image then needs a new
  build. `ECLD_KUBO_SWARM_PORT` (default 4001) is the port your node
  listens on when it is free; when another container holds it published, the
  node runs without it and is reached over the connection it opens to the
  bootnode. The publish waits up to three minutes for the extraction
  service to queue the image from the chain event before posting the hash
  itself. A publish asked for `--help` prints its use and writes nothing; an
  interrupt, end or hang-up signal ends it as it ends its run, the
  containers stopped.

- **Test (local, no chain)**: To run your backend locally with the enclave's own
  executor — no SGX, no gas, instant — run:
  ```sh
  npx ecld-test 'hello("World")'
  npx ecld-test --file payload.js
  npx ecld-test --input data.json 'processData(___etny_data_set___)'
  ```
  This validates the *call* (function names, arguments, result wiring) before a
  single on-chain request is paid for. If your dApp uses ESR (Enclave State
  Registry), state is emulated locally and **on by default**: `require('../ecld_state').StateRegistry`
  get/commit, ownership/ACL, and `taskCaller()` all work in-process against an
  in-memory registry, and persist between runs in `.ecld-esr-local.*.json`. The
  task caller defaults to your developer address; override it with `--caller`.
  `ecld-test` runs JavaScript alone: on a Pynithy project, whose
  `src/serverless` holds `backend.py` and no `backend.js`, `ecld-test` and
  `ecld-test serve` end with status 2 before anything is staged, run or
  listened on, over `ecld-test: src/serverless holds backend.py and no
  backend.js: this is a Pynithy project, whose backend and payload are
  Python. This command runs JavaScript alone: run ecld-test of
  ethernity-cloud-sdk-py in this project. Nothing was run.`
  A task's code is named by the sixteen codes a securelock's result carries
  (`20 SIGNATURE_ERROR`, `34 ESR_GAS_LIMIT_EXCEEDED`, `35 SECURITY_VIOLATION`
  among them); a code other than 0 is the code the network would record
  for the task, and an order whose program fails is paid as run.
  A dApp with saved state takes a payload of one form: one call of a
  function that `src/serverless/backend.js` declares, or of the SDK's result
  and read calls, with literal values: `hello("World")`,
  `___etny_result___(hello("World"))`, `esrFetch('profile')`. The securelock
  reads the payload, calls the function itself with those values and
  evaluates nothing of the payload. A script, a `--file` that holds more
  than that one call, a function written into the payload and a call of
  `esrGrant`, `esrRevoke`, `esrSetPublicRead` or `esrTransfer` end with task
  code 5 over "PAYLOAD_NOT_DEFINED: the payload is not one call of a backend
  function with literal arguments"; the order is paid as run. A session's
  payload names its input handler, a function of the backend:
  `ecld.onInput = handler`. `ecld-test` runs a plain task and no session. A
  dApp without saved state runs its payload as a script. `ecld-test` and its
  local API hold a payload to that form where `ESR_ENABLED` of the project's
  `.env` turns saved state on, and run it as a script where it is off; with
  saved state on and no `ESR_CONTRACT_ADDRESS` in the environment it names
  the emulation's registry (`0x0000000000000000000000000000000000000000`) to
  the executor, and an empty `ESR_CONTRACT_ADDRESS` of the shell ends a task
  under 32. The emulation runs for every project, under a stand-in identity
  of the SDK's.
  `npx ecld-test serve` starts a local API (`127.0.0.1:8745` unless `--host`
  and `--port` name others) so the runner's LOCAL mode drives your real
  integration end to end. The payload runs on your machine beside the
  project's files, so the API answers this machine's loopback alone: a
  request from a peer that is no loopback address (127.0.0.0/8, `::1`, an
  IPv4 loopback address mapped into IPv6), with a `Host` that is not
  `localhost`, `127.0.0.1` or `[::1]` at any port, or with an `Origin` that
  is not `http` or `https` on one of those hosts at any port (`null` among
  them), is answered 403 before its body is read, on every method; an
  `Origin` that passes is echoed in `Access-Control-Allow-Origin` with
  `Vary: Origin`. A server started with `--host` on another address answers
  no other machine. Each task is a run of its own, finished as a
  securelock's plain task is before its result (a save that carried another
  caller than the task's answers 35, `SECURITY_VIOLATION`), and the tasks
  run one at a time: a second request waits for the first task's end. Exit
  code 0 on `SUCCESS`, 1 otherwise.

- **Run (on the network)**: To submit a payload to the network and print the
  decrypted result, run:
  ```sh
  npx ecld-run --ipfs http://127.0.0.1:5001 'hello("World")'
  npx ecld-run --ipfs http://127.0.0.1:5001 --file payload.js
  npx ecld-run --ipfs http://127.0.0.1:5001 --input data.json 'processData(___etny_data_set___)'
  npx ecld-run --ipfs http://127.0.0.1:5001 --json 'esrIncrement()'
  npx ecld-run --ipfs http://127.0.0.1:5001 --mode session --send first --send second 'ecld.onInput = handler'
  npx ecld-run --ipfs http://127.0.0.1:5001 --attach 1234
  npx ecld-run --sessions
  ```
  This is the network-side sibling of `ecld-test`: instead of executing locally
  it drives the runner end to end — encrypt → on-chain request → the request's
  files added to the IPFS API `--ipfs <url>` names → wait for a node →
  download and decrypt the result. It **costs gas and needs a funded key**.
  A dApp with saved state takes a payload of one form: one call of a
  function that `src/serverless/backend.js` declares, or of the SDK's result
  and read calls, with literal values: `hello("World")`,
  `___etny_result___(hello("World"))`, `esrFetch('profile')`. The securelock
  reads the payload, calls the function itself with those values and
  evaluates nothing of the payload. A script, a `--file` that holds more
  than that one call, a function written into the payload and a call of
  `esrGrant`, `esrRevoke`, `esrSetPublicRead` or `esrTransfer` end with task
  code 5 over "PAYLOAD_NOT_DEFINED: the payload is not one call of a backend
  function with literal arguments"; the order is paid as run. A session's
  payload names its input handler, a function of the backend:
  `ecld.onInput = handler`. A dApp without saved state runs its payload as a
  script. On a Nodenithy project whose saved state is on, `ecld-run` holds
  the payload it sends to the project's own securelock to that form, with
  the functions the text of `src/serverless/backend.js` declares, before the
  runner is loaded or a key is asked for, and ends with status 2, nothing
  sent, for one outside it; with saved state off, or with `--securelock` of
  another dApp, it sends the payload as given. On a Pynithy project whose
  saved state is on, `ecld-run` reads no Python: sending to the project's
  own securelock it prints once, before the runner is loaded (on the error
  output with `--json`), `This command does not read Python: it lists no
  function of src/serverless/backend.py and checks no payload. With saved
  state on, the securelock takes one call of a function of that file, or of
  the SDK's result and read calls, with literal values.`, checks nothing and
  sends the payload as given.
  `--ipfs` names a Kubo RPC API of your own and has no default: without it
  every run but `--sessions` ends with status 2 before anything is read or
  sent.
  `ECLD_IPFS_TOKEN` (or `IPFS_TOKEN`) is its Authorization header, and the
  public API `ipfs.ethernity.cloud` is refused without one (status 2). The
  network is `--network`, else `BLOCKCHAIN_NETWORK` of `.env`, else
  `Bloxberg_Testnet`: a row of this release's table, named in any case, whose
  word, chain id and RPC the runner is constructed with. A name of no row and
  a row that holds no PoX 2.0 end `ecld-run` with status 1 and the sentence
  `ecld-build` gives, before a key is asked for; `--unsafe` takes the
  network's unsafe twin, which holds no PoX of its own yet. The securelock is
  `--securelock`, else `PROJECT_NAME`; the trustedzone is `--trustedzone`,
  else the row's trustedzone of the project's `SERVICE_TYPE`, else
  `TRUSTED_ZONE_IMAGE`; on an unsafe network the names of `.env` take their
  `-unsafe` form. `ecld-run` checks first that the runner it loaded holds
  the calls its road makes and ends with status 2, naming the call, where
  one is missing: of a task `quoteTask`, `run` and the result's calls; of a
  run of mode session `quoteTask` and `runSession`, of `--attach`
  `attachSession` and of `--sessions` `listSessions`, each with `failedReads`
  of the runner's class, which the runner whose `attachSession` takes
  `{ approve }` holds and none before it, and the class
  `EthernityCloudSession` of `@ethernity-cloud/runner/session.js` with the
  calls of the handle the road makes (`sendInput`, `awaitOutput`,
  `pollOutputs`, `remainingSeconds`, `getStatus`, `close`, `terminate`, and
  `handles` on `--attach`). The signing key, a funded `0x`
  key that pays for the order, is `PRIVATE_KEY`, else `ECLD_PRIVATE_KEY`, of
  the environment or `.env`; else the `ENC_PRIVATE_KEY` ecld-publish writes to
  `.env`, decrypted with `ECLD_KEY_PASSWORD` of the environment or with the
  password asked on the terminal. A stored key that cannot be decrypted (no
  terminal and no `ECLD_KEY_PASSWORD`, or a wrong `ECLD_KEY_PASSWORD`) exits
  2, and so does a `PRIVATE_KEY` or `ECLD_PRIVATE_KEY` that is no private key
  (64 hex digits, `0x` before them or not), with the sentence that names the
  variable and holds nothing of the value; no key at all exits 1, all before
  the order is submitted. The resources are `--cpu`, `--memory`, `--storage`
  and `--bandwidth` (1 to 255 each; 1, 1, 10 and 1 when not given) and the
  order's execution object, which comes from the `EXEC_*` keys of `.env`,
  each execution flag over its key: `--mode`, `--duration-hours` (alias
  `--duration`), `--parallelism`, `--max-gflops`, `--headroom`,
  `--expected-inputs`, `--keep-open`/`--no-keep-open`, `--renew`/`--no-renew`,
  `--max-renewals`, `--expected-commits`, `--expected-new-keys`; it is
  validated before the network is read and printed with the relays per hour
  it gives (`--relays-per-hour` names another figure). See "The order's
  execution object" below. A run of mode `session`, `--attach` and
  `--sessions` are described after this paragraph. The ceiling
  (`--max-gflops`), the commits and the new keys reach the runner through the
  execution object alone. Each setting flag, the same in
  ethernity-cloud-sdk-py's `ecld-run`, goes to the runner in `options.v2`
  under the runner's name, with a bid or without one: `--bid-wei`
  (`maxPricePerCuHourWei`, the bid per CU-hour in wei of the network token,
  1 to 2^88 - 1), `--escrow-wei` (`escrowWei`, the most the add takes, 1 to
  2^96 - 1), `--required-gflops` (`requiredGflops`, 0 to 65,535),
  `--gas-level` (`gasLevel`, 1e18 to 2^128 - 1; 1e18 when not given),
  `--epc-mib` (`epcMiB`, the EPC the task needs in MiB, 1 to 4,194,240; the
  runner states it in units of 64 MiB, at least one, and at least the dApp's
  recorded need) and `--relays-per-hour` (`relaysPerHour`, 0 to 65,535);
  `--allow-marked-image` and `--allow-large-files` set `options.allowMarkedImage`
  and `options.allowLargeFiles`. A value outside its bounds is a usage error
  (exit 2). Without `--bid-wei` `ecld-run` asks the runner's
  `quoteTask` with the run's resources, settings and trustedzone, prints the
  price, the bid (the price and `headroomPercent` of it) and the escrow, and
  sends that bid; a quote that fails, or a bid outside 1 to 2^88 - 1, ends
  the run with status 1 and nothing sent. An option `ecld-run` does not know
  (an argument that starts with `-`, holds no whitespace and is not a number)
  is a usage error (exit 2).
  `--input <file>` / `--input-text <string>` send the task's input dataset, read
  as `___etny_data_set___`; it travels encrypted, and the trustedzone checks it
  against the input's digest the request carries, made under the request
  digest key of the request's client challenge. Exit code 0 on a `SUCCESS`
  task result, 1 otherwise; a task that raised in the enclave prints its
  task code (e.g. `4 (BASE_EXCEPTION)`) and the enclave's error report as its
  result. With `--json` the standard output holds the report's JSON alone, a
  figure the runner answers as a bigint written as its decimal text, and
  every other line goes to the error output. `--timeout <seconds>` ends
  `ecld-run`'s own wait for a task, by the machine's clock; without it
  `ecld-run` waits until the runner's run ends. The chain calls of a run go
  through the row's RPC.

  A session: the mode `session` (`--mode session`, or `EXEC_MODE`) sends the
  request through the runner's `runSession()`, after the quote of a
  session's request (its escrow is what the session's add takes). Each
  `--send <text>` is one input, sent in the order given, each after the
  answer to the one before, and each output is printed once, in its row's
  order: its row, the input row it answers, its status, an error row's code
  and name, its `why` where it is not `null`, and its text on a line of its
  own. A text that begins with a dash is given as `--send=<text>`; `--send`
  followed by an option is a usage error. Before a key is asked for, nothing
  read from the chain or sent, `ecld-run` refuses a session's run: with
  `--input` or `--input-text`, which give a task's input dataset; with inputs
  the request does not take, relays per hour x the hours rows in each
  direction with one of them kept for the close row (raise
  `--relays-per-hour`, or `--expected-inputs` where it is not given); with
  more inputs than a session takes, the most the schema gives
  `session.expectedInputs`; on a project that keeps saved state with a
  payload that is not a session's one assignment of a backend function
  (`ecld.onInput = handler`); with a loaded runner that lacks a call the run
  makes; and with two of `--close`, `--terminate` and `--keep-open`. The
  runner's lines are printed as the run goes, and what an end bills is the
  runner's to say, in those lines. Once the session is open the order's line
  (`order      : <order> (DO request <request>)`) and its note name the order
  and what takes it up; a run that is killed prints nothing after them.

  The end, one rule for every run of a session: `--close` ends it by its
  close row: the session takes no further input, the inputs sent before it
  are served, and the summary, which names the input rows no output
  answered, is printed; no close row is sent to a session whose inputs are
  closed, and where the rows bought leave no place for the close row the
  runner terminates the order in its place and says so. `--terminate` ends
  it by a termination: the session stops at once and an input not answered
  yet gets no answer. `--keep-open`, or a `session.keepOpen` of the
  execution where neither is given, leaves it as it stands, and
  `--no-keep-open` turns such a `keepOpen` off for the run. With none of
  them a run that opened the session ends it by its close row, and a run of
  `--attach` ends it by its close row after an input it sent and leaves it
  where it sent none. Two of the three flags together are a usage error, made
  before `.env` is read. A run of mode session with no `--send` opens the
  session and leaves it open where a `keepOpen` and neither `--close` nor
  `--terminate` is given, and is a usage error otherwise. A run that leaves
  the session as it stands says so in its last line, with the order and the
  ways on; where an error of it says the session takes no input (its
  `reason` `terminated`, `closed` or `program-ended`) the run makes the close
  in its place, which sends no close row to a session whose inputs are
  closed, and prints the summary. A run that makes an end prints, after it,
  the session's outputs, the count of its output rows and of the outputs the
  run printed, and the summary.

  `--attach <order id>` (0 to 2^53 - 1) takes a session order of this wallet
  up through the runner's `attachSession()` in the place of opening one,
  whatever the execution's mode, and asks for no payload and no securelock;
  it needs `--ipfs`. It prints the order, the session's outputs and its
  state, then sends the inputs `--send` gives and ends as the rule above
  says. `ecld-run --attach <order id>` reads the session and sends it no
  input and no close row; without `--send` it approves no order, and of an
  order that still waits for its approval `--close` and `--terminate` send
  nothing. With `--send` it approves the order where it still waits for its
  approval, which then runs and is paid by its hours, or rejects it where
  its end lies too near to run, and the runner says what became of its
  request. The runner's `cancelRequest(<request id>)` returns the escrow of
  an order that waits for its approval without approving it. A handle of
  another order than the one named ends the run, nothing sent. The runner
  terminates an order whose program ended before its session opened at the
  read that gives its notice, on a run that makes no end as well. The state's
  line shows `getStatus()`'s `sessionStatus`, the number the PoX's
  `sessionOf` gives: 0 a session with no start, 1 running, 2 running with its
  inputs closed, 3 closed. With no `--send`, by what the order is: of a
  session that runs, `--close` sends the close row (or the runner terminates
  the order where the rows bought leave none) and `--terminate` the
  termination, and each prints the summary; of a session whose inputs are
  closed, or that has ended, `--close` sends no close row and prints the
  summary once the order has ended, and `--terminate` terminates an order
  that runs and is not terminated, sends nothing for one terminated already
  and prints the summary, while the runner refuses the termination of an
  order that has ended; of a session with no start, `--close` waits for one
  until the order's start deadline (a session that starts meanwhile is
  closed) and then ends over the runner's sentence, nothing sent, and
  `--terminate` terminates the order and prints its summary once it has
  ended; of an order that still waits for its approval, `--close` and
  `--terminate` end over the runner's error, nothing sent. A refusal or an
  error of the end prints the runner's message and the line of a session
  left as it stands.

  `--sessions` lists, through the runner's `listSessions()`, the session
  requests of this wallet whose order is processing, each with its order,
  its request, its escrow and whether the runner's key store holds its keys;
  it needs no `--ipfs`, no payload and no securelock, builds no execution
  and sends nothing. The keys of a session's request are the runner's, kept
  where its key store keeps them: `--attach` reads a session where they are,
  and the runner's `terminateOrder(<order id>)` ends a running order of this
  wallet without them.

  The waits: in a session each answer is waited for to the order's end at
  the most, counted in the chain's time, and `--timeout` seconds of it
  sooner; `--timeout` bounds neither the wait for a node, nor the wait for
  the session's start, nor the end's wait for the summary. Every wait of a
  session's run counts the chain's time and none the machine's clock, so an
  unattended caller bounds a run itself. An interrupt, end or hang-up signal
  ends a road of a session with status 130 and makes no end of the session:
  a session's run leaves the session as it stands and names its order, one
  before the session is open says how this wallet's requests and session
  orders are found, and a transaction handed over before the signal can
  still be mined. An output whose object is not served at the run's end is
  not printed (the count's line shows the session's output rows and the
  outputs printed), and a later `--attach` reads it.

  With `--json` a session's run, one opened or one taken up, writes one
  document on the standard output: its `order_id`, `do_request_id`, `inputs`
  (under `--attach` the handles of the session's inputs so far, then those
  sent), `outputs` (each output printed), `summary` (null where the run made
  no end) and `status` (the last answer of `getStatus()` read, null where
  none was); `--sessions` writes the runner's entries; every other line goes
  to the error output. A run that made no handle and one a signal ended
  write none. Exit code 0 on a session's run whose inputs were each answered
  by an output of status `ok` with no `why` and, where the run made an end,
  whose summary was read (`success` true after the close row, any summary
  after a termination), and on `--sessions` that read its list; 1 otherwise,
  and where the runner's package does not import, no key is found, the
  network is refused or no securelock is named; 2 for a usage error and for
  the refusals of a session's inputs, of its payload and of a loaded runner
  made before a key is asked for; 130 at a signal.

- **Inspect (read-only)**: To read enclave and on-chain diagnostics — network,
  trustedzone/securelock registration, and ESR state — without spending gas, run:
  ```sh
  npx ecld-info
  npx ecld-info securelock --name <project>
  npx ecld-info esr state --enclave <ESR wallet> --key <key>
  npx ecld-info execution
  ```
  The NETWORK section names the row's network type, `testnet_cas` where its
  trustedzone attests and `testnet` on an unsafe network. The securelock is
  looked up by `--ipfs <hash>`, else the newest certified image of `--name
  <name>`, else `IPFS_HASH` of `.env`, else the newest certified image of the
  name the publish registers it by (`PROJECT_NAME`, `<PROJECT_NAME>-unsafe`
  on an unsafe network); the full summary looks the trustedzone up under the
  network's trustedzone name of `SERVICE_TYPE` alone, as the publish admits
  it, and `ecld-info trustedzone` takes `--ipfs` or `--name` before it.
  The EXECUTION section is the order's execution object read from the `EXEC_*`
  keys of `.env` (the defaults where `.env` has none, an invalid key reported
  with its message) and the relays per hour its orders need
  (`relaysPerHour`, below); `ecld-info execution` reads no chain, and ends
  with status 1, after the section is printed (with `--json` too), where a
  key is invalid or an `EXEC_*` variable is outside the execution keys.

### The order's execution object
`execution.js` (`require('@ethernity-cloud/sdk-js/execution.js')`, CJS, also
loaded with `createRequire` from the template's `src/preStart.mjs`) is the
runner-side execution object of `pox-smart-contract-litvm/spec/execution-spec.json`,
which both SDKs and both runners follow:

| key | type | default | `.env` key | meaning |
|---|---|---|---|---|
| `mode` | `task` or `session` | `task` | `EXEC_MODE` | one payload run per order, or the order stays open for inputs |
| `durationHours` | integer 1-65535 | 1 | `EXEC_DURATION_HOURS` | the order duration (the DO request's `_duration`) and the escrow hours |
| `parallelism` | integer >= 1 | 1 | `EXEC_PARALLELISM` | orders opened at once, each a DO request with its own enclave |
| `maxGflops` | integer >= 0 | 0 | `EXEC_MAX_GFLOPS` | the largest node paid for, in GFLOPS (one CU is 100 GFLOPS); 0 = any node |
| `headroomPercent` | integer 0-100 | 25 | `EXEC_HEADROOM_PERCENT` | where no bid is given, the per cent on top of the quote's price the bid takes |
| `session.expectedInputs` | integer 1-256 | 1 | `EXEC_SESSION_EXPECTED_INPUTS` | inputs the dApp expects to send in a session |
| `session.keepOpen` | boolean | false | `EXEC_SESSION_KEEP_OPEN` | keep the session open until the dApp closes it; where it is true a run of a session through `ecld-run` leaves the session as it stands unless `--close` or `--terminate` is given |
| `session.renew` | boolean | false | `EXEC_SESSION_RENEW` | open a new order on another node when the session expires with inputs pending |
| `session.maxRenewals` | integer >= 0 | 0 | `EXEC_SESSION_MAX_RENEWALS` | renewals allowed; >= 1 when `renew` is true |
| `esr.expectedCommits` | integer 0-256 | 0 | `EXEC_ESR_EXPECTED_COMMITS` | state commits the dApp makes per order: the request's `commits`, which its chain fee is fixed for |
| `esr.expectedNewKeys` | integer 0-256, at most `esr.expectedCommits` | 0 | `EXEC_ESR_EXPECTED_NEW_KEYS` | of those commits, the first commits of a state key: the request's `newKeys` |

A dApp that commits more state, or first writes more keys, than its request
declares ends its order under task code 34, which is the request's fault.

The module exports `DEFAULTS`, `SCHEMA`, `ENV_KEYS` (the eleven `.env` keys in
schema order), `validate(execution)` (the complete object, every missing key
at its default; the first failing check in schema order throws the fixture's
message; an unknown key at any level is an error; the session block is
accepted in both modes and applied in mode `session`; `null` is not a value;
`esr.expectedNewKeys` above `esr.expectedCommits` is refused with its row's
message), `normalize(resources)` (a flat `resources` with the legacy
`duration` becomes `{ resources, execution }` with `duration` as
`execution.durationHours`, and `execution.durationHours` wins when both are
given), `ENV_PREFIX` (`EXEC_`), `fromEnv(env, prefix)` (the `EXEC_*` strings
parsed to numbers and booleans, not validated; a `<prefix>EXEC_*` variable
that is not one of `ENV_KEYS` throws a message naming it and listing the
execution variables), `toEnv(execution)` (the eleven strings `ecld-init`
writes), `RECORDS_PER_ROW` (16) and `relaysPerHour(execution)`.

`relaysPerHour` is addDORequestV2's `relaysPerHour`, the rows the purchase
admits each hour, by `execution-spec.json`'s `relays.rule`: in mode `task` 0
where `esr.expectedCommits` is 0, else `ceil(expectedCommits /
durationHours)` and at least 1; in mode `session` `ceil((expectedInputs + 1 +
floor(expectedCommits / 16)) / durationHours)`. A session handler that saves
after it answered takes a save row more for that input, which the figure
does not count; `ecld-run --relays-per-hour <n>` names another figure.

### The securelock at run time
This section describes what a securelock built by `ecld-build` of this line
writes to the order's bucket beside the result, and what it does on the
trustedzone's controls (pox-smart-contract-litvm `spec/heartbeat.json`,
`spec/handover.json`, `spec/session-commits.json`; every object the JS
securelock writes carries the `.securelock` suffix).

- **The start.** The securelock reads its key files
  (`/private/<session>/key.pem` and `/private/<session>/SUITE2_KEY`) once,
  first, and empties each at once; the certificate is held in memory, the
  seed until the hand-over has opened `task.securelock`, and the securelock
  writes no file. On a start that names a state registry
  (`ESR_CONTRACT_ADDRESS`, read once and held for the process) the identity
  key is held until the state module takes it for the run; on a start that
  names none `key.pem` is emptied without being read, and a self-signing
  build keeps the derived certificate and not its key. A key file whose
  emptying fails ends the start there, nothing read from the store or the
  chain and nothing written. It prints the
  certificate after `PUBLIC_KEY:`, the line `SUITE2_KEY:0051:` and, with
  saved state, the ESR wallet's address before it reads the bucket's `.env`; on a network with no
  store (the certificate harvest) the start ends there with status 0. Every
  read and every put of the store and every read of the chain is made again a
  second after an attempt that got no answer, until it answers; the store's
  answer that it holds no such object is the one absence. On a build that
  bakes a ValidatorRegistry the CAS that provisioned the enclave is checked
  before the order is read: its reads are tried three times five seconds
  apart and its challenge asked of each of its endpoints once; a refusing
  answer (a debug-signed CAS among them) ends the process with status 0, a
  check that got no answer with status 1, both before anything is written.
  Once the check has ended, whatever it answered, and on a build that bakes
  no ValidatorRegistry, the environment holds none of `ECAS_CAS_QUOTE`,
  `ECAS_ATTEST_SESSION` and `ECAS_ENCLAVE_NONCE`. On a build that bakes no
  ValidatorRegistry the ESR wallet's address is followed by the warning that
  the wallet's key is reproducible (`[TESTNET-INSECURE] ...`); an error of the
  address or of the state registry's configuration is logged by its class
  alone (`ESR_WALLET_ERROR:`, `ESR_STATE_ERROR:`).
  From the ready object on, every end of the securelock's own is status 0.
- **The payload and the identity key.** On a start that names a state
  registry the securelock holds the dApp's identity key while a function of
  the backend runs: the state module seals and signs with keys made from it.
  On a start that names none the securelock does not read the identity key:
  it empties the key's file at its start, and a start whose file cannot be
  emptied ends there. On a start that names a state registry the payload is
  one call of a function of the backend's table (the functions
  `src/serverless/backend.js` declares at its top and exports under their
  own names) or of the SDK's result, fetch and read calls, with literal
  values or the input's name (`___etny_data_set___`, `ecld.input`), at most
  65,536 bytes with at most 32 brackets open at once; the securelock calls
  the function itself, with `this` undefined, awaits its value and evaluates
  nothing of the payload; any other payload ends under 5, after the mark of
  the program's start, over "PAYLOAD_NOT_DEFINED: the payload is not one
  call of a backend function with literal arguments", and the log says that
  the payload was refused and nothing of it. A session with saved state names
  a function of the backend as its input handler (`ecld.onInput = handler`):
  its first run holds no code of the customer's and makes no save, and each
  input is given to the handler as a string. On a start that names none the
  payload runs as a script, the backend's functions in its scope.
- **The hand-over of suite 2.** Every order of a PoX 2.0 network is of suite 2
  (pox-smart-contract-litvm `spec/handover.json`, `spec/key-set.json`). The
  securelock holds its suite-2 seed, the decapsulation key of its
  MLKEM1024-P384 key pair: the CAS session's secret `SUITE2_KEY` of kind
  `hybrid-kem-seed` (injected into `/private/<session>/SUITE2_KEY`), or, on a
  self-signing `-unsafe` build, the seed `sgx_report.node` derives from its
  measurement. The file's 64 hex digits are read as bytes and decoded byte by
  byte, those bytes zeroed; the seed's one use is the opening of
  `task.securelock`, and once that opening has answered, whatever it answered,
  the seed is zeroed and let go, before anything of the order's program is
  read: a second hand-over in the same process is not answered. It reads the
  order, opens `task.securelock` (an envelope of kind 0x05 sealed to its key;
  the Nodenithy securelock reads its plaintext as seven members: the order,
  the enclave challenge, the task caller, the commits and new keys the
  purchase declares and the request digest key of the order's client
  challenge, 64 lower-case hex digits read byte by byte), reads the
  trustedzone's key set from the Image Registry and checks it (K1 to K7: the
  value's form, the key, the session name and the members' record of its
  SHA-256; K1 to K5 on a build that bakes no ValidatorRegistry), and writes
  `securelock.ready.securelock`, an envelope of kind 0x06 sealed to the
  trustedzone's key under the pre-shared key of `task.securelock`. Every later
  object is an `ECH2` object under one of the two keys exported from the ready
  object: the clock (`task.clock.securelock`, the order, a block's number and
  its hash, written directly before the payload and again before each session
  input), the payload, the input and the session's config, inputs and control
  from the trustedzone; the mark (`run.started.securelock`), the session's
  ready and outputs, the result and its code to the trustedzone. Each object
  to the trustedzone is sealed once and put with the same bytes until the
  store takes it. The securelock waits for `task.securelock`, the payload and
  the input once a second with no end of its own (the node agent stops the run
  of an order that ended). The payload's and the input's checksums are the
  request strings' third fields of 64 hex digits (`0x` before them or not):
  a payload without one ends 6, an input string that names a file without one
  ends 7; in the Nodenithy securelock a plaintext whose digest under the
  request digest key (HMAC-SHA-256 under the key `task.securelock` carries,
  of the role's label, a byte 0x00 and the plaintext; pox-smart-contract-litvm
  `spec/proof-tags.json` `digest`) is not the string's checksum, compared in
  constant time, ends 6 or 7; and a payload or an input that is no UTF-8 ends
  6 or 7 after them. The Nodenithy securelock zeroes the opened plaintext of
  `task.securelock` once it has read it, and zeroes and lets go the request
  digest key once the two digests are tested, whatever they answered, and on
  every way out before that, before anything of the order's program is
  read. An order is a session
  where the request's input string begins `v4s:`; its config
  (`{"order_id":<n>,"close_after_seconds":<s>,"max_messages":<n>}`) is read
  next, and a plain task reads none. Then it reads the clock, writes its bytes
  back as the mark, its first object to the trustedzone, and starts the
  program (a session's first run, ahead of `session.ready`) only once the
  store took the mark. No signature is carried between the enclaves; an
  object that does not open is refused (code 20 for the payload, the input,
  the config and the clock, also for a config or a clock that is absent or
  not of its form), and without a hand-over the securelock runs nothing and
  writes nothing. An end before the program writes no mark, so its result and
  code are the first two objects to the trustedzone. The trustedzone seals the
  result to the customer. A securelock of your own that runs its program and
  writes no mark gets no result of code 0 adopted by the trustedzone
  (pox-smart-contract-litvm `spec/handover.json` `started.without`).
- **Ready and heartbeat.** The plaintext of `securelock.ready.securelock`
  carries the per-order key the heartbeat is encrypted under; the securelock
  then overwrites `securelock.heartbeat.securelock`
  every second: a fixed-width AES-256-GCM record whose nonce is derived from the
  sequence number and whose AAD binds the beat to the order, with a `busy` flag
  set while the payload or a session step runs. Before a plain task's
  program, a session's first run and each step the securelock puts the beat
  of `busy=1` and waits for the store to take it, after a beat already on its
  way, 5 s at most; so a program that blocks the event loop reads as busy
  until it returns. On every exit path, including a reported failure, the
  securelock writes an idle tail of beats with `busy=0` before it stops.
- **The saved state.** A `commit` of `StateRegistry` (`ecld_state.js`) is a
  save the securelock signs with its ESR wallet for the order: a record of
  eight members (`enclave`, `keyHash`, `cid`, `expectedVersion`, `previous`,
  `signature`, `callerUsed`, `owned`), its digest computed in the enclave as
  the EnclaveStateRegistry of pox-smart-contract-litvm
  (`abi/EnclaveStateRegistry.json`, `spec/session-commits.json`) computes it
  over the chain, the registry, the order, the key, the pointer of the state
  object's CID and the version and pointer the save is made on. A record and
  its encrypted state object leave the securelock in the envelope of an output
  alone, `{ack, code, data, esr: {wallet, commits, objects}}`, put as the
  run's next `session.output.<n>.securelock`: a save made while a session step
  is in hand is that step's and leaves in its envelope; a save made while
  none is (a plain task's, a session's first run's) leaves at once in a save
  envelope of its own (`ack` 0 on a plain task, -1 on a session, code 0,
  `data` empty). The trustedzone puts each state object as `state.<cid>.enc`
  and the PoX lands each record with the row that carries it; the securelock
  writes nothing else of a save into the store. The saves of a run are made
  one after the other, each on the version and the pointer the one before it
  gave the key. A read is the registry's `getState`, at a block not below the
  newest clock's, made again where it answers below what the run has seen;
  where the registry holds the run's own pointer the program gets the run's
  own newest state, else the registry's, and `commit` then calls its `mutate`
  again on that state. A state another run saved is asked for by
  `state.want.<cid>` and read from `state.<cid>.enc`, looked for once a second
  until 120 s after the want. The securelock refuses a save to the program
  before it signs it: under another caller's ownership, under an idempotency
  number that is not the next (36), as the run's 257th (38), past the
  commits or the new keys the purchase declares (34), and where its
  envelope would pass the 8,388,608 bytes the trustedzone takes (61). A
  `commit` asked inside the `mutate` of another is refused to the program
  (`StateNestedError`): the `mutate` returns the state to save, and the
  `commit` that asked goes on with what it returns. Before the result is
  sealed every save envelope was taken by the store and no save is signed
  after it.
- **A session's inputs and its end.** Every `session.input.<n>.securelock`
  the session takes gets one output that acks it, in the order of `n`: the
  program's; code 7 over `INPUT DOES NOT DECRYPT TO UTF-8 TEXT` where its
  bytes are no UTF-8, the handler not called; or code 33 over
  `EXECUTION_TIMEOUT: the session ended before the program answered this
  input.` at the close point. After the `close` control on `session.control`
  (its plaintext `close` alone) the securelock serves every input the store
  holds and ends at the first one the store answers absent or that does not
  open. The close point is `close_after_seconds` after the config was read:
  the step in hand ends under 33 with the records its saves signed, every
  save not signed yet is refused to the program, and each input left gets its
  33. The session's result, code 0 over the summary
  `{"session":"v1","reason":...,"seen":...,"processed":...,"emitted":...,"unprocessed":[...]}`
  (`reason` `CLOSED`, `RUNNING_PERIOD_COMPLETE` or `MESSAGE_CAP`; `seen` the
  inputs taken, `processed` the steps that ended under 0, `emitted` the
  outputs that ack an input, `unprocessed` the inputs answered 33), is
  written once the store took every output.
- **The `transfer` stop.** In the last two minutes of a reserved order's
  window the trustedzone may write the `transfer` control on
  `session.control` (beside `close`): the securelock stops the step in hand and
  exits without a result, the step's records dropped. The step is replayed by
  the successor order as one of its first inputs, so a step may run twice; a
  save made on a state another order saved first is passed over by the
  registry.
- **ESR instances.** `ecld-info network` prints the Enclave State Registry of
  each network, its row's state registry (`networks.js`): on the bloxberg
  testnet `0x375C4812Da3E13eE62F09bf3B12AB6067DbD238e`, the one its PoX
  answers as `stateRegistryAddress()`. A build with saved state on bakes the
  row's state registry and refuses another configured in
  `ESR_CONTRACT_ADDRESS`; a row that holds none takes no build with saved
  state on.
- **The fixed start.** `nodenithy/build/securelock/fixed-start/fixed_start.c`
  is linked into the extension the signer measures (`/lib/libbinary-fs.so`)
  with the securelock's header `securelock.h`: the enclave's program is called
  with the ENTRYPOINT's vector (`/usr/local/bin/node`, `--jitless` when the
  build runs node jitless, `--disable-sigusr1`,
  `--openssl-config=/etny-securelock/fixed-start/openssl.cnf`,
  `/etny-securelock/securelock.js`; `nodeFlags.js` gives the flags, which are
  also `.env`'s `SECURELOCK_NODE_FLAGS` and the CAS session's command, and
  `renderSecurelockDockerfile` sets `FIXED_START_JITLESS` to match), in the
  working directory `/`, and with the first entry of each of `ETNY_MODE`,
  `ETNY_ORDER_ID`, `ETNY_CLIENT_CHALLENGE`, `ECAS_ATTEST_SESSION`,
  `ECAS_ENCLAVE_NONCE`, `ECAS_CAS_QUOTE` and `ESR_CONTRACT_ADDRESS` its
  start's environment holds, and nothing else; the arguments, the environment
  and the working directory of the compose or of a CAS session reach neither
  node nor the securelock. With `--disable-sigusr1` node installs no SIGUSR1
  handler, so a signal of the host starts no inspector; `--openssl-config`
  names an empty file of the image. The enclave's root holds no certificate
  store of the system, so the securelock dials the chain's RPC, an https URL,
  with node's https, which verifies the server against the root certificates
  compiled into node (`initWeb3`): the fixed start passes no
  `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` or `SSL_CERT_DIR`, its vector holds no
  `--use-openssl-ca` or `--use-system-ca`, and `test/securelockStart.test.js`
  fails on a source of the entry that names a store or turns the server check
  off. A start that did not come through the
  launcher ends with status 78. `securelock.js`'s first statements end the
  process with status 78 unless `process.execPath` is `/usr/local/bin/node`
  and `require('module').globalPaths` is `/usr/local/lib/node` alone, and
  `sgx_report.js` names the addon beside it and by
  `/etny-securelock/sgx_report.node`, never by a path relative to the working
  directory. The file tree check covers the whole file system the enclave
  sees. `scripts/binary-fs-build.sh` assembles the enclave's files in a new
  directory, `/enclave-root` (the node of the stage, `/etny-securelock` with
  the dApp's backend and the node_modules, less the template `securelock.js`
  is rendered from and the lock file, and the empty OpenSSL configuration);
  `fixed-start/elf_needed.sh` copies into it, from the stage's `/lib`,
  `/usr/local/lib` and `/usr/lib`, the libraries the root's ELF files need
  (node's `libstdc++.so.6` and `libgcc_s.so.1`) and lists them, and a needed
  library none of those holds ends the build; the script then makes the
  binary-fs of that directory whole, and `fixed-start/tree_digest.sh` writes
  its digest, which the link line compiles into the measured extension with
  the session's name. Before it calls node's main the launcher
  reads the file system from `/` down and ends with status 78 (`the file tree
  is not the image's at <path>`) unless every entry is one the digest covers
  (a record per directory, per regular file with its size and SHA-256 and
  per symbolic link with its target, in a fixed order; `fixed_start.c` and
  `tree_digest.sh` state the records) or one the header excepts: `/dev` and
  `/proc`, which are not read; `/etc` with `hosts` and `resolv.conf` and no
  other name; `/app/<session>` with `ca.pem` and `cert.pem` and
  `/private/<session>` with `key.pem` and `SUITE2_KEY`, the files the CAS
  session places (`nodenithy/run/etny-securelock-test.yaml.tpl`), and no
  other name; `test/fixedStart.test.js` fails where a securelock's header
  and its session template (`nodenithy/run/` and `pynithy/run/`) name
  different files. An added, removed or changed file, link or directory
  anywhere else is refused, as is an entry more than 64 names below `/`. The
  binary-fs holds no empty directory, so an empty directory of
  `src/serverless` is not in the image; a file that is neither a regular file
  nor a symbolic link, and a tree deeper than 64 names, fail the build. The
  session's name is letters, digits, dots, dashes and underscores alone
  (`renderSecurelockDockerfile` throws otherwise). The securelock reads no `.env`
  file of its file system: `securelock.js` reads the `.env` object of its
  store bucket alone, as the bytes the store holds, judged by its own rule
  (`readEnv` with `readEnvFile`, which takes the keys of `NODE_ENV_ALLOWLIST`
  that its environment does not set), so a file such as `/app/.env` is read
  by nothing; `test/enclaveEnvFiles.test.js` fails on any use of dotenv or of
  `process.loadEnvFile` in its sources, and on any use of dotenv in the
  pynithy securelock's. No `.env` file is built into
  a securelock image or printed into a build log: the trees the Dockerfiles
  copy (`src/`, `scripts/`, `fixed-start/` of both securelocks) hold no file
  named `.env` or `.env.<suffix>`, the Dockerfiles and the build scripts name
  none, and the pynithy securelock installs no python-dotenv; the same test
  fails otherwise. The pynithy securelock carries
  the same three files (`fixed_start.c`, `tree_digest.sh`, `elf_needed.sh`)
  with its own header (the mirror below): its vector is
  `/usr/local/bin/python`, `-I`, `/etny-securelock/securelock.py`, the CAS
  session's command, the image's ENTRYPOINT and both composes' command
  alike, in the working directory `/etny-securelock`, the session's `pwd`;
  and it admits the four files its session template
  (`pynithy/run/etny-securelock-test.yaml.tpl`) places, `ca.pem` and
  `cert.pem` under `/app/<session>`, `key.pem` and `SUITE2_KEY` under
  `/private/<session>`.
- **The pynithy mirror.** `pynithy/build/securelock` and
  `pynithy/run/etny-securelock-test.yaml.tpl` are the Python SDK's securelock
  tree (`ethernity-cloud-sdk-py`,
  `ethernity_cloud_sdk_py/commands/pynithy/build/securelock`: its
  `Dockerfile.base.tpl`, `Dockerfile.tpl`, `requirements.txt`, `scripts/`,
  `src/` and `fixed-start/`) and the securelock's session template
  (`ethernity_cloud_sdk_py/commands/pynithy/run/etny-securelock-test.yaml.tpl`)
  at one commit of that repository, `6c1edf0`, which
  `scripts/sync-pynithy.mjs` names (`PYTHON_SDK_COMMIT`); they are never
  edited here. `node scripts/sync-pynithy.mjs [--check] [<path>]` reads that
  commit's files as blobs, with `git ls-tree` and `git show` in the checkout
  the argument names (else `ETHERNITY_CLOUD_SDK_PY`, else
  `../ethernity-cloud-sdk-py`), whatever branch its folder stands on, and
  writes each file that differs and removes each the commit does not hold,
  or with `--check` lists them; a checkout that does not hold the commit ends
  it with status 2. `test/pynithyMirror.test.js` fails where the mirror is
  not that commit's and skips where no checkout holds the commit. The
  mirror's securelock reads `task.securelock` of six members and holds the
  payload and the input to their SHA-256.

## Project Structure

```
build.js  init.js  publish.js  test.js  run.js  info.js   the six commands (package.json bin)
commandHelp.js                                            the use each command prints for --help
local/esr_local.js                                        ecld-test's emulation of the state registry and the store
networks.js  network.js  poxCheck.js  buildTarget.js      the table of networks and its readers
execution.js                                              the order's execution object
runReport.js                                              ecld-run's report of a run
imageRegistry.js  registration.js  publishChecks.js       the publish's registry calls, waits and checks
registryEpc.js  registryKeySet.js  registrySeeding.js     the image registry's EPC need, key set and seeding
fees.js  privateKey.js  revert.js                         a send's fee, the publishing key, a revert's reason
localKubo.js  localRegistry.js                            the publish's IPFS node, the build's and the publish's registries
buildDocker.js                                            the build's docker commands
serverlessEnvFiles.js  serverlessFiles.js  payloadLint.mjs the build's checks of src/serverless and what it bakes
cas/                                                      the CAS session, its registry and its resolver
nodenithy/                                                the Nodenithy securelock, its build, its publish
                                                          and its Hello World template
pynithy/                                                  the Pynithy road: its build and its publish, its
                                                          mirror of the Python SDK's securelock at 6c1edf0
                                                          and its template
examples/esr-counter/                                     a dApp that saves state
scripts/sync-pynithy.mjs                                  the mirror, written from a commit of the Python SDK
test/                                                     the suite (npm test)
```

### Notable Directories and Files

- **`build.js`**, **`init.js`**, **`publish.js`**: `ecld-build`, `ecld-init` and `ecld-publish`.
- **`test.js`**: `ecld-test`, the payload run locally and the local API of the runner's LOCAL mode.
- **`run.js`**: `ecld-run`, a payload run on the network as a task, a session in one run (`--mode session`, `--send`), a session order taken up again (`--attach`) and the list of this wallet's session orders that run (`--sessions`), through the runner's `run()`, `runSession()`, `attachSession()` and `listSessions()`.
- **`info.js`**: `ecld-info`, the read-only diagnostics.
- **`nodenithy/`**: the Nodenithy securelock (`build/securelock/`), its build (`build.mjs`), its publish (`run.js`, `run/`) and its Hello World template (`src/`, `public/`).
- **`pynithy/`**: the Pynithy road: its build (`build.mjs`, which stages its context and renders the Dockerfiles with `securelockDockerfile.js`; `pythonBackend.js`, what the commands hold of a Python backend), its publish (`run.js`, the steps of `nodenithy/run.js`, and `run/`), the mirror of `ethernity-cloud-sdk-py`'s securelock at its commit `6c1edf0` (`build/securelock/`, `run/etny-securelock-test.yaml.tpl`) and its Hello World template (`src/`, `public/`).

## Usage

To use the SDK:
- after installation, run `npx ecld-init` to initialize the project
- the Hello World template is started with `npm start` once the project's
  `package.json` holds the script `"start": "node src/preStart.mjs && react-scripts start"`,
  which no script of this package writes
- in your workspace, you will find the `src/serverless` directory, this contains a `backend.js` file. This file will be imported in the dApp images to provide the backend functions for calling from the frontend of your application, eg.:
```js
function hello(msg='World') {
    return "Hello "+msg;
}

module.exports = { hello };
```
A payload calls a function of backend.js where the file declares it at its top as "function name(...)" or "async function name(...)", exports it under that name (`module.exports = { name }`) and its name does not begin with "_". An arrow function, a function expression, a class and a name taken from another module are not called. ecld-build prints the list. A function receives the values a customer writes; what it does with them is the developer's. With saved state on, `ecld-build` prints the names a payload may call beside the SDK's calls, ends where the file is not read as a script, and warns where it declares none or where `ECLD_TEST_CODE` of `.env` is no payload of that form.

From your frontend application, using the ethernity cloud runner library (`@ethernity-cloud/runner`, installed by `ecld-init` at the version this SDK depends on), you will be calling the function as seen in the below example, where we pass `hello("World");` to be executed on the backend which will run in the Blockchain. `npm start` runs `src/preStart.mjs` first, which fills the constants at the top from the project's `.env`: the securelock name the dApp is published as, the trustedzone it was built against, the network's token address and chain id, the `-unsafe` network when the dApp runs without a CAS, the IPFS API of the dApp's own the task's files go to (`IPFS_ENDPOINT`; without one the page starts no task and says so), and the order's execution object from the `EXEC_*` keys. A `BLOCKCHAIN_NETWORK` of no row, and a row that holds no PoX 2.0, end `npm start` with the sentence `ecld-run` gives.
```js
import './App.css';
import EthernityCloudRunner from "@ethernity-cloud/runner";
import { ECStatus } from "@ethernity-cloud/runner/enums.js";

// Filled in from the project's .env by src/preStart.mjs on `npm start`: the
// securelock this dApp is published as, the trustedzone it was built against,
// the network's token address and chain id, the -unsafe network when the dApp
// runs without a CAS (null otherwise), the IPFS API of the dApp's own the
// task's files go to ('' where .env names none), and the order's execution
// object from the EXEC_* keys ecld-init wrote (the defaults below where .env
// has none).
const PROJECT_NAME = "";
const TRUSTED_ZONE_IMAGE = "";
const NETWORK_ADDRESS = "";
const CHAIN_ID = null;
const UNSAFE_NETWORK = null;
const IPFS_ENDPOINT = "";
const EXECUTION = {"mode":"task","durationHours":1,"parallelism":1,"maxGflops":0,"headroomPercent":25,"session":{"expectedInputs":1,"keepOpen":false,"renew":false,"maxRenewals":0},"esr":{"expectedCommits":0,"expectedNewKeys":0}};

// The refusal of a task where .env names no IPFS API.
const NO_IPFS_ENDPOINT = "IPFS_ENDPOINT is not set: a task's files go to an IPFS API you name. Set IPFS_ENDPOINT in .env to a Kubo RPC API URL, e.g. http://127.0.0.1:5001, and run npm start again. Nothing was sent.";

// A call into src/serverless/backend.js; its return value is the task result.
const code = `hello("World");`;

// A line below the buttons.
const show = (text) => {
    const line = document.createElement("p");
    line.textContent = text;
    document.body.appendChild(line);
};

function App() {
    const executeTask = async () => {
        // The task's files go to the IPFS API of the dApp's own; without one
        // no task is started.
        if (!IPFS_ENDPOINT) {
            console.error(NO_IPFS_ENDPOINT);
            show(NO_IPFS_ENDPOINT);
            return;
        }
        // The browser wallet (MetaMask) signs and pays for the order.
        const runner = new EthernityCloudRunner(NETWORK_ADDRESS, {}, CHAIN_ID || undefined);
        if (UNSAFE_NETWORK) {
            await runner.setNetwork(...UNSAFE_NETWORK);
        }
        await runner.initializeStorage(IPFS_ENDPOINT);

        // Events are named by task status; detail is { message, status, progress }.
        runner.addEventListener(ECStatus.DEFAULT, (e) => {
            console.log(`[${e.detail.progress}] ${e.detail.message}`);
        });
        runner.addEventListener(ECStatus.ERROR, (e) => {
            console.error(e.detail.message);
        });
        runner.addEventListener(ECStatus.SUCCESS, async () => {
            const result = await runner.getResult();
            console.log(`Task Result: ${result}`);
            show(`Task Result: ${result}`);
        });

        // The request's resources and the order's execution object; without
        // a bid the runner bids the quote's price and the execution's
        // headroomPercent of it.
        const resources = { cpu: 1, memory: 1, storage: 10, bandwidth: 1, execution: EXECUTION };
        await runner.run(resources, PROJECT_NAME, code, '', TRUSTED_ZONE_IMAGE);
    };

    const connectWallet = async () => {
        if (!window.ethereum) {
            console.log('Please install MetaMask!');
            return;
        }
        try {
            await window.ethereum.request({ method: 'eth_requestAccounts' });
            console.log("Wallet connected");
        } catch (error) {
            console.error("User denied account access");
        }
    };

    return (
        <div className="container">
            <button className="centeredButton" onClick={executeTask}>Execute Task</button>
            <button className="centeredButton" onClick={connectWallet}>Connect Wallet</button>
        </div>
    );
}
export default App;
```
- you are able to define the functions needed to be used in the backend, while making sure that the function that is script is compilable and that it exports the function that will be called from the frontend, in the above example, the `hello` function.

## Contributing

Contributions are welcome! Please open an issue or submit a pull request.

## License

This project is licensed under the AGPL-3.0 License. See the LICENSE file for details.
