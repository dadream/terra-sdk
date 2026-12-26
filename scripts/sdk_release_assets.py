"""Shared archive names and file checks for SDK release inventories."""

import hashlib
import json
import tarfile


# Distinguish the current lightweight Mini Program from the legacy package
# in the combined Native release. A legacy package keeps its upstream terms.
ARCHIVES = {
    'web': ('DesktopWeb', 'Standalone desktop Web SDK'),
    'npm': ('WebNpm', '@terra/sdk ES module and browser assets'),
    'source': ('LightweightSource', 'Self-contained lightweight SDK sources'),
    'mini': ('LightweightMiniProgram', 'Lightweight WeChat Mini Program SDK'),
    'native': ('Native', 'Linux C++14/C ABI SDK'),
    'miniprogram': ('WebMiniProgram', 'Legacy WebAssembly, WebGL and WeChat Mini Program runtime'),
}
LIGHTWEIGHT = ('web', 'npm', 'source', 'mini')
COMBINED = ('web', 'npm', 'native', 'miniprogram')


def filename(kind, version):
    suffix = 'tgz' if kind == 'npm' else 'tar.gz'
    return f'terra-sdk-{version}-{kind}.{suffix}'


def release_targets(manifest, lightweight):
    required = LIGHTWEIGHT[:3] if lightweight else COMBINED
    targets = tuple(manifest.get('targets', ()))
    if (targets != required and not (lightweight and targets == LIGHTWEIGHT)) or (
            {k.removesuffix('_archive') for k in manifest if k.endswith('_archive')} != set(targets)):
        raise SystemExit('Unexpected SDK release target set')
    return targets


def lightweight_checksums(archive, kind, root):
    prefix = 'package/' if kind == 'npm' else ''
    checksums = {}
    with tarfile.open(archive, 'r:gz') as package:
        for member in package:
            name = member.name.removeprefix(prefix)
            if (not member.isfile() or member.name != prefix + name or name in checksums
                    or set(name.split('/')).intersection(('', '.', '..'))):
                raise SystemExit(f'Unexpected entry in {archive.name}: {member.name}')
            checksums[name] = hashlib.sha256(package.extractfile(member).read()).hexdigest()
    license_names = {name for name in checksums if name.split('/')[-1].split('.')[0].upper()
                     in ('LICENSE', 'LICENCE', 'NOTICE', 'COPYING')}
    expected = hashlib.sha256((root / 'sdk/LICENSE').read_bytes()).hexdigest()
    if license_names != {'LICENSE'} or checksums['LICENSE'] != expected:
        raise SystemExit(f'Expected one copy of sdk/LICENSE in {archive.name}')
    if kind in ('web', 'npm'):
        files = json.loads((root / 'scripts/lightweight_web_files.json').read_text())
        if set(checksums) != {'manifest.json', *files}:
            raise SystemExit(f'Unexpected Web package files in {archive.name}')
    return checksums
