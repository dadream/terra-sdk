"""Reject omitted footprint cases, altered controls and inexact GPU evidence."""
from copy import deepcopy
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from check_web_sdk_evidence import validate_texture_footprint

fixture = json.loads((ROOT / "testdata/benchmarks/texture-footprint-v1.json").read_text())
evidence = {"schema": "terra.texture-footprint-evidence.v1", "configuration": deepcopy(fixture),
            "samples": 4, "passed": True, "cases": [],
            "renderer": "Mock evidence validator fixture", "contextAttributes": {"antialias": True},
            "cleanup": {"buffersDeleted": 2, "texturesDeleted": 2, "programsDeleted": 5,
                        "contextReleased": True}}
for profile in fixture["profiles"]:
    for rho in profile["rho"]:
        for config in fixture["configurations"]:
            mip = lambda scale: max(0, min(len(fixture["mipColors"])-1,
                                          math.floor(math.log2(rho * config["cellScale"] * scale) +
                                                     (.5 if profile["filter"] == "nearest" else 0))))
            evidence["cases"].append({"profile": profile["name"], "filter": profile["filter"], "rho": rho, "configuration": config["name"],
                "newMip": mip(config["newScale"]), "oldMip": mip(config["oldScale"]),
                "coloredPixels": 1000, "referenceColorErrors": 0, "differentPixels": 0,
                "differentChannels": 0, "maximumChannelDelta": 0,
                "referenceSha256": "a" * 64, "actualSha256": "a" * 64})
validate_texture_footprint(evidence)


def rejected(value):
    try:
        validate_texture_footprint(value)
    except SystemExit:
        return
    raise AssertionError("Invalid footprint evidence accepted")


for value in (None, {}, [], {**evidence, "passed": False}, {**evidence, "cases": []}):
    rejected(value)
for value in (None, True, 0, 1, 4.0):
    rejected({**evidence, "samples": value})
for index in range(len(evidence["cases"])):
    invalid = deepcopy(evidence)
    del invalid["cases"][index]
    rejected(invalid)
    for key, value in (("differentPixels", 1), ("differentChannels", 1),
                       ("maximumChannelDelta", 1), ("referenceColorErrors", 1),
                       ("differentPixels", False), ("coloredPixels", 0),
                       ("actualSha256", "b" * 64), ("newMip", -1), ("configuration", "unknown")):
        invalid = deepcopy(evidence)
        invalid["cases"][index][key] = value
        rejected(invalid)
invalid = deepcopy(evidence)
invalid["cases"][1] = deepcopy(invalid["cases"][0])
rejected(invalid)
invalid = deepcopy(evidence)
invalid["configuration"]["configurations"][2]["mix"] = .5
rejected(invalid)
invalid = deepcopy(evidence)
invalid["configuration"]["profiles"][1]["filter"] = "nearest"
rejected(invalid)
invalid = deepcopy(evidence)
invalid["cases"][-1]["filter"] = "nearest"
rejected(invalid)
for key in evidence["cleanup"]:
    invalid = deepcopy(evidence)
    invalid["cleanup"][key] = False if key == "contextReleased" else 0
    rejected(invalid)
print("Texture footprint evidence requires all120 controls, exact RGBA digests and owned context cleanup")
