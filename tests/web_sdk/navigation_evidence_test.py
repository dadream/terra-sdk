import copy
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "scripts"))
from check_web_sdk_evidence import validate_reverse_navigation

configuration = json.loads((root / "testdata/benchmarks/beijing-oblique-reverse-v1.json").read_text())
valid = {
    "declaredCase": configuration,
    "requestedDurationMs": 8000,
    "durationMs": 8010,
    "finalView": {"headingDegrees": 14.5},
    "samples": [{"timeMs": time, "view": {"headingDegrees": heading}}
                for time, heading in [(10, 14.5), (3900, 158), (4100, 158), (8010, 14.5)]],
}
validate_reverse_navigation(valid)

for fault in ["missing-config", "shortened", "no-motion", "no-return", "wrong-endpoint", "invalid-sample"]:
    report = copy.deepcopy(valid)
    if fault == "missing-config":
        del report["declaredCase"]
    elif fault == "shortened":
        report["requestedDurationMs"] = 3000
    elif fault == "no-motion":
        for sample in report["samples"]:
            sample["view"]["headingDegrees"] = 14.5
    elif fault == "no-return":
        report["samples"] = report["samples"][:2]
    elif fault == "wrong-endpoint":
        report["finalView"]["headingDegrees"] = 158.5
    else:
        report["samples"][1]["view"]["headingDegrees"] = float("inf")
    try:
        validate_reverse_navigation(report)
    except SystemExit:
        continue
    raise AssertionError("Reverse evidence accepted " + fault)

print("Reverse evidence rejects omitted configuration, shortened motion, absent legs and corrupt observations")
