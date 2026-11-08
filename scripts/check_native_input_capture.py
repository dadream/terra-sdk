#!/usr/bin/env python3
"""Validate read-only Native metadata evidence; never grant product acceptance."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import struct


def validate_fragment(fragment, captured, key):
    if not isinstance(fragment, dict) or fragment.get("key") != list(key):
        raise ValueError("Height fragment spatial owner differs")
    for name in ("selectionCallId", "controllerGeneration", "recordRevision", "heightRevision"):
        if type(fragment.get(name)) is not int or fragment[name] != captured[name]:
            raise ValueError("Height fragment operation differs: " + name)
    for name in ("fragment", "dimension", "sampleCount", "dataLevel", "contentRevision", "producerHeightRevision"):
        if type(fragment.get(name)) is not int or not 0 <= fragment[name] <= 2**53 - 1:
            raise ValueError("Invalid height fragment integer: " + name)
    count, dimension = fragment["sampleCount"], fragment["dimension"]
    if not (fragment["fragment"] <= 1 and 0 < count <= 65536 and dimension >= 1 and
            count == (dimension + 1) * (dimension + 2) // 2 and fragment["dataLevel"] <= key[0] and
            fragment["contentRevision"] <= fragment["producerHeightRevision"]):
        raise ValueError("Invalid height fragment size or provenance")
    for name in ("heightScale", "dataSpacing", "minimum", "maximum"):
        value = fragment.get(name)
        if type(value) not in (float, int) or not math.isfinite(value):
            raise ValueError("Invalid height fragment number: " + name)
    if fragment["heightScale"] <= 0 or fragment["dataSpacing"] < 0:
        raise ValueError("Invalid height fragment scale/spacing")
    samples = fragment.get("samples")
    if not (isinstance(samples, list) and len(samples) == count and
            all(type(value) is int and -2**31 <= value < 2**31 for value in samples)):
        raise ValueError("Missing complete height fragment samples")
    minimum = min(samples) * fragment["heightScale"]
    maximum = max(samples) * fragment["heightScale"]
    if minimum != fragment["minimum"] or maximum != fragment["maximum"]:
        raise ValueError("Height fragment interval differs from complete samples")
    encoded = (b"terra.height-fragment.v1\0" + struct.pack("<IId", dimension, count, fragment["heightScale"]) +
               struct.pack("<" + "i" * count, *samples))
    digest = fragment.get("sampleDigest")
    if not (isinstance(digest, str) and re.fullmatch(r"[0-9a-f]{64}", digest) and
            hashlib.sha256(encoded).hexdigest() == digest):
        raise ValueError("Height fragment SHA256 differs from complete samples")
    return {name: fragment[name] for name in ("fragment", "dimension", "sampleCount", "dataLevel", "contentRevision",
            "dataSpacing", "minimum", "maximum", "producerHeightRevision", "sampleDigest")}


def input_summary(value):
    if not isinstance(value, dict) or value.get("schema") != "terra.lod-input.v2":
        raise ValueError("Missing complete Native input schema")
    encoded = bytearray(b"terra.lod-input.v2\0")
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
            if not isinstance(row, list) or len(row) != (7 if tag == 4 else 4):
                raise ValueError("Invalid Native input row")
            key = tuple(row[:4])
            if not (all(type(v) is int for v in key) and 0 <= key[0] <= 40 and
                    all(-2**31 <= v < 2**31 for v in key[1:])):
                raise ValueError("Invalid Native spatial key")
            ordered_key = tuple(row[:5]) if tag == 4 else key
            if tag == 4 and (type(row[4]) is not int or not 0 <= row[4] <= 1):
                raise ValueError("Invalid Native height fragment")
            if previous is not None and previous >= ordered_key:
                raise ValueError("Native keys are not canonical and unique")
            previous = ordered_key
            encoded.extend(struct.pack("<Iiii", *key))
            if tag == 4:
                encoded.extend(struct.pack("<I", row[4]))
                low, high = row[5:]
                if not (type(low) in (int, float) and type(high) in (int, float) and
                        math.isfinite(low) and math.isfinite(high) and low <= high):
                    raise ValueError("Invalid Native height interval")
                encoded.extend(struct.pack("<dd", 0.0 if low == 0 else low, 0.0 if high == 0 else high))
    return {"schema": "terra.lod-input.v2", "digestAlgorithm": "sha256",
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
    size = 56 + 16 * (counts["roots"] + counts["details"] + counts["unavailable"]) + 36 * counts["heightRanges"]
    if captured.get("bytes") != size or captured.get("replayContexts") != 0:
        raise ValueError("Capture size mismatch or replay was armed")
    states = captured.get("heightStates", [])
    if not isinstance(states, list) or len(states) > 16:
        raise ValueError("Height-owner probe exceeds its bound")
    ranges = {}
    for row in captured["input"]["heightRanges"]:
        ranges.setdefault(tuple(row[:4]), {})[row[4]] = row[5:]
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
        fragments = state.get("fragments")
        if not isinstance(fragments, list) or [row.get("fragment") for row in fragments if isinstance(row, dict)] != [
                f for f in range(2) if expected["fragmentMask"] & (1 << f)]:
            raise ValueError("Height fragment payloads differ from owner mask")
        payloads = [validate_fragment(row, captured, key) for row in fragments]
        if any((row["producerHeightRevision"] == captured["heightRevision"]) != expected["producerRevisionCurrent"]
               for row in payloads):
            raise ValueError("Height fragment producer revision differs")
        if expected["rangeMatches"] and {row["fragment"]: [row["minimum"], row["maximum"]] for row in payloads} != ranges[key]:
            raise ValueError("Consumed fragment ranges differ from complete samples")
        current = bool(flags & 2) and expected["present"] and expected["rangeMatches"] and expected["producerRevisionCurrent"]
        owners.append({"key": list(key), "current": current,
                       "completeValidFragments": (expected["fragmentMask"] & expected["validMask"]) == expected["validMask"],
                       "fragments": payloads})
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
    return {"schema": "terra.native-input-capture-evidence.v2", "captureEvidencePassed": not errors,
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
