"""Runs the Python securelock's suite-2 modules (pynithy/build/securelock/src:
suite2_kem.py, suite2_hpke.py, suite2_handover.py, suite2_key_set.py,
task_digest.py) over the specification's handover.json, key-set.json and
proof-tags.json, whose paths are the first three arguments, and prints one
JSON object of what their code computes, for
test/suite2SecurelockPython.test.js to compare with the files' values and
with the JavaScript securelock's. The fourth argument is a file of the paths
of the objects handover.json gives by their SHA-256 alone, the fifth a file
of the texts each digest of a request's file is held to as a checksum. The
modules are called as the Python SDK's tests of the three files call them
(tests/test_suite2_handover_vectors.py, tests/test_suite2_key_set_vectors.py,
tests/test_task_digest.py). Their import writes no bytecode beside them."""
import hashlib
import json
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "pynithy", "build", "securelock", "src"))

import suite2_handover as h  # noqa: E402
import suite2_hpke as hpke  # noqa: E402
import suite2_kem as kem  # noqa: E402
import suite2_key_set as ks  # noqa: E402
import task_digest  # noqa: E402

with open(sys.argv[1], encoding="utf-8") as f:
    handover = json.load(f)
with open(sys.argv[2], encoding="utf-8") as f:
    key_set = json.load(f)
with open(sys.argv[3], encoding="utf-8") as f:
    proof_tags = json.load(f)

v = handover["vectors"]
images = key_set["vectors"]["images"]


def hx(value):
    return bytes.fromhex(value[2:] if value.startswith("0x") else value)


def zx(data):
    return "0x" + data.hex()


def keys(which):
    """(private key, public key) of the image's seed, the library's."""
    return kem.KEM.key_pair(hx(images[which]["seed"]))


def envelope_why(open_):
    """None where `open_` opens its envelope, else the test it fails."""
    try:
        open_()
    except h.EnvelopeRefused as refused:
        return refused.why
    return None


def object_read(data, key, direction, name, last=None):
    """(plaintext, counter, why) of the ECH2 object `data`."""
    try:
        plaintext, counter = h.open_object(data, key, direction, name, last)
    except h.ObjectRefused as refused:
        return None, None, refused.why
    return plaintext, counter, None


class GivenEncapsulation:
    """A KEM whose encapsulation answers the vector's encapsulation and shared
    secret: pyca's ML-KEM draws its own randomness, so the envelope the
    vector fixes is sealed over the step after the encapsulation."""

    def __init__(self, enc, secret):
        self.enc = enc
        self.secret = secret

    def encapsulate(self, public_key):
        return self.enc, self.secret


out = {"images": {}, "digests": {}, "objects": {}, "refusals": {}, "readers": {}, "unsafeReaders": {}}

for which in ("securelock", "trustedzone", "anotherTrustedzone", "unsafeTrustedzone", "unsafeSecurelock"):
    entry = images[which]
    _, public_key = keys(which)
    value = ks.build_value(public_key, entry.get("keyVersion", entry["record"]["version"]))
    out["images"][which] = {
        "publicKey": zx(public_key), "value": zx(value), "valueSha256": zx(hashlib.sha256(value).digest()),
        "harvestLine": ks.harvest_line(public_key),
    }

sl_private, _ = keys("securelock")
tz_private, tz_public = keys("trustedzone")

task = hx(v["task"]["envelope"])
binding, psk, psk_id = h.open_task(task, v["orderId"], sl_private, v["chainId"], v["pox"])
plaintext, _ = h.open_envelope(task, h.KIND_TASK, v["orderId"], sl_private, v["chainId"], v["pox"])
out["task"] = {
    "why": envelope_why(lambda: h.open_task(task, v["orderId"], sl_private, v["chainId"], v["pox"])),
    "plaintext": plaintext.decode("utf-8"),
    "read": {"orderId": binding.order_id, "challenge": binding.challenge, "caller": binding.caller,
             "commits": binding.commits, "newKeys": binding.new_keys},
    "requestDigestKey": zx(binding.request_digest_key),
    "info": zx(h.seal_info(v["chainId"], v["pox"], task[:h.HEADER_BYTES])), "psk": zx(psk), "pskId": zx(psk_id),
    "sharedSecret": zx(kem.KEM.decapsulate(sl_private, task[h.HEADER_BYTES:h.HEADER_BYTES + kem.ENC_BYTES])),
}

# The digests of a request's payload and input under the key task.securelock
# carries, each fed its plaintext, the role the one whose label the vector
# names, and the module's answer for each text of the fifth argument's file.
with open(sys.argv[5], encoding="utf-8") as f:
    checksums = json.load(f)
role_of = {label: role for role, label in task_digest.REQUEST_LABELS.items()}
for vector in proof_tags["vectors"]["digests"]:
    if vector["key"] != "requestDigestKey":
        continue
    made = task_digest.request_digest(binding.request_digest_key, role_of[vector["label"].encode("ascii") + b"\x00"])
    made.update(vector["plaintext"].encode("utf-8"))
    out["digests"][vector["name"]] = {
        "digest": made.hexdigest(),
        "holds": [task_digest.checksum_holds(text, made.digest()) for text in checksums[vector["name"]]],
    }

ready_vector = hx(v["ready"]["envelope"])
given = GivenEncapsulation(ready_vector[h.HEADER_BYTES:h.HEADER_BYTES + kem.ENC_BYTES], hx(v["ready"]["sharedSecret"]))
ready_plaintext = v["ready"]["plaintext"].encode("utf-8")
tz_version = v["keys"]["trustedzoneKeyVersion"]
envelope, kf, kb = h.seal_ready(tz_public, tz_version, v["orderId"], ready_plaintext, psk, psk_id, v["chainId"], v["pox"],
                                kem=given)
_, context = h.seal_envelope(tz_public, h.KIND_READY, tz_version, v["orderId"], ready_plaintext, v["chainId"], v["pox"],
                             psk, psk_id, kem=given)
out["readyOfVectorEncapsulation"] = {"envelope": zx(envelope), "key": zx(context.key), "baseNonce": zx(context.base_nonce),
                                     "kf": zx(kf), "kb": zx(kb)}

# The securelock's own ready object, with the library's randomness, read by
# the trustedzone's key.
own, own_kf, own_kb = h.seal_ready(tz_public, tz_version, v["orderId"], ready_plaintext, psk, psk_id, v["chainId"], v["pox"])
opened_why = envelope_why(lambda: h.open_envelope(own, h.KIND_READY, v["orderId"], tz_private, v["chainId"], v["pox"], psk, psk_id))
opened, opened_context = h.open_envelope(own, h.KIND_READY, v["orderId"], tz_private, v["chainId"], v["pox"], psk, psk_id)
out["ownReady"] = {"why": opened_why, "plaintext": opened.decode("utf-8"),
                   "sameKeys": (hpke.export(opened_context, h.FORWARD_LABEL, h.DIRECTION_KEY_BYTES),
                                hpke.export(opened_context, h.BACK_LABEL, h.DIRECTION_KEY_BYTES)) == (own_kf, own_kb),
                   "differsFromVector": own_kf != kf}

kf = hx(v["ready"]["kf"])
kb = hx(v["ready"]["kb"])
# The back objects of one run in their order: the mark (the clock's
# plaintext) at 0, the result at 1 and its code at 2.
directions = h.Directions(kf, kb)
out["back"] = {"started": zx(directions.write("run.started.securelock", v["clock"]["plaintext"].encode("utf-8"))),
               "result": zx(directions.write("result.txt.securelock", b"Hello, World!")),
               "resultCode": zx(directions.write("result_code.txt.securelock", b"0"))}


by_name = {o["name"]: o for o in v["objects"]}
# The objects handover.json gives by their SHA-256 alone, in the files the
# fourth argument names (payload, payload-one-full-chunk,
# payload-last-flag-first).
with open(sys.argv[4], encoding="utf-8") as f:
    large = json.load(f)
for name, path in large.items():
    with open(path, "rb") as f:
        by_name[name] = dict(by_name[name], hex=f.read().hex())
reads = {
    "clock": (by_name["clock"]["hex"], kf, h.FORWARD, "task.clock.securelock", None),
    "payload": (by_name["payload"]["hex"], kf, h.FORWARD, "payload.etny.securelock", None),
    "payload-one-full-chunk": (by_name["payload-one-full-chunk"]["hex"], kf, h.FORWARD, "payload.etny.securelock", None),
    "payload-last-flag-first": (by_name["payload-last-flag-first"]["hex"], kf, h.FORWARD, "payload.etny.securelock", None),
    "input": (by_name["input"]["hex"], kf, h.FORWARD, "input.txt.securelock", None),
    "started": (by_name["started"]["hex"], kb, h.BACK, "run.started.securelock", None),
    "result": (by_name["result"]["hex"], kb, h.BACK, "result.txt.securelock", None),
    "result-code": (by_name["result-code"]["hex"], kb, h.BACK, "result_code.txt.securelock", None),
    "input-under-another-name": (by_name["input-under-another-name"]["hex"], kf, h.FORWARD, "payload.etny.securelock", None),
    "input-counter-not-above": (by_name["input-counter-not-above"]["hex"], kf, h.FORWARD, "input.txt.securelock", 2),
    "input-chunk-bit": (by_name["input-chunk-bit"]["hex"], kf, h.FORWARD, "input.txt.securelock", None),
    "result-as-forward": (by_name["result-as-forward"]["hex"], kb, h.FORWARD, "result.txt.securelock", None),
    "input-under-kb": (by_name["input-under-kb"]["hex"], kb, h.FORWARD, "input.txt.securelock", None),
}
for name, (data, key, direction, object_name, last) in reads.items():
    plaintext, counter, why = object_read(hx(data), key, direction, object_name, last)
    out["objects"][name] = {"why": why, "counter": counter,
                            "plaintextSha256": None if plaintext is None else zx(hashlib.sha256(plaintext).digest())}

forged = hx(v["forgery"]["forgedTask"])
out["forgery"] = {"opens": envelope_why(lambda: h.open_task(forged, v["orderId"], sl_private, v["chainId"], v["pox"])) is None}
_, forged_psk, forged_psk_id = h.open_task(forged, v["orderId"], sl_private, v["chainId"], v["pox"])
_, rf_context = h.open_envelope(hx(v["forgery"]["readyToForged"]), h.KIND_READY, v["orderId"], tz_private, v["chainId"], v["pox"],
                                forged_psk, forged_psk_id)
forged_kf = hpke.export(rf_context, h.FORWARD_LABEL, h.DIRECTION_KEY_BYTES)
out["forgery"]["securelockKf"] = zx(forged_kf)
out["forgery"]["partyPayload"] = object_read(hx(v["forgery"]["partyPayload"]), forged_kf, h.FORWARD, "payload.etny.securelock")[2]
out["secondStart"] = object_read(hx(v["secondStart"]["backObject"]), kb, h.BACK, "result.txt.securelock")[2]

out["refusals"]["task-for-order-8"] = envelope_why(lambda: h.open_task(task, v["orderId"] + 1, sl_private, v["chainId"], v["pox"]))
out["refusals"]["ready-of-another-run"] = envelope_why(lambda: h.open_envelope(
    ready_vector, h.KIND_READY, v["orderId"], tz_private, v["chainId"], v["pox"], forged_psk, forged_psk_id))
out["refusals"]["task-as-ready"] = envelope_why(lambda: h.open_envelope(
    task, h.KIND_READY, v["orderId"], tz_private, v["chainId"], v["pox"], psk, psk_id))


def plaintext_outcome(case):
    """The securelock's outcome of the task.securelock `case` gives, whose
    envelope opens to the case's plaintext: "plaintext" where the members
    are refused (read_task), None where they are taken."""
    envelope = hx(case["envelope"])
    opened, _ = h.open_envelope(envelope, h.KIND_TASK, v["orderId"], sl_private, v["chainId"], v["pox"])
    if opened != case["plaintext"].encode("utf-8"):
        return "the envelope opens to another plaintext"
    try:
        h.open_task(envelope, v["orderId"], sl_private, v["chainId"], v["pox"])
    except h.TaskRefused:
        return "plaintext"
    return None


for case in v["refusals"]:
    if "envelope" in case:
        out["refusals"][case["name"]] = plaintext_outcome(case)


def value_of_case(case):
    """A case's value: given, named by valueIs, or none (valueIs null)."""
    if case.get("value") is not None:
        return hx(case["value"])
    if case.get("valueIs"):
        node = key_set["vectors"]
        for part in case["valueIs"].split("."):
            node = node[part]
        return hx(node)
    return b""


def recorded(case):
    """The key store's answer at the record's name: (version, key)."""
    return lambda name: (case["record"]["version"], hx(case["record"]["key"]))


for case in key_set["vectors"]["readers"]["cases"]:
    out["readers"][case["name"]] = ks.attested_refusal(value_of_case(case), case["session"], recorded(case))
for case in key_set["vectors"]["unsafe"]["readers"]["cases"]:
    out["unsafeReaders"][case["name"]] = ks.value_refusal(value_of_case(case))
out["recordNames"] = [ks.record_name(images["securelock"]["session"]), ks.record_name(images["trustedzone"]["session"])]

print(json.dumps(out))
