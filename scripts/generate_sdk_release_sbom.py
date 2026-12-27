#!/usr/bin/env python3
"""Generate a deterministic SPDX 2.3 inventory for Terra SDK archives."""

import argparse
import hashlib
import json
import pathlib
import subprocess
from datetime import datetime, timezone
from sdk_release_assets import ARCHIVES, LIGHTWEIGHT, filename, lightweight_checksums, release_targets


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def git_value(root, *arguments):
    return subprocess.check_output(
        ["git", "-C", str(root), *arguments], text=True
    ).strip()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release-dir", required=True, type=pathlib.Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--root", required=True, type=pathlib.Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--lightweight", action="store_true", default=True)
    mode.add_argument("--reference", dest="lightweight", action="store_false")
    args = parser.parse_args()

    release_dir = args.release_dir.resolve()
    root = args.root.resolve()
    manifest = json.loads((release_dir / "release_manifest.json").read_text())
    targets = release_targets(manifest, args.lightweight)

    commit = git_value(root, "rev-parse", "HEAD")
    commit_epoch = int(
        git_value(root, "show", "-s", "--format=%ct", "HEAD")
    )
    created = datetime.fromtimestamp(commit_epoch, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    namespace = (
        "https://github.com/dadream/terra-sdk/releases/"
        f"spdx/v{args.version}/{commit}"
    )
    if args.lightweight:
        namespace += "/lightweight-" + "-".join(targets)
    packages = []
    for kind in targets:
        suffix, purpose = ARCHIVES[kind]
        identifier = "SPDXRef-Package-" + suffix
        archive = release_dir / filename(kind, args.version)
        if not archive.is_file() or archive.name != manifest[kind + "_archive"]:
            raise SystemExit(f"Missing release archive: {archive}")
        digest = sha256(archive)
        if digest != manifest[kind + "_sha256"]:
            raise SystemExit(f"Release hash mismatch: {archive}")
        if kind in LIGHTWEIGHT:
            lightweight_checksums(archive, kind, root)
        license_id = "MIT" if kind in LIGHTWEIGHT else "NOASSERTION"
        packages.append(
            {
                "SPDXID": identifier,
                "name": archive.name.removesuffix(".tar.gz").removesuffix(".tgz"),
                "versionInfo": args.version,
                "packageFileName": archive.name,
                # A portable site release may be mirrored without a GitHub release.
                "downloadLocation": "NOASSERTION" if args.lightweight else (
                    "https://github.com/dadream/terra-sdk/releases/download/"
                    f"v{args.version}/{archive.name}"
                ),
                "filesAnalyzed": False,
                "checksums": [
                    {"algorithm": "SHA256", "checksumValue": digest}
                ],
                "licenseConcluded": license_id,
                "licenseDeclared": license_id,
                "copyrightText": "NOASSERTION",
                "summary": purpose,
                "licenseComments": "See the MIT license in LICENSE." if kind in LIGHTWEIGHT else (
                    "The archive contains components under their upstream terms. "
                    "See LICENSE, NOTICE, spacelib/COPYING, and ratman/LICENSE."
                ),
            }
        )

    document = {
        "spdxVersion": "SPDX-2.3",
        "dataLicense": "CC0-1.0",
        "SPDXID": "SPDXRef-DOCUMENT",
        "name": f"Terra SDK {args.version} release inventory",
        "documentNamespace": namespace,
        "creationInfo": {
            "created": created,
            "creators": ["Tool: generate_sdk_release_sbom.py"],
        },
        "documentDescribes": [package["SPDXID"] for package in packages],
        "packages": packages,
    }
    output = release_dir / f"terra-sdk-{args.version}.spdx.json"
    output.write_text(
        json.dumps(document, ensure_ascii=True, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    print(output)


if __name__ == "__main__":
    main()
