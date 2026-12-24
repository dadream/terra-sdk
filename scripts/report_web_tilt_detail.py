"""Compare saved tilt witnesses at the same pose without another GPU readback.

Paired samples compare the same screen positions, not the same objects on
changing terrain. Older runs provide histogram lower bounds only.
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


def worst_cells(grid, pixels, one, two):
    """Use actual cell areas. Framebuffer dimensions can differ from CSS pixels."""
    if grid is None:
        return {'unavailable': 'not-recorded'}
    width, height = grid['width'], grid['height']
    if (type(width) is not int or type(height) is not int or min(width, height) <= 0
            or width * height != pixels):
        raise ValueError('Invalid foreground grid dimensions')
    columns, rows = min(16, width), min(8, height)

    def spans(size, bins):
        # Inverse of floor(pixel * bins / size) in compareTiltForeground.
        edges = [(i * size + bins - 1) // bins for i in range(bins + 1)]
        return [b - a for a, b in zip(edges, edges[1:])]

    areas = [x * y for y in spans(height, rows) for x in spans(width, columns)]
    result = dict(columns=columns, rows=rows, origin='bottom-left')
    upper = areas
    for key, total in (('atLeastOneLevel', one + two), ('atLeastTwoLevels', two)):
        counts = grid[key]
        if (not isinstance(counts, list) or len(counts) != len(areas)
                or any(type(v) is not int or not 0 <= v <= bound for v, bound in zip(counts, upper))
                or sum(counts) != total):
            raise ValueError('Foreground grid contradicts paired pixel counts')
        i = max(range(len(areas)), key=lambda i: counts[i] / areas[i])
        result[key] = dict(column=i % columns, row=i // columns, pixels=areas[i], behind=counts[i],
                           percent=round(100 * counts[i] / areas[i], 6))
        upper = counts
    return result


def analyze(case):
    if (case['schema'] != 'terra.ux-streaming-eval.v1' or
            case['scenario'] != 'ux-tilt-horizon' or not case['harnessPassed']):
        raise ValueError('Expected a completed tilt replay')
    points = case['checkpoints']
    end = points['settled']
    if not end['executed'] or not end['view']:
        raise ValueError('Missing settled witness')
    final = histogram(end)
    total = sum(final.values())
    release = points.get('release') or {}
    release_at = case.get('metrics', {}).get('coldTilt', {}).get('releaseAt')
    start = release_at
    if start is None and release.get('executed'):
        start = release['at']  # Historical witness completion clock only.
    if start is not None and not math.isfinite(start):
        raise ValueError('Invalid release time')
    pairs = end.get('screenDetail')
    result = {}
    for name in ('release', 'plus500ms', 'plus1500ms', 'plus3000ms', 'settled'):
        w = points.get(name) or {}
        if not w.get('executed'):
            result[name] = {'unavailable': w.get('skippedReason') or 'skipped'}
            continue
        pair = None if pairs is None or name == 'settled' else pairs.get(name, {'unavailable': 'missing pair'})
        reason = (pair or {}).get('unavailable')
        if w.get('all', {}).get('wrongSource') or end.get('all', {}).get('wrongSource'):
            reason = 'incorrect-source'
        if reason:
            result[name] = {'unavailable': reason, 'sampleAt': w.get('sampleAt')}
            if reason == 'incomplete-foreground':
                result[name]['coverage'] = dict(pixels=total, covered=w['foreground']['covered'])
            continue
        if w['view'] != end['view']:
            raise ValueError(f'{name} camera differs from settled camera')
        levels = histogram(w)
        at = w.get('sampleAt', w['at'])
        if (sum(levels.values()) != total or not math.isfinite(at) or not math.isfinite(w['at'])
                or at > w['at'] or (start is not None and at < start)):
            raise ValueError(f'{name} has a different sample area or invalid time')
        row = result[name] = dict(elapsedMs=None if start is None else round(at - start, 1),
                                  sampleAt=w.get('sampleAt'), witnessAt=w['at'], levels=levels,
                                  atLeastOneLevel=minimum_behind(levels, final, 1),
                                  atLeastTwoLevels=minimum_behind(levels, final, 2))
        if pair is not None:
            one, two = pair['exactlyOneLevel'], pair['atLeastTwoLevels']
            if (type(one) is not int or type(two) is not int or min(one, two) < 0 or
                    one + two > total or one + two < row['atLeastOneLevel'] or
                    two < row['atLeastTwoLevels'] or pair['pixels'] != total
                    or pair.get('atLeastOneLevel', one + two) != one + two):
                raise ValueError(f'{name} screen pairing contradicts histogram')
            row['sameScreen'] = dict(pixels=total, exactlyOneLevel=one, atLeastOneLevel=one + two, atLeastTwoLevels=two,
                                     atLeastOneLevelPct=round(100 * (one + two) / total, 6),
                                     exactlyOneLevelPct=round(100 * one / total, 6),
                                     atLeastTwoLevelsPct=round(100 * two / total, 6))
            if name == 'plus1500ms':
                row['sameScreen']['worstCells'] = worst_cells(pair.get('localGrid'), total, one, two)
    return dict(profile=case['networkProfile'], pixels=total, releaseAt=release_at,
                elapsedOrigin='releaseAt' if release_at is not None else
                ('legacyReleaseWitnessAt' if start is not None else 'unknown'),
                comparison='fixed screen positions, terrain features may move' if pairs is not None else
                'histogram lower bounds only', checkpoints=result)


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
                detected |= sample.get('sameScreen', sample)['atLeastTwoLevels'] > 0
            rows.append(dict(path=str(path), **row))
        except (OSError, KeyError, TypeError, ValueError, AttributeError, OverflowError) as error:
            parser.error(f'{path}: {error}')
    print(json.dumps(rows, indent=2))
    return int(detected)


if __name__ == '__main__':
    raise SystemExit(main())
