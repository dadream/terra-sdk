"""Summarize every supplied run, including failures and absent measurements."""
import argparse
import json
import math
from pathlib import Path
from statistics import mean, stdev

from routes import ATTAINABLE_BLUE_MARBLE_ROUTE, FLIGHT_ROUTES
from working_set import LEGACY_DESKTOP_BUDGET_BYTES


def percentile(values, fraction):
    return sorted(values)[math.ceil(len(values)*fraction)-1] if values else None


def metrics(values):
    return dict(count=len(values), p50=percentile(values,.5), p95=percentile(values,.95),
                p99=percentile(values,.99), maximum=max(values,default=None))


def heading_response(data, label, samples):
    requests = [r for r in data.get('requestedHeadings', []) if r['phase'] == label]
    frames = data['frames']
    times = []
    late = 0
    for index, request in enumerate(requests):
        # The frame array records successful submissions in program order.
        # Two events may share a clock reading at adjacent request boundaries.
        start = request.get('firstFrameIndex')
        stop = requests[index+1].get('firstFrameIndex') if index+1 < len(requests) else len(frames)
        if not isinstance(start, int) or not isinstance(stop, int) or not 0 <= start <= stop <= len(frames):
            continue
        for frame in frames[start:stop]:
            if (frame['phase'] == label and frame['begin'] >= request['at'] and
                    frame['frameNumber'] >= request['frameNumber'] and
                    abs(math.remainder(frame['yaw'] - request['yaw'], 2*math.pi)) < 1e-9):
                times.append(frame['end'] - request['at'])
                late += frame['frameNumber'] > request['frameNumber'] + 1
                break
    elapsed = metrics(times)
    complete = ([r['tick'] for r in requests] == list(range(samples+1)) and len(times) == len(requests))
    return dict(expected=samples+1, requested=len(requests), submitted=len(times), complete=complete,
                missedNextFrame=late, callToSubmitMs=elapsed,
                passed=complete and late == 0 and elapsed['p95'] <= 1000/60)


def hardware_webgl(data):
    environment = data.get('environment', {})
    renderer = environment.get('renderer')
    version = environment.get('webgl')
    software = ('swiftshader', 'llvmpipe', 'softpipe', 'lavapipe', 'software rasterizer', 'gdi generic')
    return (isinstance(renderer, str) and bool(renderer.strip()) and
            isinstance(version, str) and version.startswith('WebGL 2') and
            not any(name in renderer.lower() for name in software))


def has_detail(frame, cut, minimum_level):
    if frame['fade'] or frame['desired'] != cut['presented']:
        return False
    if cut.get('imagerySSE') is not None:
        return any(level.isascii() and level.isdecimal() and int(level) >= minimum_level for level in cut['levels'])
    texture = frame.get('focusedDetailTexture')
    if not isinstance(texture, str):
        return False
    parts = texture.split('/')
    return (len(parts) == 5 and parts[0] == 'imagery' and
            all(part.isascii() and part.isdecimal() for part in parts[1:]) and int(parts[2]) >= minimum_level)


def analyze(folder):
    run=json.loads((folder/'run.json').read_text())
    desktop_budget = run.get('desktopBudgetBytes', LEGACY_DESKTOP_BUDGET_BYTES)
    data=json.loads((folder/'measurements.json').read_text())
    reference=json.loads((folder/'reference.json').read_text()) if (folder/'reference.json').is_file() else {}
    gpu_file=folder/'gpu-features.json'
    features=json.loads(gpu_file.read_text()).get('featureStatus',{}) if gpu_file.is_file() else {}
    gpu_renderer = hardware_webgl(data)
    hardware_composited=bool(run.get('headed') and gpu_renderer and
                             features.get('gpu_compositing')=='enabled' and features.get('webgl')=='enabled')
    frames_file=folder/'renderer-frames.json'
    renderer_phases=json.loads(frames_file.read_text())['phases'] if frames_file.is_file() else {}
    rows=[]
    motions=run.get('replayMotions') or run['trace'].get('motions') or [run['trace']['motion']]
    names=[m.get('name','reverse-'+str(i)) for i,m in enumerate(motions)]
    for name in names:
        label='measure-'+name
        phase=next((p for p in data.get('phases',[]) if p['name']==label),None)
        if not phase:
            rows.append({'name':name,'status':'missing','reason':data.get('error')})
            continue
        inputs=[i for i in data['inputs'] if i['phase']==label]
        submitted=[i for i in inputs if i.get('submitted') is not None]
        frames=[f for f in data['frames'] if f['phase']==label]
        timers=[t for t in data.get('backgroundTimers', []) if t['phase']==label]
        timer_waits=None
        if timers and all('priority' in t for t in timers):
            timer_waits={priority:metrics([t['wait'] for t in timers if (t['priority'] or 'default') == priority])
                         for priority in sorted({t['priority'] or 'default' for t in timers})}
        origin=phase['origin']
        cuts={c['id']:c for c in data['cuts']}
        detail_level=4 if run['route'] in ('W1','W1X') and name.endswith('near') else 1
        details=(f for f in frames if f['end']>=origin and has_detail(f,cuts[f['cut']],detail_level))
        first_detail=min(details, key=lambda frame:frame['end'], default=None)
        jobs=[j for j in data['jobs'] if j['phase']==label]
        times={m:metrics([j['end']-j['start'] for j in jobs if j['method']==m and 'end' in j])
               for m in ('request','requestImage','stageCut')}
        latency=metrics([i['submitted']-i['time'] for i in submitted])
        delivery=metrics([i['arrival']-i['time'] for i in submitted])
        app=metrics([i['submitted']-i['arrival'] for i in submitted])
        skipped=[i['submittedFrame']-i['nextFrame'] for i in submitted if 'submittedFrame' in i]
        final=phase['state']
        reasons=[]
        if not data.get('completed') or run['runnerExit'] or run['errors'] or not run['profileRemoved']: reasons.append('run incomplete')
        if not gpu_renderer: reasons.append('hardware missing')
        if run['acquire'] or run.get('recordGeometry'): reasons.append('acquisition run')
        if run.get('wheelPhaseMs') is not None: reasons.append('diagnostic input phase')
        if run.get('profileActions'): reasons.append('instrumented run')
        if inputs and (len(submitted)!=len(inputs) or len(skipped)!=len(inputs) or max(skipped,default=1)>0 or
                       latency['p95'] is None or latency['p95']>1000/60 or not all(i['trusted'] for i in inputs)):
            reasons.append('one-frame input')
        first=first_detail['end']-origin if first_detail is not None else None
        if run['group']=='I' and (not data.get('geometry',{}).get('resident') or data['geometry'].get('geometryPreparations')!=0):
            reasons.append('geometry was prepared during imagery replay')
        if run['group']=='I' and data.get('geometry',{}).get('unfrozenPreparations')!=0:
            reasons.append('frozen CPU geometry unverified during imagery replay')
        if run['group']=='I' and (first is None or first>(500 if run['cache']=='cold' else 250)): reasons.append('first detail')
        limit_ms=1500 if run['group']=='J' else 1000
        levels=data.get('masks',{}).get(label,{}).get('histogram',{})
        cap_expected=(run['group']!='T' and run['source']=='blue-marble' and run['route'] != ATTAINABLE_BLUE_MARBLE_ROUTE and
                      (run['route'] in ('W1','W1X') and name.endswith('near') or
                       final.get('sourceLimited') and set(levels)=={'7'}))
        if cap_expected:
            since=phase.get('limitedFromMs')
            if (set(levels)!={'7'} or not final['sourceLimited'] or final.get('tileLimited')
                    or not final.get('current') or final.get('pending') or final.get('imageFailure')
                    or run['group']=='J' and not final.get('terrain') or since is None
                    or phase['finished']-origin-since<250):
                reasons.append('source ceiling unverified')
            elif since>limit_ms: reasons.append('convergence')
        elif not phase['stable'] or phase['stableFromMs'] is None or phase['stableFromMs']>limit_ms or (
                run['route'] == ATTAINABLE_BLUE_MARBLE_ROUTE and final.get('sourceLimited')):
            reasons.append('convergence')
        start=min([i['time'] for i in inputs]+[f['begin'] for f in frames],default=origin)
        long=[t for t in data['longTasks'] if t['at']<phase['finished'] and t['at']+t['ms']>start]
        if long: reasons.append('long task')
        d=phase['diagnostics']
        ticks=metrics([t['ms'] for t in data.get('ticks',[]) if t['phase']==label])
        renderer_ms=renderer_phases.get(label,{}).get('distribution',{})
        if not renderer_ms.get('count'):
            reasons.append('renderer frame work unverified')
        elif renderer_ms['p95']>(12 if run['execution']=='direct' else 8) or renderer_ms['p99']>12:
            reasons.append('main thread frame')
        if d['tasks']['maximumAtomicMs']>2.5: reasons.append('atomic work')
        if phase.get('memoryBudget') != sum(desktop_budget.values()): reasons.append('working-set budget')
        check=reference.get(label)
        if not check: reasons.append('reference missing')
        elif not check['sameView'] or not check['sameTopology'] or check['missingPixels']:
            reasons.append('reference mismatch')
        if run['group']!='T' and not (check or {}).get('pixels',{}).get('matched'):
            reasons.append('reference colors missing or mismatched')
        if run['route'] in ('W1','W1X'):
            sent=[p for p in data.get('dispatch',[]) if p['name']==label]
            anchor=run['trace'].get('wheelAnchor')
            if not anchor or any([i.get('x'),i.get('y')]!=anchor for i in inputs): reasons.append('wheel anchor')
            if not sent or not inputs or abs(sum(x['deltaY'] for x in sent)-sum(x['delta'] for x in inputs))>.01:
                reasons.append('wheel displacement')
        if run.get('variant')=='switch-source' and (data.get('wrongSource') or data.get('firstNewSourceMs') is None):
            reasons.append('source switch')
        if run['route'] in FLIGHT_ROUTES:
            target=next(m['coordinate'] for m in motions if m['name']==name)
            if run.get('variant')=='reverse-flight' and name==names[0]:
                start=run['trace']['view']['target'];target=[start['longitudeDegrees'],start['latitudeDegrees']]
                if not data.get('reversedAt'): reasons.append('flight reversal')
            actual=phase['view']['target']
            if abs(actual['longitudeDegrees']-target[0])+abs(actual['latitudeDegrees']-target[1])>.0001:
                reasons.append('flight endpoint')
        heading = None
        if run['route'] == 'W3':
            heading = heading_response(data, label, run['trace']['motion']['samples'])
            if not heading['passed']:
                reasons.append('one-frame heading response')
        rows.append({'name':name,'status':'failed' if reasons else ('source-limited' if cap_expected else 'timing-passed'),'reasons':reasons,
            'headingResponse':heading,'taskTimerWaitMsByRequestedPriority':timer_waits,
            'inputToSubmit':latency,'inputToDelivery':delivery,'deliveryToSubmit':app,
            'missedNextFrame':sum(n>0 for n in skipped) if skipped else None,
            'mainFrameMs':renderer_ms,'frameClockTickMs':ticks,'frameCount':len(frames),'longTasks':len(long),'firstDetailedFrameMs':first,
            'firstDetailedFrameTexture':first_detail.get('focusedDetailTexture') if first_detail is not None else None,
            'fullMs':phase['stableFromMs'] if phase['stable'] else None,'terminal':final,'reference':check,'sourceCeilingMs':phase.get('limitedFromMs'),
            'stageMs':times,'atomicMaxMs':d['tasks']['maximumAtomicMs'],'coordinator':d['frameCoordinator']['frame']})
    return {'hardwareComposited':hardware_composited,'gpuFeatures':features,'run':str(folder),'mode':[run[k] for k in ('group','route','source','execution','cache')]+[run.get('variant','standard')],
            'inputs':run['inputsSha256'],'release':run['release'],'harness':run['harnessSha256'],'traceSha256':run['traceSha256'],
            'wheelDefault':run.get('wheelDefault'),'wheelPhaseMs':run.get('wheelPhaseMs'),
            'desktopBudgetBytes':desktop_budget,'rows':rows}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runs',nargs='+',type=Path)
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    results=[analyze(p) for p in args.runs]
    groups={}
    for run in results:
        for phase in run['rows']:
            key=tuple([run['release'],run['inputs'],*run['mode'],run['wheelDefault'],run['wheelPhaseMs'],run['harness'],phase['name']])
            groups.setdefault(key,[]).append(phase)
    summary=[]
    for key,rows in groups.items():
        values=[r['fullMs'] for r in rows if r.get('fullMs') is not None]
        cv=stdev(values)/mean(values) if len(values)>1 and mean(values)>0 else None
        summary.append({'cell':key,'runs':len(rows),'converged':len(values),'convergenceMs':metrics(values),
                        'runCV':cv,'timingPassed':sum(r['status']=='timing-passed' for r in rows)})
    out={'runs':results,'groups':summary}
    if args.output: args.output.write_text(json.dumps(out,indent=2)+'\n')
    else: print(json.dumps(out,indent=2))

if __name__=='__main__': main()
