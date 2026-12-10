"""Read the expected desktop resource budget from a Web release."""
import hashlib
import json

MIB = 1024 ** 2
LEGACY_DESKTOP_BUDGET_BYTES = {'cpu': 184 * MIB, 'gpu': 168 * MIB, 'framebuffer': 32 * MIB}


def release_desktop_budget(directory, release):
    files = release['files']
    files_digest = hashlib.sha256(json.dumps(files, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    manifest = (directory / 'web/manifest.json').read_bytes()
    if files_digest != release['id'] or hashlib.sha256(manifest).hexdigest() != files['web/manifest.json']:
        raise ValueError('Web release manifest digest mismatch')
    budget = json.loads(manifest).get('desktopBudgetBytes', LEGACY_DESKTOP_BUDGET_BYTES)
    if (type(budget) is not dict or budget.keys() != LEGACY_DESKTOP_BUDGET_BYTES.keys()
            or any(type(value) is not int or value <= 0 for value in budget.values())):
        raise ValueError('Invalid desktop resource budget in the Web release manifest')
    return budget
