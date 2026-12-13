"""The Python securelock's suite 2 (pox-smart-contract-litvm spec
handover.json, suite2-envelope.json, key-set.json).

- MLKEM1024-P384 (HPKE kem_id 0x0051; draft-ietf-hpke-pq-05,
  draft-irtf-cfrg-hybrid-kems-12 with draft-irtf-cfrg-concrete-hybrid-kems),
  the KEM of an enclave's suite-2 key. Its decapsulation key is the 32-byte
  seed (secret-kinds.json hybrid-kem-seed): SHAKE-256 of the seed gives 112
  bytes, the first 64 (d, then z) the ML-KEM-1024 key pair of
  ML-KEM.KeyGen_internal(d, z) and the last 48, unsigned big-endian, the
  P-384 scalar, 1 to n - 1. The public key is the ML-KEM-1024 encapsulation
  key (1,568 bytes) and the uncompressed P-384 point (97); an encapsulation
  is the ML-KEM-1024 ciphertext and the sender's point; the shared secret is
  SHA3-256(ss_PQ || ss_T || ct_T || ek_T || "MLKEM1024-P384"). ML-KEM-1024
  and P-384 are pyca/cryptography's (MLKEM1024PrivateKey.from_seed_bytes,
  decapsulate; MLKEM1024PublicKey.encapsulate, which draws its own
  randomness; derive_private_key and ECDH), as the Python trustedzone takes
  them; SHAKE-256 and SHA3-256 are hashlib's.
- HPKE's key schedule in modes 0x00 and 0x01 with Export
  (draft-ietf-hpke-hpke-03 sections 5.1, 5.1.2, 5.2, 5.3), HKDF-SHA384 and
  AES-256-GCM.
- The envelope ECE2 of kinds 0x05 (task.securelock, which the trustedzone
  seals to this securelock's key) and 0x06 (securelock.ready.securelock,
  which this securelock seals to the trustedzone's key under the PSK of the
  first), the two directions' keys Kf and Kb, and the ECH2 objects.
- An image's key set: the value of suite 2, the checks K1 to K7, the name of
  the members' record and the harvest's line.
"""

import hashlib
import hmac
import json
import re
import secrets

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.asymmetric import ec, mlkem
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives import serialization

KEM_MLKEM1024_P384 = 0x0051
KDF_HKDF_SHA384 = 0x0002
AEAD_AES_256_GCM = 0x0002
MODE_BASE = 0x00
MODE_PSK = 0x01
NH = 48
NK = 32
NN = 12
NT = 16

SEED_BYTES = 32
MLKEM1024_BYTES = 1568
P384_POINT_BYTES = 97
PUBLIC_KEY_BYTES = MLKEM1024_BYTES + P384_POINT_BYTES
ENC_BYTES = MLKEM1024_BYTES + P384_POINT_BYTES
LABEL = b"MLKEM1024-P384"

P384_P = 2 ** 384 - 2 ** 128 - 2 ** 96 + 2 ** 32 - 1
P384_B = int("b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef", 16)
P384_N = int("ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973", 16)

ENVELOPE_MAGIC = b"ECE2"
ENVELOPE_FORMAT = 0x01
HEADER_BYTES = 31
KIND_TASK = 0x05
KIND_READY = 0x06
MODE_OF_KIND = {0x01: 0x00, 0x02: 0x00, 0x03: 0x00, 0x04: 0x00, 0x05: 0x00, 0x06: 0x01}

OBJECT_MAGIC = b"ECH2"
OBJECT_FORMAT = 0x01
FORWARD = 0x01
BACK = 0x02
CHUNK = 1048576

TASK_OBJECT = "task.securelock"
READY_OBJECT = "securelock.ready.securelock"

SEAL_LABEL = b"ecld-s2-seal\x00"
PSK_ID_LABEL = b"ecld-s2-handover\x00"
PSK_EXPORT = b"ecld-s2-handover-psk\x00"
FORWARD_EXPORT = b"ecld-s2-handover-forward\x00"
BACK_EXPORT = b"ecld-s2-handover-back\x00"

VALUE_BYTES = 1677
VALUE_MAGIC = b"ECKS"
VALUE_FORM = 0x01
SUITE = 2
RECORD_SUFFIX = "/keyset/2"
SESSION_MAX_BYTES = 247
HARVEST_MARKER = "SUITE2_KEY:0051:"
HARVEST_DIGITS = re.compile(r"[0-9a-f]{3330}")


# ------------------------------------------------------------------ the KEM

def p384_point_valid(point: bytes) -> bool:
    """97 bytes, 0x04 and two coordinates below the field prime of a point on
    P-384 (suite2-envelope.json opener.tests point; key-set.json K4)."""
    if len(point) != P384_POINT_BYTES or point[0] != 0x04:
        return False
    x = int.from_bytes(point[1:49], "big")
    y = int.from_bytes(point[49:], "big")
    if x >= P384_P or y >= P384_P:
        return False
    return (y * y - (pow(x, 3, P384_P) - 3 * x + P384_B)) % P384_P == 0


def mlkem_modulus_valid(key: bytes, k: int) -> bool:
    """FIPS 203 section 7.2: every 12-bit coefficient of the first 384 * k
    bytes of an ML-KEM encapsulation key is below q = 3,329."""
    if len(key) < 384 * k:
        return False
    for i in range(0, 384 * k, 3):
        a = key[i] | ((key[i + 1] & 0x0F) << 8)
        b = (key[i + 1] >> 4) | (key[i + 2] << 4)
        if a >= 3329 or b >= 3329:
            return False
    return True


def _point_of(private_key) -> bytes:
    return private_key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def key_pair(seed: bytes):
    """(ML-KEM-1024 private key, P-384 private key, the 1,665-byte public
    key) of the 32-byte seed; ValueError where the scalar is 0 or not below
    the group order."""
    if len(seed) != SEED_BYTES:
        raise ValueError("an MLKEM1024-P384 seed is 32 bytes")
    expanded = hashlib.shake_256(seed).digest(112)
    pq = mlkem.MLKEM1024PrivateKey.from_seed_bytes(expanded[:64])
    scalar = int.from_bytes(expanded[64:], "big")
    if not 1 <= scalar < P384_N:
        raise ValueError("the seed gives no P-384 scalar")
    traditional = ec.derive_private_key(scalar, ec.SECP384R1())
    public_key = pq.public_key().public_bytes_raw() + _point_of(traditional)
    return pq, traditional, public_key


def decapsulate(enc: bytes, seed: bytes) -> bytes:
    """The shared secret of the 1,665-byte encapsulation enc for the key pair
    of seed; its point is P-384's, which the opener tests before."""
    if len(enc) != ENC_BYTES:
        raise ValueError("an MLKEM1024-P384 encapsulation is 1665 bytes")
    pq, traditional, public_key = key_pair(seed)
    ct_t = enc[MLKEM1024_BYTES:]
    ss_pq = pq.decapsulate(enc[:MLKEM1024_BYTES])
    sender = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP384R1(), ct_t)
    ss_t = traditional.exchange(ec.ECDH(), sender)
    return hashlib.sha3_256(ss_pq + ss_t + ct_t + public_key[MLKEM1024_BYTES:] + LABEL).digest()


def encapsulate(public_key: bytes):
    """(enc, shared secret) of an encapsulation to the 1,665-byte key: ML-KEM's
    randomness is the library's, the sender's P-384 scalar the system's.
    ValueError for a key whose point is not P-384's or whose ML-KEM part fails
    the modulus check."""
    if len(public_key) != PUBLIC_KEY_BYTES:
        raise ValueError("an MLKEM1024-P384 key is 1665 bytes")
    ek_pq = public_key[:MLKEM1024_BYTES]
    ek_t = public_key[MLKEM1024_BYTES:]
    if not p384_point_valid(ek_t):
        raise ValueError("the key's P-384 point is not a point of P-384")
    if not mlkem_modulus_valid(ek_pq, 4):
        raise ValueError("the key's ML-KEM-1024 part fails the modulus check")
    ss_pq, ct_pq = mlkem.MLKEM1024PublicKey.from_public_bytes(ek_pq).encapsulate()
    sender = ec.derive_private_key(secrets.randbelow(P384_N - 1) + 1, ec.SECP384R1())
    ct_t = _point_of(sender)
    ss_t = sender.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP384R1(), ek_t))
    return ct_pq + ct_t, hashlib.sha3_256(ss_pq + ss_t + ct_t + ek_t + LABEL).digest()


# ---------------------------------------------------------------------- HPKE

def _uint(value: int, length: int) -> bytes:
    return int(value).to_bytes(length, "big")


def _suite_id(kem_id: int) -> bytes:
    return b"HPKE" + _uint(kem_id, 2) + _uint(KDF_HKDF_SHA384, 2) + _uint(AEAD_AES_256_GCM, 2)


def _expand(prk: bytes, info: bytes, length: int) -> bytes:
    out, block, counter = b"", b"", 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha384).digest()
        out += block
        counter += 1
    return out[:length]


def _labeled_extract(kem_id: int, salt: bytes, label: str, ikm: bytes) -> bytes:
    return hmac.new(salt, b"HPKE-v1" + _suite_id(kem_id) + label.encode("ascii") + ikm, hashlib.sha384).digest()


def _labeled_expand(kem_id: int, prk: bytes, label: str, info: bytes, length: int) -> bytes:
    return _expand(prk, _uint(length, 2) + b"HPKE-v1" + _suite_id(kem_id) + label.encode("ascii") + info, length)


def key_schedule(kem_id: int, mode: int, shared_secret: bytes, info: bytes, psk: bytes = b"", psk_id: bytes = b"") -> dict:
    """The context of mode 0x00 (psk and psk_id empty) or 0x01 (both not
    empty): kem_id, key, base_nonce and exporter_secret."""
    if mode not in (MODE_BASE, MODE_PSK):
        raise ValueError(f"no HPKE mode {mode}")
    if (mode == MODE_PSK) != (len(psk) > 0) or (len(psk) > 0) != (len(psk_id) > 0):
        raise ValueError("inconsistent PSK inputs")
    context = bytes([mode]) + _labeled_extract(kem_id, b"", "psk_id_hash", psk_id) + _labeled_extract(kem_id, b"", "info_hash", info)
    secret = _labeled_extract(kem_id, shared_secret, "secret", psk)
    return {
        "kem_id": kem_id,
        "key": _labeled_expand(kem_id, secret, "key", context, NK),
        "base_nonce": _labeled_expand(kem_id, secret, "base_nonce", context, NN),
        "exporter_secret": _labeled_expand(kem_id, secret, "exp", context, NH),
    }


def nonce_of(context: dict, seq: int) -> bytes:
    return bytes(a ^ b for a, b in zip(context["base_nonce"], _uint(seq, NN)))


def export_secret(context: dict, exporter_context: bytes, length: int) -> bytes:
    return _labeled_expand(context["kem_id"], context["exporter_secret"], "sec", exporter_context, length)


def aead_open(key: bytes, nonce: bytes, aad: bytes, ciphertext: bytes):
    """The plaintext, or None where the tag does not verify."""
    if len(ciphertext) < NT:
        return None
    try:
        return AESGCM(key).decrypt(nonce, ciphertext, aad)
    except InvalidTag:
        return None


# ------------------------------------------------------ the envelope ECE2

def envelope_header(kind: int, key_version: int, order_id: int, ct_len: int) -> bytes:
    return (ENVELOPE_MAGIC + bytes([ENVELOPE_FORMAT]) + _uint(KEM_MLKEM1024_P384, 2) + _uint(KDF_HKDF_SHA384, 2)
            + _uint(AEAD_AES_256_GCM, 2) + bytes([MODE_OF_KIND[kind], kind]) + _uint(key_version, 4) + _uint(order_id, 8)
            + _uint(ENC_BYTES, 2) + _uint(ct_len, 4))


def _address_bytes(address: str) -> bytes:
    text = address[2:] if address[:2] in ("0x", "0X") else address
    if not re.fullmatch(r"[0-9a-fA-F]{40}", text):
        raise ValueError(f"{address} is no address")
    return bytes.fromhex(text)


def seal_info(chain_id: int, pox: str, header: bytes) -> bytes:
    """The 90-byte info of kinds 0x05 and 0x06: "ecld-s2-seal" 0x00, the chain
    id (32 bytes), the PoX (20) and the header's bytes 0 to 24."""
    return SEAL_LABEL + _uint(chain_id, 32) + _address_bytes(pox) + header[:25]


def envelope_of(kind: int, enc: bytes, shared_secret: bytes, key_version: int, order_id: int, chain_id: int, pox: str,
                plaintext: bytes, psk: bytes = b"", psk_id: bytes = b""):
    """(the envelope, its context) of one message of kind 0x05 or 0x06 over the
    encapsulation enc and its shared secret."""
    if kind not in (KIND_TASK, KIND_READY):
        raise ValueError(f"the securelock seals no envelope of kind {kind}")
    header = envelope_header(kind, key_version, order_id, len(plaintext) + NT)
    context = key_schedule(KEM_MLKEM1024_P384, MODE_OF_KIND[kind], shared_secret, seal_info(chain_id, pox, header), psk, psk_id)
    return header + enc + AESGCM(context["key"]).encrypt(nonce_of(context, 0), plaintext, header), context


def seal_envelope(kind: int, public_key: bytes, key_version: int, order_id: int, chain_id: int, pox: str, plaintext: bytes,
                  psk: bytes = b"", psk_id: bytes = b""):
    """(the envelope, its context) of plaintext sealed to the 1,665-byte
    public_key with fresh encapsulation randomness."""
    enc, shared_secret = encapsulate(public_key)
    return envelope_of(kind, enc, shared_secret, key_version, order_id, chain_id, pox, plaintext, psk, psk_id)


def open_envelope(envelope: bytes, kind: int, order_id: int, seed: bytes, chain_id: int, pox: str, psk: bytes = b"", psk_id: bytes = b""):
    """(plaintext, context, None) of the one-message envelope expected as kind
    for order_id, or (None, None, why) with the first of the opener's tests
    that fails: form, suite, kind, orderId, lengths, point, aead."""
    if len(envelope) < HEADER_BYTES or envelope[:4] != ENVELOPE_MAGIC or envelope[4] != ENVELOPE_FORMAT:
        return None, None, "form"
    if (int.from_bytes(envelope[5:7], "big") != KEM_MLKEM1024_P384 or int.from_bytes(envelope[7:9], "big") != KDF_HKDF_SHA384
            or int.from_bytes(envelope[9:11], "big") != AEAD_AES_256_GCM or envelope[11] != MODE_OF_KIND.get(envelope[12])):
        return None, None, "suite"
    if envelope[12] != kind:
        return None, None, "kind"
    if int.from_bytes(envelope[17:25], "big") != int(order_id):
        return None, None, "orderId"
    enc_len = int.from_bytes(envelope[25:27], "big")
    ct_len = int.from_bytes(envelope[27:31], "big")
    if enc_len != ENC_BYTES or len(envelope) != HEADER_BYTES + enc_len + ct_len:
        return None, None, "lengths"
    enc = envelope[HEADER_BYTES:HEADER_BYTES + enc_len]
    if not p384_point_valid(enc[enc_len - P384_POINT_BYTES:]):
        return None, None, "point"
    header = envelope[:HEADER_BYTES]
    context = key_schedule(KEM_MLKEM1024_P384, envelope[11], decapsulate(enc, seed), seal_info(chain_id, pox, header), psk, psk_id)
    plaintext = aead_open(context["key"], nonce_of(context, 0), header, envelope[HEADER_BYTES + enc_len:])
    if plaintext is None:
        return None, None, "aead"
    return plaintext, context, None


def psk_of(task_context: dict) -> bytes:
    return export_secret(task_context, PSK_EXPORT, 48)


def psk_id_of(task_bytes: bytes) -> bytes:
    return PSK_ID_LABEL + hashlib.sha256(task_bytes).digest()


def direction_keys_of(ready_context: dict):
    """(Kf, Kb) of the ready object's context."""
    return export_secret(ready_context, FORWARD_EXPORT, 32), export_secret(ready_context, BACK_EXPORT, 32)


def read_task_plaintext(plaintext: bytes, order_id: int):
    """{"order_id", "challenge", "caller"} of task.securelock's plaintext where
    it is {"order_id":<n>,"challenge":"<...>","caller":"0x<40 lower-case
    hex>","handover":3} with no white space and order_id order_id; None
    otherwise."""
    try:
        text = plaintext.decode("utf-8")
        value = json.loads(text)
    except (UnicodeDecodeError, ValueError):
        return None
    if not isinstance(value, dict) or list(value.keys()) != ["order_id", "challenge", "caller", "handover"]:
        return None
    if type(value["order_id"]) is not int or value["order_id"] != int(order_id):
        return None
    if not isinstance(value["challenge"], str) or value["challenge"] == "":
        return None
    if not isinstance(value["caller"], str) or not re.fullmatch(r"0x[0-9a-f]{40}", value["caller"]):
        return None
    if type(value["handover"]) is not int or value["handover"] != 3:
        return None
    if json.dumps(value, separators=(",", ":"), ensure_ascii=False) != text:
        return None
    return {"order_id": value["order_id"], "challenge": value["challenge"], "caller": value["caller"]}


# ------------------------------------------------------ the ECH2 objects

def seal_object(key: bytes, direction: int, name: str, counter: int, plaintext: bytes) -> bytes:
    """The ECH2 object of plaintext: "ECH2", 0x01, the direction, the name's
    length and ASCII bytes, the counter (8), ctLen (4) and the chunks of
    1,048,576 bytes (an empty plaintext one empty chunk), each under nonce =
    counter (8) || chunk count (4) with the object's bytes 0 to 18 + n and
    0x01 on the last chunk, 0x00 on every other, as associated data."""
    name_bytes = name.encode("ascii")
    if not 1 <= len(name_bytes) <= 255:
        raise ValueError(f"an ECH2 name is 1 to 255 bytes: {name}")
    chunks = [plaintext[at:at + CHUNK] for at in range(0, len(plaintext), CHUNK)] or [b""]
    head = (OBJECT_MAGIC + bytes([OBJECT_FORMAT, direction, len(name_bytes)]) + name_bytes + _uint(counter, 8)
            + _uint(len(plaintext) + NT * len(chunks), 4))
    aead = AESGCM(key)
    return head + b"".join(aead.encrypt(_uint(counter, 8) + _uint(i, 4), chunk, head + bytes([1 if i == len(chunks) - 1 else 0]))
                           for i, chunk in enumerate(chunks))


def read_object(data: bytes, key: bytes, direction: int, name: str, last):
    """(plaintext, counter, None) of the ECH2 object read under name in
    direction, last the last counter taken under that name (None for none),
    or (None, None, why) with the first test that fails: form, direction,
    name, counter, lengths, aead."""
    if len(data) < 7 or data[:4] != OBJECT_MAGIC or data[4] != OBJECT_FORMAT:
        return None, None, "form"
    if data[5] != direction:
        return None, None, "direction"
    n = data[6]
    if n == 0 or len(data) < 19 + n or data[7:7 + n] != name.encode("ascii"):
        return None, None, "name"
    counter = int.from_bytes(data[7 + n:15 + n], "big")
    if last is not None and counter <= last:
        return None, None, "counter"
    ct_len = int.from_bytes(data[15 + n:19 + n], "big")
    if len(data) != 19 + n + ct_len or ct_len == 0:
        return None, None, "lengths"
    head = data[:19 + n]
    body = data[19 + n:]
    out, at, i = [], 0, 0
    while at < len(body):
        size = min(CHUNK + NT, len(body) - at)
        is_last = at + size == len(body)
        plaintext = aead_open(key, _uint(counter, 8) + _uint(i, 4), head + bytes([1 if is_last else 0]), body[at:at + size])
        if plaintext is None or (len(plaintext) == 0 and not (is_last and i == 0)):
            return None, None, "aead"
        out.append(plaintext)
        at += size
        i += 1
    return b"".join(out), counter, None


class HandoverChannel:
    """The securelock's end of the channel of one run: forward objects read
    under Kf, each above the last counter taken under its name, and back
    objects sealed under Kb with a counter that never returns to a value it
    used. Kf and Kb are held in memory alone."""

    def __init__(self, kf: bytes, kb: bytes):
        self._kf = kf
        self._kb = kb
        self._last_forward = {}
        self._back_counter = 0

    def read_forward(self, name: str, data: bytes):
        """(plaintext, None), its counter taken, or (None, why)."""
        plaintext, counter, why = read_object(data, self._kf, FORWARD, name, self._last_forward.get(name))
        if why is not None:
            return None, why
        self._last_forward[name] = counter
        return plaintext, None

    def seal_back(self, name: str, plaintext: bytes) -> bytes:
        data = seal_object(self._kb, BACK, name, self._back_counter, plaintext)
        self._back_counter += 1
        return data


# ------------------------------------------------------------ the key set

def value_of(key_version: int, public_key: bytes) -> bytes:
    """The value of suite 2: "ECKS", 0x01, 0x02, keyVersion (4), 0x0051 and
    the 1,665-byte public key."""
    if len(public_key) != PUBLIC_KEY_BYTES:
        raise ValueError("a suite-2 public key is 1665 bytes")
    return VALUE_MAGIC + bytes([VALUE_FORM, SUITE]) + _uint(key_version, 4) + _uint(KEM_MLKEM1024_P384, 2) + public_key


def record_name_of(session: str):
    """The session name followed by /keyset/2, or None where the session name
    is not 1 to 247 bytes or holds a /."""
    size = len(session.encode("utf-8"))
    if not 1 <= size <= SESSION_MAX_BYTES or "/" in session:
        return None
    return session + RECORD_SUFFIX


def check_value(value: bytes, session=None, record=None, unsafe: bool = False):
    """The first of K1 to K7 the value fails, or None; K1 to K5 alone on the
    -unsafe road. record is (version, key) of the key store's identityKey at
    the record's name; K7 fails as K7a for version 0, as K7b for another
    version or key."""
    if len(value) == 0:
        return "K1"
    if len(value) != VALUE_BYTES or value[:4] != VALUE_MAGIC or value[4] != VALUE_FORM or value[5] != SUITE:
        return "K2"
    if int.from_bytes(value[10:12], "big") != KEM_MLKEM1024_P384:
        return "K3"
    key = value[12:]
    if not p384_point_valid(key[MLKEM1024_BYTES:]) or not mlkem_modulus_valid(key, 4):
        return "K4"
    key_version = int.from_bytes(value[6:10], "big")
    if key_version < 1:
        return "K5"
    if unsafe:
        return None
    if session is None or record_name_of(session) is None:
        return "K6"
    if record is None or int(record[0]) == 0:
        return "K7a"
    if int(record[0]) != key_version or bytes(record[1]) != hashlib.sha256(value).digest():
        return "K7b"
    return None


def harvest_line(public_key: bytes) -> str:
    return HARVEST_MARKER + public_key.hex()
