#!/usr/bin/env python3
"""Validate read-only Native metadata evidence; never grant product acceptance."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import struct


def input_summary(value):
    if not isinstance(value, dict) or value.get("schema") != "terra.lod-input.v1":
        raise ValueError("Missing complete Native input schema")
    encoded = bytearray(b"terra.lod-input.v1\0")
    counts = {}
    total = 0
    sections = (("availableRoots", "roots"), ("availableDetails", "details"),
                ("unavailableDetails", "unavailable"), ("heightRanges", "heightRanges"))
    for tag, (name, label) in enumerate(sections, 1):
        rows = value.get(name)
        if not isinstance(rows, list):
            raise ValueError("Missing complete input section: " + name)
        counts[label] = len(rows)
        total += len(rows)
        if total > 16384:
            raise ValueError("Native input exceeds its row envelope")
        encoded.extend(struct.pack("<II", tag, len(rows)))
        previous = None
        for row in rows:
            if not isinstance(row, list) or len(row) != (6 if tag == 4 else 4):
                raise ValueError("Invalid Native input row")
            key = tuple(row[:4])
            if not (all(type(v) is int for v in key) and 0 <= key[0] <= 40 and
                    all(-2**31 <= v < 2**31 for v in key[1:])):
                raise ValueError("Invalid Native spatial key")
            if previous is not None and previous >= key:
                raise ValueError("Native keys are not canonical and unique")
            previous = key
            encoded.extend(struct.pack("<Iiii", *key))
            if tag == 4:
                low, high = row[4:]
                if not (type(low) in (int, float) and type(high) in (int, float) and
                        math.isfinite(low) and math.isfinite(high) and low <= high):
                    raise ValueError("Invalid Native height interval")
                encoded.extend(struct.pack("<dd", 0.0 if low == 0 else low, 0.0 if high == 0 else high))
    return {"schema": "terra.lod-input.v1", "digestAlgorithm": "sha256",
            "digest": hashlib.sha256(encoded).hexdigest(), "counts": counts}


def validate_capture(captured, selection):
    if not isinstance(captured, dict) or not isinstance(selection, dict):
        raise ValueError("Missing capture or consumed selection receipt")
    for name in ("selectionCallId", "controllerGeneration", "recordRevision", "heightRevision"):
        value = captured.get(name)
        if type(value) is not int or not 0 <= value <= 2**53 - 1 or value != selection.get(name):
            raise ValueError("Native operation mismatch: " + name)
    if not captured["selectionCallId"] or not captured["controllerGeneration"]:
        raise ValueError("Native operation has no lifetime identity")
    summary = input_summary(captured.get("input"))
    if summary != selection.get("input"):
        raise ValueError("Complete input digest/counts differ from the consumed receipt")
    counts = summary["counts"]
    size = 56 + 16 * (counts["roots"] + counts["details"] + counts["unavailable"]) + 32 * counts["heightRanges"]
    if captured.get("bytes") != size or captured.get("replayContexts") != 0:
        raise ValueError("Capture size mismatch or replay was armed")
    states = captured.get("heightStates", [])
    if not isinstance(states, list) or len(states) > 16:
        raise ValueError("Height-owner probe exceeds its bound")
    ranges = {tuple(row[:4]) for row in captured["input"]["heightRanges"]}
    owners = []
    for state in states:
        if not isinstance(state, dict):
            raise ValueError("Invalid height-owner probe")
        raw_key = state.get("key")
        if not (isinstance(raw_key, list) and len(raw_key) == 4 and
                all(type(v) is int for v in raw_key) and 0 <= raw_key[0] <= 40 and
                all(-2**31 <= v < 2**31 for v in raw_key[1:])):
            raise ValueError("Missing height-owner key")
        key = tuple(raw_key)
        if type(state.get("presentInInput")) is not bool or state["presentInInput"] != (key in ranges):
            raise ValueError("Height-owner input membership differs")
        if key not in ranges:
            continue
        flags = state.get("flags")
        allowed = 31 | (3 << 8) | (3 << 16) | (3 << 24)
        if type(flags) is not int or flags < 0 or flags & ~allowed:
            raise ValueError("Invalid height-owner flags")
        expected = {"present": bool(flags & 1), "rangeMatches": bool(flags & 4),
                    "producerRevisionCurrent": bool(flags & 8), "detailReady": bool(flags & 16),
                    "fragmentMask": (flags >> 8) & 3, "validMask": (flags >> 16) & 3,
                    "refinedMask": (flags >> 24) & 3}
        if any(type(state.get(name)) is not type(value) or state[name] != value for name, value in expected.items()):
            raise ValueError("Decoded height-owner state differs from flags")
        current = bool(flags & 2) and expected["present"] and expected["rangeMatches"] and expected["producerRevisionCurrent"]
        owners.append({"key": list(key), "current": current,
                       "completeValidFragments": (expected["fragmentMask"] & expected["validMask"]) == expected["validMask"]})
    return {"selectionCallId": captured["selectionCallId"], "input": summary, "heightOwners": owners}


def inspect_capture(folder):
    # Keep the ordinary functional verdict independent of evidence validity.
    from check_navigation import inspect
    ordinary = inspect(folder)
    receipt = json.loads((folder / "receipt.json").read_text())
    inputs = json.loads((folder / "inputs.json").read_text())
    errors, results = [], []
    declaration = inputs.get("inputCapture", {})
    if (declaration.get("productTimingEligible") is not False or
            declaration.get("sourceMetadataFrozen") is not False):
        errors.append("Missing live-input diagnostic declaration")
    if receipt.get("productTimingEligible") is not False:
        errors.append("Capture was mislabeled as product timing")
    if receipt.get("inputCapture") != declaration:
        errors.append("Capture declaration differs from the collection receipt")
    if not ordinary.get("inputsVerified") or not ordinary.get("collectionClosed"):
        errors.append("Input assets or closed collection could not be verified")
    for file in sorted(folder.glob("*/report.json")):
        report = json.loads(file.read_text())
        phases = []
        for index, phase in enumerate(report.get("phases", [])):
            if phase["name"] not in ("preparation", "settlement"):
                continue
            try:
                captured = phase.get("nativeInputCapture")
                if "heightKeys" in declaration and [row.get("key") for row in captured.get("heightStates", [])] != declaration["heightKeys"]:
                    raise ValueError("Height-owner probes differ from the declared keys")
                evidence = validate_capture(captured,
                    phase.get("final", {}).get("resourceInputs", {}).get("consumed"))
                phases.append({"phase": phase["name"], "index": index, "leg": phase.get("leg"), **evidence})
            except (AttributeError, KeyError, TypeError, ValueError) as error:
                errors.append(file.parent.name + "/" + phase["name"] + ": " + str(error))
        if len(phases) < 2 or report.get("status") != "collected":
            errors.append(file.parent.name + ": incomplete endpoint collection")
        if report.get("cleanup", {}).get("managedBytes") != 0:
            errors.append(file.parent.name + ": retained runtime resources")
        results.append({"run": file.parent.name, "backend": report.get("backend"), "phases": phases})
    if not results:
        errors.append("No captured browser runs")
    return {"schema": "terra.native-input-capture-evidence.v1", "captureEvidencePassed": not errors,
            "sdkProductAccepted": False, "productTimingEligible": False, "sourceMetadataFrozen": False,
            "ordinaryFunctionalAcceptance": ordinary, "results": results, "errors": errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = inspect_capture(args.directory)
    output = args.output or args.directory / "input-capture-acceptance.json"
    output.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"captureEvidencePassed": result["captureEvidencePassed"],
                      "ordinaryFunctionalPassed": result["ordinaryFunctionalAcceptance"]["passed"],
                      "sdkProductAccepted": False, "errors": result["errors"]}))
    if not result["captureEvidencePassed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
