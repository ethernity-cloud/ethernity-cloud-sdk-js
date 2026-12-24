#!/bin/bash -v
set -e

cd /etny-securelock
ls

cat securelock.js.tmpl | sed  s/"__ENCLAVE_NAME_SECURELOCK__"/"${ENCLAVE_NAME_SECURELOCK}"/g > securelock.js.tmp
# "|" delimits: the RPC URL contains "/".
sed -i "s|__ETNY_NETWORK_TYPE__|${NETWORK_TYPE}|g" securelock.js.tmp
sed -i "s|__ETNY_BUCKET__|${BUCKET_NAME}|g" securelock.js.tmp
sed -i "s|__ETNY_SMART_CONTRACT_ADDRESS__|${SMART_CONTRACT_ADDRESS}|g" securelock.js.tmp
sed -i "s|__ETNY_IMAGE_REGISTRY_ADDRESS__|${IMAGE_REGISTRY_ADDRESS}|g" securelock.js.tmp
sed -i "s|__ETNY_WEB3_PROVIDER__|${RPC_URL}|g" securelock.js.tmp
sed -i "s|__ETNY_CHAIN_ID__|${CHAIN_ID}|g" securelock.js.tmp
# ethernity-cas ValidatorRegistry for CAS self-attestation. Deliberately NOT
# overridable from the runtime environment (unlike the addresses above): the
# session env comes from the CAS itself, and a rogue CAS must not get to
# choose the registry that judges it. Empty -> the check is skipped.
sed -i "s/__ETNY_VALIDATOR_REGISTRY_ADDRESS__/${VALIDATOR_REGISTRY_ADDRESS}/g" securelock.js.tmp
mv securelock.js.tmp securelock.js

# The enclave's root: a new directory that holds the enclave's files and
# nothing else, each at its path in the enclave. The binary-fs is made of it
# whole, fixed-start/tree_digest.sh writes its digest, and the launcher
# refuses a start whose file system holds another entry (fixed_start.c). It
# holds:
#   /usr/local/bin/node                 the node of this stage;
#   /etny-securelock                    this directory as it is, less the
#                                       template securelock.js is rendered
#                                       from above and the lock file npm ci
#                                       read, which nothing loads (the
#                                       build's scripts are in
#                                       /etny-securelock-build, outside it);
#   /etny-securelock/fixed-start/openssl.cnf
#                                       an empty file, the OpenSSL
#                                       configuration the fixed vector names
#                                       (nodeFlags.js,
#                                       fixed-start/securelock.h);
#   the shared libraries the root's ELF files need and the root does not
#   hold, which fixed-start/elf_needed.sh copies from this stage's /lib,
#   /usr/local/lib and /usr/lib (node's libstdc++.so.6 and libgcc_s.so.1,
#   and what they need), and lists with every ELF file of the root in
#   /binary-fs-dir/fixed_start_elf.txt. A needed library none of those holds
#   (a MISSING line) ends the build: every library the enclave loads at its
#   start is then a file of the root, which the digest covers.
# mkdir fails when the directory exists. The binary-fs holds no empty
# directory, so the root holds none.
ROOT=/enclave-root
mkdir "${ROOT}"
mkdir -p "${ROOT}/usr/local/bin"
cp /usr/local/bin/node "${ROOT}/usr/local/bin/node"
cp -a /etny-securelock "${ROOT}/etny-securelock"
rm "${ROOT}/etny-securelock/securelock.js.tmpl"
rm "${ROOT}/etny-securelock/package-lock.json"
mkdir "${ROOT}/etny-securelock/fixed-start"
: > "${ROOT}/etny-securelock/fixed-start/openssl.cnf"
find "${ROOT}" -depth -type d -empty -exec rmdir {} \;
bash /fixed-start/elf_needed.sh "${ROOT}" /binary-fs-dir/fixed_start_elf.txt /
if grep '^MISSING' /binary-fs-dir/fixed_start_elf.txt; then
  echo "ERROR: the libraries above are needed by ELF files of the enclave's root and held neither by the root nor by this stage's /lib, /usr/local/lib or /usr/lib"
  exit 1
fi

echo "starting building binary-fs..."
# The root whole (no --include), its symbolic links as they are
# (--preserve-symbolic-links: a link's target is a path of the enclave).
EXEC=(scone binaryfs "${ROOT}" /binary-fs-dir -v \
  --preserve-symbolic-links \
  --host-path=/etc/resolv.conf \
  --host-path=/etc/hosts)
echo "finished building binary-fs..."

exec "${EXEC[@]}"
