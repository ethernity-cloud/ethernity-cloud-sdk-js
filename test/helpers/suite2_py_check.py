"""Runs the Python securelock's suite2.py (pynithy/build/securelock/src) over
the specification's handover.json and key-set.json, whose paths are the
first two arguments, and prints one JSON object of what its code computes,
for test/suite2SecurelockPython.test.js to compare with the files' values."""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "pynithy", "build", "securelock", "src"))

import suite2  # noqa: E402

with open(sys.argv[1], encoding="utf-8") as f:
    handover = json.load(f)
with open(sys.argv[2], encoding="utf-8") as f:
    key_set = json.load(f)

v = handover["vectors"]
images = key_set["vectors"]["images"]


def hx(value):
    return bytes.fromhex(value[2:] if value.startswith("0x") else value)


def zx(data):
    return "0x" + data.hex()


def seed(which):
    return hx(images[which]["seed"])


out = {"images": {}, "objects": {}, "refusals": {}, "readers": {}, "unsafeReaders": {}}

for which in ("securelock", "trustedzone", "anotherTrustedzone", "unsafeTrustedzone", "unsafeSecurelock"):
    _, _, public_key = suite2.key_pair(seed(which))
    value = suite2.value_of(1, public_key)
    out["images"][which] = {
        "publicKey": zx(public_key), "value": zx(value), "valueSha256": zx(hashlib.sha256(value).digest()),
        "harvestLine": suite2.harvest_line(public_key),
    }

task = hx(v["task"]["envelope"])
plaintext, task_context, why = suite2.open_envelope(task, suite2.KIND_TASK, v["orderId"], seed("securelock"), v["chainId"], v["pox"])
psk = suite2.psk_of(task_context)
psk_id = suite2.psk_id_of(task)
out["task"] = {
    "why": why, "plaintext": plaintext.decode("utf-8"), "read": suite2.read_task_plaintext(plaintext, v["orderId"]),
    "info": zx(suite2.seal_info(v["chainId"], v["pox"], task[:31])), "psk": zx(psk), "pskId": zx(psk_id),
    "sharedSecret": zx(suite2.decapsulate(task[31:31 + 1665], seed("securelock"))),
}

ready_vector = hx(v["ready"]["envelope"])
envelope, context = suite2.envelope_of(
    suite2.KIND_READY, ready_vector[31:31 + 1665], hx(v["ready"]["sharedSecret"]), 1, v["orderId"], v["chainId"], v["pox"],
    v["ready"]["plaintext"].encode("utf-8"), psk, psk_id)
kf, kb = suite2.direction_keys_of(context)
out["readyOfVectorEncapsulation"] = {"envelope": zx(envelope), "key": zx(context["key"]), "baseNonce": zx(context["base_nonce"]),
                                     "kf": zx(kf), "kb": zx(kb)}

# The securelock's own ready object, with the library's randomness, read by
# the trustedzone's key.
own, own_context = suite2.seal_envelope(suite2.KIND_READY, hx(images["trustedzone"]["publicKey"]), 1, v["orderId"], v["chainId"], v["pox"],
                                        v["ready"]["plaintext"].encode("utf-8"), psk, psk_id)
opened, opened_context, opened_why = suite2.open_envelope(own, suite2.KIND_READY, v["orderId"], seed("trustedzone"), v["chainId"], v["pox"], psk, psk_id)
out["ownReady"] = {"why": opened_why, "plaintext": opened.decode("utf-8"),
                   "sameKeys": suite2.direction_keys_of(own_context) == suite2.direction_keys_of(opened_context),
                   "differsFromVector": suite2.direction_keys_of(own_context)[0] != kf}

kf = hx(v["ready"]["kf"])
kb = hx(v["ready"]["kb"])
# The back objects of one run in their order: the mark (the clock's
# plaintext) at 0, the result at 1 and its code at 2.
channel = suite2.HandoverChannel(kf, kb)
out["back"] = {"started": zx(channel.seal_back("run.started.securelock", v["clock"]["plaintext"].encode("utf-8"))),
               "result": zx(channel.seal_back("result.txt.securelock", b"Hello, World!")),
               "resultCode": zx(channel.seal_back("result_code.txt.securelock", b"0"))}


by_name = {o["name"]: o for o in v["objects"]}
# The objects handover.json gives by their SHA-256 alone, in the files the
# third argument names (payload, payload-one-full-chunk,
# payload-last-flag-first).
with open(sys.argv[3], encoding="utf-8") as f:
    large = json.load(f)
for name, path in large.items():
    with open(path, "rb") as f:
        by_name[name] = dict(by_name[name], hex=f.read().hex())
reads = {
    "clock": (by_name["clock"]["hex"], kf, suite2.FORWARD, "task.clock.securelock", None),
    "payload": (by_name["payload"]["hex"], kf, suite2.FORWARD, "payload.etny.securelock", None),
    "payload-one-full-chunk": (by_name["payload-one-full-chunk"]["hex"], kf, suite2.FORWARD, "payload.etny.securelock", None),
    "payload-last-flag-first": (by_name["payload-last-flag-first"]["hex"], kf, suite2.FORWARD, "payload.etny.securelock", None),
    "input": (by_name["input"]["hex"], kf, suite2.FORWARD, "input.txt.securelock", None),
    "started": (by_name["started"]["hex"], kb, suite2.BACK, "run.started.securelock", None),
    "result": (by_name["result"]["hex"], kb, suite2.BACK, "result.txt.securelock", None),
    "result-code": (by_name["result-code"]["hex"], kb, suite2.BACK, "result_code.txt.securelock", None),
    "input-under-another-name": (by_name["input-under-another-name"]["hex"], kf, suite2.FORWARD, "payload.etny.securelock", None),
    "input-counter-not-above": (by_name["input-counter-not-above"]["hex"], kf, suite2.FORWARD, "input.txt.securelock", 2),
    "input-chunk-bit": (by_name["input-chunk-bit"]["hex"], kf, suite2.FORWARD, "input.txt.securelock", None),
    "result-as-forward": (by_name["result-as-forward"]["hex"], kb, suite2.FORWARD, "result.txt.securelock", None),
    "input-under-kb": (by_name["input-under-kb"]["hex"], kb, suite2.FORWARD, "input.txt.securelock", None),
}
for name, (data, key, direction, object_name, last) in reads.items():
    plaintext, counter, why = suite2.read_object(hx(data), key, direction, object_name, last)
    out["objects"][name] = {"why": why, "counter": counter,
                            "plaintextSha256": None if plaintext is None else zx(hashlib.sha256(plaintext).digest())}

forged = hx(v["forgery"]["forgedTask"])
_, forged_context, forged_why = suite2.open_envelope(forged, suite2.KIND_TASK, v["orderId"], seed("securelock"), v["chainId"], v["pox"])
out["forgery"] = {"opens": forged_why is None}
ready_to_forged = hx(v["forgery"]["readyToForged"])
_, rf_context, rf_why = suite2.open_envelope(ready_to_forged, suite2.KIND_READY, v["orderId"], seed("trustedzone"), v["chainId"], v["pox"],
                                             suite2.psk_of(forged_context), suite2.psk_id_of(forged))
forged_kf = suite2.direction_keys_of(rf_context)[0]
out["forgery"]["securelockKf"] = zx(forged_kf)
out["forgery"]["partyPayload"] = suite2.read_object(hx(v["forgery"]["partyPayload"]), forged_kf, suite2.FORWARD, "payload.etny.securelock", None)[2]
out["secondStart"] = suite2.read_object(hx(v["secondStart"]["backObject"]), kb, suite2.BACK, "result.txt.securelock", None)[2]

out["refusals"]["task-for-order-8"] = suite2.open_envelope(task, suite2.KIND_TASK, v["orderId"] + 1, seed("securelock"), v["chainId"], v["pox"])[2]
out["refusals"]["ready-of-another-run"] = suite2.open_envelope(ready_vector, suite2.KIND_READY, v["orderId"], seed("trustedzone"), v["chainId"], v["pox"],
                                                               suite2.psk_of(forged_context), suite2.psk_id_of(forged))[2]
out["refusals"]["task-as-ready"] = suite2.open_envelope(task, suite2.KIND_READY, v["orderId"], seed("trustedzone"), v["chainId"], v["pox"], psk, psk_id)[2]


def value_of_case(case):
    if "valueIs" in case:
        node = key_set["vectors"]
        for part in case["valueIs"].split("."):
            node = node[part]
        return hx(node)
    return hx(case["value"])


for case in key_set["vectors"]["readers"]["cases"]:
    out["readers"][case["name"]] = suite2.check_value(value_of_case(case), case["session"], (case["record"]["version"], hx(case["record"]["key"])))
for case in key_set["vectors"]["unsafe"]["readers"]["cases"]:
    out["unsafeReaders"][case["name"]] = suite2.check_value(value_of_case(case), case["session"],
                                                           (case["record"]["version"], hx(case["record"]["key"])), unsafe=True)
out["recordNames"] = [suite2.record_name_of(images["securelock"]["session"]), suite2.record_name_of(images["trustedzone"]["session"])]

print(json.dumps(out))
