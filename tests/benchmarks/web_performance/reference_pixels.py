"""Freeze reference color patches from a verified imagery-only run and compare later screenshots."""
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageStat


def pixels(screen, mask, points=None):
    with Image.open(screen) as screenshot, Image.open(mask) as coverage:
        image = screenshot.convert('RGB')
        coverage = coverage.getchannel('B')
        bounds = coverage.getbbox()
        if not bounds:
            raise ValueError('No reference surface was drawn')
        if points is None:
            x0,y0,x1,y1 = bounds
            points = [(round(x0+(x1-x0-1)*x),round(y0+(y1-y0-1)*y))
                      for x,y in ((.5,.5),(.1,.5),(.9,.5),(.5,.1),(.5,.9))]
        result = []
        for x,y in points:
            box = (x-2,y-2,x+3,y+3)
            if coverage.crop(box).getextrema() != (255,255):
                raise ValueError('Reference patch lacks full terrain coverage')
            mean = ImageStat.Stat(image.crop(box)).mean
            result.append({'point':[x,y],'rgb':mean})
        return result


def write_reference(folder, checks, measured, config):
    samples = {}
    for phase in measured['phases']:
        name = phase['name']
        if not name.startswith('measure-'):
            continue
        proof = checks[name]
        if not (proof['sameView'] and proof['sameTopology'] and proof['missingPixels']==0):
            raise ValueError('Reference image has a different camera, mesh or coverage')
        ceiling = phase.get('limitedFromMs') is not None and phase['state']['sourceLimited']
        if not (phase['stable'] or ceiling) or phase['state'].get('error'):
            raise ValueError('Reference image has not reached its terminal quality')
        screen = folder/(name+'.png')
        samples[name] = {'patches':pixels(screen,folder/(name+'-mask.png')),
                         'imageSha256':hashlib.sha256(screen.read_bytes()).hexdigest()}
    if not samples:
        raise ValueError('Reference lacks measured phases')
    return {'route':config['traceSha256'],'source':config['source'],'referenceRelease':config['release'],
            'folder':str(folder),'samples':samples}


def compare(folder, gold, label):
    reference = gold['samples'][label]
    # Check the actual archived screenshot in addition to the stored patch colors.
    original = Path(gold['folder'])/(label+'.png')
    if hashlib.sha256(original.read_bytes()).hexdigest()!=reference['imageSha256']:
        raise ValueError('Reference screenshot digest mismatch')
    expected = reference['patches']
    actual = pixels(folder/(label+'.png'), folder/(label+'-mask.png'), [p['point'] for p in expected])
    error = max(abs(x-y) for a,b in zip(expected,actual) for x,y in zip(a['rgb'],b['rgb']))
    return {'maximumChannelDifference':error,'actual':actual,'matched':error<=6}
