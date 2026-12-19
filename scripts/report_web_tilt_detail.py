"""Compare saved tilt witnesses at the same pose without another GPU readback.

Only marginal histograms survive the browser run. Report a lower bound, never
an exact spatial match or a claim about the same object on moving terrain.
"""
import argparse
import json
import math
from pathlib import Path


def histogram(witness):
    fg = witness['foreground']
    pixels = fg['pixels']
    if type(pixels) is not int or pixels <= 0 or fg['covered'] != pixels:
        raise ValueError('Expected a fully covered foreground')
    levels = {}
    for key, count in fg['imagery'].items():
        level = int(key)
        if (not 0 <= level <= 254 or str(level) != key or
                type(count) is not int or count < 0):
            raise ValueError('Invalid foreground histogram')
        if count:
            levels[level] = count
    if sum(levels.values()) != pixels:
        raise ValueError('Foreground counts do not match the sample area')
    return levels


def minimum_behind(current, final, gap):
    # Of all pixels currently at level k or below, at most the number
    # finishing below k + gap can avoid a gap of this size. Use the largest
    # bound across k, since different thresholds can count the same pixels.
    return max(sum(n for level, n in current.items() if level <= k) -
               sum(n for level, n in final.items() if level < k + gap)
               for k in current)


def analyze(case):
    if (case['schema'] != 'terra.ux-streaming-eval.v1' or
            case['scenario'] != 'ux-tilt-horizon' or not case['harnessPassed']):
        raise ValueError('Expected a completed tilt replay')
    points = case['checkpoints']
    end = points['settled']
    if not end['executed'] or not end['view'] or not points['release']['executed']:
        raise ValueError('Missing release or settled witness')
    final = histogram(end)
    total = sum(final.values())
    start = points['release']['at']
    if not math.isfinite(start):
        raise ValueError('Invalid release time')
    result = {}
    for name in ('release', 'plus500ms', 'plus1500ms', 'plus3000ms', 'settled'):
        w = points[name]
        if not w['executed']:
            result[name] = {'unavailable': w.get('skippedReason') or 'skipped'}
            continue
        if w['view'] != end['view']:
            raise ValueError(f'{name} camera differs from settled camera')
        levels = histogram(w)
        if sum(levels.values()) != total or not math.isfinite(w['at']) or w['at'] < start:
            raise ValueError(f'{name} has a different sample area or invalid time')
        result[name] = dict(elapsedMs=round(w['at'] - start, 1), levels=levels,
                            atLeastOneLevel=minimum_behind(levels, final, 1),
                            atLeastTwoLevels=minimum_behind(levels, final, 2))
    return dict(profile=case['networkProfile'], pixels=total, checkpoints=result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cases', nargs='+', type=Path, help='Saved ux-tilt-horizon case.json files')
    parser.add_argument('--check-at', choices=('plus500ms', 'plus1500ms', 'plus3000ms'),
                        help='Exit 1 for a proven two-level deficit at this checkpoint')
    args = parser.parse_args()
    rows = []
    detected = False
    for path in args.cases:
        try:
            row = analyze(json.loads(path.read_bytes()))
            if args.check_at:
                sample = row['checkpoints'][args.check_at]
                if 'unavailable' in sample:
                    raise ValueError(f'{args.check_at} unavailable')
                detected |= sample['atLeastTwoLevels'] > 0
            rows.append(dict(path=str(path), **row))
        except (OSError, KeyError, TypeError, ValueError, AttributeError, OverflowError) as error:
            parser.error(f'{path}: {error}')
    print(json.dumps(rows, indent=2))
    return int(detected)


if __name__ == '__main__':
    raise SystemExit(main())
