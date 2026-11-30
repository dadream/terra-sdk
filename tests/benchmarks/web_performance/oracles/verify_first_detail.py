"""Check which pixels actually sample current-source detail in W3's first detailed cut."""
import base64
import fcntl
import io
import json
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import run as benchmark


def first_pixels(mask, reference, generation):
    with Image.open(mask) as img, Image.open(reference) as expected:
        w, h = img.size
        if img.size != expected.size:
            raise ValueError('First detail and terrain reference viewports differ')
        center = img.crop((w//2-20,h//2-20,w//2+20,h//2+20))
        counts = img.getcolors(w*h)
        detail = sum(n for n,(level,src,coverage,_) in counts if coverage and level>1)
        center_detail = sum(n for n,(level,src,coverage,_) in center.getcolors(1600) if coverage and level>1)
        wrong = sum(n for n,(level,src,coverage,_) in counts if coverage and src != generation+1)
        missing = ImageChops.subtract(expected.getchannel('B'), img.getchannel('B'))
        return dict(detailPixels=detail, centerDetailPixels=center_detail, wrongSourcePixels=wrong,
                    missingCoveragePixels=sum(missing.histogram()[1:]))


def verify(parser, args):
    if args.route != 'W3' or args.group != 'I' or args.acquire or not args.geometry_dir:
        parser.error('An offline W3 imagery replay with reference geometry is required')
    output = benchmark.OUTPUT
    subprocess.run(['mountpoint', '-q', output], check=True)
    next(output.iterdir())
    with (output/'.web-performance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        probe = Path(tempfile.mkdtemp(prefix='first-detail-', dir=output))
        harness = probe / 'web_performance'
        harness.mkdir()
        for path in benchmark.HERE.iterdir():
            if path.suffix in ('.js', '.py'):
                shutil.copyfile(path, harness/path.name)
        (probe/'navigation').mkdir()
        shutil.copyfile(benchmark.HERE.parent/'navigation/scenarios.js', probe/'navigation/scenarios.js')
        browser = harness/'browser.js'
        source = browser.read_text()
        arrival = '  async function settle(name,origin) {'
        render = '    if (lastChange !== scene.snapshot)'
        if source.count(arrival) != 1 or source.count(render) != 1:
            raise ValueError('Could not locate arrival and submission in the visual harness')
        source = source.replace(arrival, """  let witnessPhase
  async function settle(name,origin) {
    if (name.startsWith('measure-')) witnessPhase = name""")
        source = source.replace(render, """    if (witnessPhase === phase && !report.firstDetail && !pipeline.fading &&
        spec.images === scene.images && spec.viewVersion === nav.version &&
        spec.draws.some(d => d.visible && d.bindings.some(b => Number(b.texture.split('/')[2]) > 0))) {
      report.firstDetail = {cut:spec.id, ...window.coverageMask(scene)}
    }
""" + render)
        browser.write_text(source)
        benchmark.HERE = harness
        benchmark.LOADED_HARNESS = benchmark.harness_digest()
        before = set(output.glob('performance-W3-I-*'))
        benchmark.run(parser, args)
        run, = set(output.glob('performance-W3-I-*')) - before
        measured = json.loads((run/'measurements.json').read_text())
        witness = measured['firstDetail']
        png = base64.b64decode(witness['png'].split(',', 1)[1], validate=True)
        (probe/'first-detail-mask.png').write_bytes(png)
        pixels = first_pixels(io.BytesIO(png), args.geometry_dir/'measure-reverse-0-mask.png', witness['source'])
        expected = sum(int(n) for level,n in witness['histogram'].items() if int(level)>0)
        checks = json.loads((run/'reference.json').read_text())['measure-reverse-0']
        result = dict(run=run.name, release=measured['config']['release'], cut=witness['cut'],
                      source=witness['source'], levels=witness['histogram'], terminalReference=checks, **pixels)
        (probe/'report.json').write_text(json.dumps(result, indent=2)+'\n')
        print(probe/'report.json', flush=True)
        if (not measured['completed'] or pixels['detailPixels'] != expected or not expected or pixels['wrongSourcePixels']
                or pixels['missingCoveragePixels'] or checks['missingPixels']
                or not checks['sameView'] or not checks['sameTopology'] or not checks['pixels']['matched']):
            raise ValueError('Submitted imagery did not pass the source, coverage or terminal reference checks')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    parser, args = benchmark.arguments()
    verify(parser, args)
