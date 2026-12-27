#!/usr/bin/env python3
"""Validate the immutable metadata associated with an SDK release tag."""

import argparse
import hashlib
import json
import pathlib
import re
import tarfile
from sdk_release_assets import LIGHTWEIGHT, filename as archive_name, lightweight_checksums, release_targets


TAG_PATTERN = re.compile(
    r"^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$"
)


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def cmake_version(root):
    content = (root / "CMakeLists.txt").read_text(encoding="utf-8")
    match = re.search(r"project\(TerraSdk VERSION ([^ )]+)", content)
    if not match:
        raise SystemExit("Unable to read Terra SDK version from CMakeLists.txt")
    return match.group(1)


def validate_archive(path, root_name):
    with tarfile.open(path, "r:gz") as archive:
        names = archive.getnames()
    if not names or any(
        name != root_name and not name.startswith(root_name + "/")
        for name in names
    ):
        raise SystemExit(
            f"Archive {path.name} contains an unexpected top-level path"
        )
    required = {
        f"{root_name}/FILES",
        f"{root_name}/release_manifest.json",
    }
    missing = required.difference(names)
    if missing:
        raise SystemExit(
            f"Archive {path.name} is missing: {', '.join(sorted(missing))}"
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", required=True)
    parser.add_argument("--release-dir", required=True, type=pathlib.Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--lightweight", action="store_true", default=True)
    mode.add_argument("--reference", dest="lightweight", action="store_false")
    parser.add_argument(
        "--root",
        default=pathlib.Path(__file__).resolve().parents[1],
        type=pathlib.Path,
    )
    args = parser.parse_args()

    if not TAG_PATTERN.fullmatch(args.tag):
        raise SystemExit(f"Release tag must use vMAJOR.MINOR.PATCH: {args.tag}")
    version = args.tag[1:]
    root = args.root.resolve()
    release_dir = args.release_dir.resolve()
    project_version = cmake_version(root)
    if project_version != version:
        raise SystemExit(
            f"Tag {args.tag} does not match CMake project version {project_version}"
        )

    manifest_path = release_dir / "release_manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if (
        manifest.get("schema") != "terra.sdk-release.v1"
        or manifest.get("sdk_version") != version
    ):
        raise SystemExit("Release manifest schema or version does not match the tag")

    targets = release_targets(manifest, args.lightweight)
    archives = [(kind, manifest[kind + "_archive"], manifest[kind + "_sha256"]) for kind in targets]
    found = {item.name for suffix in ("*.tar.gz", "*.tgz") for item in release_dir.glob(suffix)}
    if found != {name for _, name, _ in archives}:
        raise SystemExit("Directory contains missing or undeclared release archives")
    if not re.fullmatch("[a-f0-9]{64}", manifest.get("web_release_id", "")):
        raise SystemExit("Expected the SDK release identity")
    contents = {}
    for kind, filename, expected in archives:
        expected_name = archive_name(kind, version)
        if filename != expected_name:
            raise SystemExit(f"Unexpected {kind} archive name: {filename}")
        archive = release_dir / filename
        if checksum(archive) != expected:
            raise SystemExit(f"SHA256 mismatch for {filename}")
        if kind in LIGHTWEIGHT:
            contents[kind] = lightweight_checksums(archive, kind, root)
        if kind == "source":
            with tarfile.open(archive) as package:
                sources = json.load(package.extractfile("sources.json"))
                files = {key: value for key, value in contents[kind].items() if key != "sources.json"}
                if sources.get("version") != version or sources.get("files") != files:
                    raise SystemExit("Source archive differs from its input file list")
                inputs = {name for group in sources["groups"].values() for name in group}
                if ("mini" in targets) != ("mini" in sources["groups"]) or "native" in sources["groups"]:
                    raise SystemExit("Source targets differ from the lightweight distribution")
                if any(name.startswith("sdk/lightweight/") or
                       ("mini" not in targets and name.startswith("adapters/miniprogram/"))
                       for name in inputs):
                    raise SystemExit("Undeclared platform source in the public archive")
                if inputs | {"CMakeLists.txt", "README.md", "LICENSE"} != set(files):
                    raise SystemExit("Unexpected source archive inputs")
                if any(checksum(root / name) != files[name] for name in inputs):
                    raise SystemExit("Source archive inputs differ from this checkout")
        if kind == "web":
            with tarfile.open(archive) as package:
                web = json.load(package.extractfile("manifest.json"))
                npm = json.load(package.extractfile("package.json"))
                if (npm["name"], npm["license"], npm["version"]) != ("@terra/sdk", "MIT", version):
                    raise SystemExit("Unexpected npm package identity")
                if (web["version"],web["abi"],web["protocol"]) != (version,manifest["web_abi"],manifest["web_worker_protocol"]):
                    raise SystemExit("Standalone Web manifest differs from release")
                if sorted(package.getnames()) != sorted(["manifest.json", *web["files"]]):
                    raise SystemExit("Standalone Web archive differs from its file list")
                for member, expected in web["files"].items():
                    if hashlib.sha256(package.extractfile(member).read()).hexdigest() != expected:
                        raise SystemExit(f"Standalone Web file checksum mismatch: {member}")
        elif kind not in LIGHTWEIGHT:
            validate_archive(archive, filename.removesuffix(".tar.gz"))

    if contents["npm"] != contents["web"]:
        raise SystemExit("Installed npm payload differs from standalone Web package")
    if "mini" in targets and contents["mini"]["wasm/terra_sdk.wasm"] != contents["web"]["terra_sdk.wasm"]:
        raise SystemExit("Lightweight Mini Program and Web Wasm hashes differ")

    sums_path = release_dir / "SHA256SUMS"
    sums = sums_path.read_text(encoding="utf-8").splitlines()
    if sorted(sums) != sorted(f"{expected}  {filename}" for _, filename, expected in archives):
        raise SystemExit("SHA256SUMS does not match the release manifest")

    sbom_path = release_dir / f"terra-sdk-{version}.spdx.json"
    sbom = json.loads(sbom_path.read_text(encoding="utf-8"))
    if sbom.get("spdxVersion") != "SPDX-2.3":
        raise SystemExit("Release inventory is not SPDX 2.3 JSON")
    spdx_checksums = {}
    licenses = {name: "MIT" if kind in LIGHTWEIGHT else "NOASSERTION" for kind, name, _ in archives}
    for package in sbom.get("packages", []):
        location = package.get("downloadLocation", "")
        filename = package.get("packageFileName")
        if (package.get("versionInfo") != version or filename in spdx_checksums or
                (location != "NOASSERTION" and location.rsplit("/", 1)[-1] != filename)):
            raise SystemExit("Unexpected SPDX package metadata")
        if filename not in licenses or any(package.get(field) != licenses[filename]
                                            for field in ("licenseDeclared", "licenseConcluded")):
            raise SystemExit(f"Unexpected SPDX license for {filename}")
        for item in package.get("checksums", []):
            if item.get("algorithm") == "SHA256":
                spdx_checksums[filename] = item.get("checksumValue")
    if spdx_checksums != {
        filename: expected for _, filename, expected in archives
    }:
        raise SystemExit("SPDX package checksums do not match release archives")

    notes = root / "docs" / "releases" / f"{args.tag}.md"
    if not notes.is_file() or not notes.read_text(encoding="utf-8").strip():
        raise SystemExit(f"Missing release notes: {notes}")

    print(f"Terra SDK release metadata verified for {args.tag}.")


if __name__ == "__main__":
    main()
