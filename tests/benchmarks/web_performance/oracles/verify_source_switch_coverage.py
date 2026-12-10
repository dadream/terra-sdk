"""Verify a native W1X source switch with frozen inputs and two source references."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops

from verify_joint_flight_coverage import benchmark, hardware_webgl, replace_hook
from reference_pixels import pixels
from routes import ROUTES
from run_queued_replay import hardware_replay_slot


HERE = Path(__file__).resolve().parent
START_REFERENCE = 'measure-return-global'
SWITCH_PHASE = 'measure-beijing-near'
SOURCES = {'blue-marble': 'tianditu-img-c', 'tianditu-img-c': 'blue-marble'}


def read(path):
    return json.loads(path.read_bytes())


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verified_reference(folder, trace, source, labels):
    receipt_path, colors_path = folder/'receipt.json', folder/'colors.json'
    receipt, colors = read(receipt_path), read(colors_path)
    if (not receipt['usable'] or (receipt['traceSha256'], receipt['source']) != (trace, source)
            or (colors['route'], colors['source']) != (trace, source)):
        raise ValueError('Source-switch reference does not match the frozen trace or imagery source')
    endpoints = {entry['name']: entry for entry in receipt['endpoints']}
    samples = {}
    for label in labels:
        endpoint, color = endpoints[label], colors['samples'][label]
        mask = folder/(label+'-mask.png')
        screen = Path(colors['folder'])/(label+'.png')
        if (not endpoint['stable'] or not endpoint['terrain'] or endpoint['error']
                or sha(mask) != receipt['files'][mask.name] or sha(screen) != color['imageSha256']):
            raise ValueError('Unsigned or unusable source-switch reference at ' + label)
        expected = color['patches']
        if pixels(screen, mask, [patch['point'] for patch in expected]) != expected:
            raise ValueError('Frozen source-switch screenshot differs from its color reference')
        samples[label] = (endpoint, mask, expected)
    return {'source':source, 'geometrySha256':sha(receipt_path), 'colorsSha256':sha(colors_path)}, samples


def initial_reference(folder, start):
    endpoint, mask, expected = start[START_REFERENCE]
    actual = read(folder/'switch-initial-phase.json')
    current_mask = folder/'switch-initial-mask.png'
    with Image.open(mask) as reference, Image.open(current_mask) as current:
        lost = ImageChops.subtract(reference.getchannel('B'),current.getchannel('B'))
        missing = sum(lost.histogram()[1:])
    observed = pixels(folder/'switch-initial.png', current_mask, [patch['point'] for patch in expected])
    maximum = max(abs(a-b) for actual_patch, expected_patch in zip(observed, expected)
                  for a,b in zip(actual_patch['rgb'], expected_patch['rgb']))
    return {'sameView':benchmark.same_view(actual['view'], endpoint['view']),
            'sameTopology':actual['topology']['sha256'] == endpoint['topology']['sha256'],
            'missingPixels':missing,
            'pixels':{'maximumChannelDifference':maximum, 'matched':maximum<=6, 'actual':observed}}


def prepare(probe):
    destination = probe/'web_performance'
    destination.mkdir()
    for file in benchmark.HERE.iterdir():
        if file.suffix in ('.py','.js'):
            shutil.copyfile(file, destination/file.name)
    (probe/'navigation').mkdir()
    shutil.copyfile(benchmark.HERE.parent/'navigation/scenarios.js',probe/'navigation/scenarios.js')
    run = destination/'run.py'
    code = replace_hook(run.read_text(), 'ROOT = Path(__file__).resolve().parents[3]',
                        f'ROOT = Path({str(benchmark.ROOT)!r})')
    run.write_text(code)
    browser = destination/'browser.js'
    code = (HERE/'source_switch_coverage.js').read_text() + '\n' + browser.read_text()
    setup = '  let switchedAt,firstNewSourceCut'
    code = replace_hook(code, setup, setup + """
  let requestedSource, switchReceipt
  report.sourceSwitches = {}
""")
    submitted = '    const spec = pipeline.displayedCut.spec'
    code = replace_hook(code, submitted, """    const plan = pipeline.displayedCut, spec = plan.spec
    if (switchReceipt && spec.images === requestedSource && !switchReceipt.firstCut) {
      const proof = verifyFirstSourceBindings(pipeline, plan, requestedSource, switchReceipt.version)
      switchReceipt.firstCut = {id:spec.id, at:end, ...proof}
      switchReceipt.wrongSource = !proof.draws || !proof.bindings || proof.wrongBindings !== 0
    } else if (switchReceipt?.firstCut && spec.images !== requestedSource) {
      switchReceipt.wrongSource = true
    }""")
    request = """        switchedAt=now();firstNewSourceCut=null
        viewer.imagery.setSource(sourceFor(config.source))"""
    code = replace_hook(code,request,"""        const from = scene.images.identity
        switchedAt=now();firstNewSourceCut=null
        viewer.imagery.setSource(sourceFor(config.source))
        requestedSource = scene.images
        switchReceipt = {from, source:requestedSource.identity, version:scene.imageryVersion,
          requestedAt:switchedAt, firstCut:null, wrongSource:false}
        report.sourceSwitches[name] = switchReceipt""")
    browser.write_text(code)

    driver = destination/'driver.js'
    code = driver.read_text()
    hook = "      if(pass==='measure' && config.cache==='warm') await invoke('window.bench.reset()')"
    code = replace_hook(code, hook, hook + """
      if (pass === 'measure' && config.variant === 'switch-source') {
        const phase = await evaluate('window.bench.report.phases.at(-1)')
        fs.writeFileSync(path.join(out,'switch-initial-phase.json'),JSON.stringify(phase))
        const png = await call('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1280,height:757,scale:1}})
        fs.writeFileSync(path.join(out,'switch-initial.png'),Buffer.from(png.data,'base64'))
        const mask = await evaluate('window.bench.mask()')
        fs.writeFileSync(path.join(out,'switch-initial-mask.png'),Buffer.from(mask.png.split(',')[1],'base64'))
        delete mask.png
        masks['switch-initial'] = mask
      }""")
    driver.write_text(code)
    spec = importlib.util.spec_from_file_location('native_source_switch_harness',run)
    replay = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(replay)
    return replay


def check(meta, data, references, features, initial_source, target_source, phases):
    swap = data.get('sourceSwitches', {}).get(SWITCH_PHASE) or {}
    first = swap.get('firstCut') or {}
    binds = (swap.get('from') == initial_source and swap.get('source') == target_source
             and swap.get('wrongSource') is False and first.get('wrongBindings') == 0
             and first.get('draws', 0) > 0 and first.get('bindings', 0) >= 4*first['draws']
             and first['at'] >= swap['requestedAt']
             and any(frame['cut']==first.get('id') and frame['end']==first['at'] for frame in data['frames']))
    masks = data['masks']
    old_generation, new_generation = masks.get('switch-initial',{}).get('source'), swap.get('version')
    binding_generation = (type(old_generation) is int and type(new_generation) is int and old_generation < new_generation
                          and all(masks.get(name,{}).get('source') == new_generation for name in phases))
    matched = set(references) == {'switch-initial', *phases} and all(
        r['sameView'] and r['sameTopology'] and r['missingPixels'] == 0 and r['pixels']['matched']
        for r in references.values())
    clean = (data['completed'] and meta['profileRemoved'] and meta['runnerExit']==0 and not meta['errors']
             and not meta['acquire'] and meta['fetched']==meta['fetchedBytes']==0
             and data['cleanup']=={'cpu':0,'gpu':0,'requests':0,'core':True})
    hardware = (meta['headed'] and hardware_webgl(data) and features.get('gpu_compositing')=='enabled'
                and features.get('webgl')=='enabled')
    input_phases = {event['phase'] for event in data['inputs'] if event['trusted']}
    native = meta['native_wheel'] and set(phases) <= input_phases
    return {'passed':bool(binds and binding_generation and matched and clean and hardware and native),
            'firstSourceSubmission':swap, 'correctGpuBindings':bool(binds), 'terminalSourceGenerationMatched':binding_generation,
            'referencesMatched':matched, 'clean':clean, 'hardware':bool(hardware), 'trustedWheel':bool(native),
            'timingQualification':False}


def verify(parser,args):
    if (args.route!='W1X' or args.group!='J' or args.variant!='switch-source' or not args.native_wheel
            or not args.headed or not args.wheel_default or args.wheel_phase_ms is not None
            or args.acquire or args.record_geometry or args.record_colors or args.profile_actions or not args.geometry_dir
            or not args.inputs.with_suffix('.inventory.json').is_file()):
        parser.error('Use a headed W1X J switch with sealed inputs, a native wheel policy and both source references')
    output = benchmark.OUTPUT
    subprocess.run(['mountpoint','-q',output],check=True)
    next(output.iterdir())
    target = args.geometry_dir.resolve()
    if not target.is_relative_to(output) or target.name != f'geometry-W1X-{args.source}':
        parser.error('Supply the target source geometry directory on the test volume')
    old_source = SOURCES[args.source]
    initial = target.parent/f'geometry-W1X-{old_source}'
    if not initial.resolve().is_relative_to(output):
        parser.error('The initial source reference must be on the test volume')
    trace_file = benchmark.ROOT/'testdata/benchmarks'/(ROUTES['W1X']+'.json')
    trace, route = sha(trace_file), read(trace_file)
    phases = ['measure-'+motion['name'] for motion in route['motions']]
    initial_stamp, start = verified_reference(initial,trace,old_source,[START_REFERENCE])
    target_stamp,_ = verified_reference(target,trace,args.source,phases)
    if not benchmark.same_view(route['view'],start[START_REFERENCE][0]['view']):
        raise ValueError('Initial source reference differs from the start pose')
    args.release = args.release.resolve()
    release = read(args.release/'manifest.json')['id']
    inputs = read(args.inputs.with_suffix('.inventory.json'))['sha256']
    with hardware_replay_slot(output/'.web-performance.lock', 3600, 480):
        probe = Path(tempfile.mkdtemp(prefix='source-switch-coverage-',dir=output))
        replay = prepare(probe)
        before = set(output.glob('performance-W1X-J-*'))
        replay.run(parser,args)
        folder, = set(output.glob('performance-W1X-J-*'))-before
    meta = read(folder/'run.json')
    data = read(folder/'measurements.json')
    refs = read(folder/'reference.json')
    refs['switch-initial'] = initial_reference(folder,start)
    features = read(folder/'gpu-features.json')['featureStatus']
    result = check(meta,data,refs,features,old_source,args.source,phases)
    identity = (meta['release']==release and meta['inputsSha256']==inputs and meta['traceSha256']==trace)
    result.update(passed=result['passed'] and identity, frozenInputsAndReleaseMatched=identity,
                  sourceReferences={'initial':initial_stamp,'target':target_stamp}, references=refs,
                  release=release, inputs=inputs, trace=trace, harness=meta['harnessSha256'],run=str(folder))
    report = probe/'report.json'
    report.write_text(json.dumps(result,indent=2)+'\n')
    print(report,flush=True)
    if not result['passed']:
        raise ValueError('Source switch binding, frozen endpoint or cleanup check failed')


if __name__=='__main__':
    signal.signal(signal.SIGTERM,signal.default_int_handler)
    verify(*benchmark.arguments())

