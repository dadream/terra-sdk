"""Associate trusted wheel events and WebGL draws with Chromium compositor frame IDs."""
from collections import defaultdict
import argparse
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import metrics


def one(items, label):
    if len(items) != 1:
        raise ValueError(f'{label} has {len(items)} matches')
    return items[0]


def enclosing(spans, moment):
    return [e for e in spans if (e['pid'], e['tid']) == (moment['pid'], moment['tid'])
            and e['ts'] <= moment['ts'] <= e['ts'] + e['dur']]


def analyze(folder):
    data = json.loads((folder/'measurements.json').read_text())
    meta = json.loads((folder/'run.json').read_text())
    if (meta['errors'] or not meta['profileRemoved'] or meta['runnerExit'] != 0 or not meta['native_wheel']
            or not data.get('inputs') or data.get('completed') is False):
        raise ValueError('Incomplete native wheel replay')
    with gzip.open(folder/'wheel-trace.json.gz') as trace:
        events = json.load(trace)['traceEvents']
    marks, spans, traces = defaultdict(list), defaultdict(list), defaultdict(list)
    open_reports, reports = {}, defaultdict(list)
    main_draws, surface_frames = defaultdict(list), defaultdict(list)
    aggregated, finishes = defaultdict(list), defaultdict(list)
    for e in sorted(events, key=lambda e: e.get('ts', 0)):
        name, args = e['name'], e['args']
        if name.startswith(('terra-submit-', 'terra-wheel-')):
            marks[name].append(e)
        elif name == 'LatencyInfo.Flow' and e['ph'] == 'X' and 'chrome_latency_info' in args:
            info = args['chrome_latency_info']
            step = info.get('step')
            traces[(info['trace_id'], step)].append(e)
            if step == 'STEP_HANDLE_INPUT_EVENT_MAIN':
                spans['input'].append(e)
        elif name == 'InputLatency::MouseWheel' and e['ph'] == 'b':
            traces[(args['chrome_latency_info']['trace_id'], 'origin')].append(e)
        elif name == 'ProxyMain::BeginMainFrame' and e['ph'] == 'X':
            spans['frame'].append(e)
        elif name == 'MainFrame.Draw' and e['ph'] == 'X':
            main_draws[(e['pid'], args['main_frame_pipeline']['main_frame_id'])].append(e)
        elif name == 'PipelineReporter':
            key = (e['pid'], e['tid'], e['id2']['local'])
            if e['ph'] == 'b':
                if key in open_reports:
                    raise ValueError('Overlapping Chromium reporter IDs')
                open_reports[key] = e
            elif e['ph'] == 'e' and key in open_reports:
                opened = open_reports.pop(key)
                info = opened['args']['frame_reporter']
                reports[(e['pid'], info['frame_sequence'])].append((info, e))
        elif name == 'Graphics.Pipeline' and 'chrome_graphics_pipeline' in args:
            info = args['chrome_graphics_pipeline']
            if info['step'] == 'STEP_RECEIVE_BEGIN_FRAME':
                surface_frames[(e['pid'], e['tid'], info['frame_sequence'])].append(info['surface_frame_trace_id'])
            elif info['step'] == 'STEP_SURFACE_AGGREGATION':
                aggregated[info['display_trace_id']].extend(info.get('aggregated_surface_frame_trace_ids', []))
            elif info['step'] == 'STEP_FINISH_BUFFER_SWAP':
                finishes[info['display_trace_id']].append(e)
    rows, unmatched = [], []
    for event in data['inputs']:
        serial = event['serial']
        if not event['trusted']:
            raise ValueError('Untrusted wheel')
        try:
            listener = one(marks['terra-wheel-'+str(serial)], 'wheel listener')
            submit = one(marks['terra-submit-'+str(serial)], 'camera submission')
            handle = one(enclosing(spans['input'], listener), 'main-thread dispatch')
            trace_id = handle['args']['chrome_latency_info']['trace_id']
            info = one(traces[(trace_id, 'origin')], 'input origin')['args']['chrome_latency_info']
            if info['is_coalesced']:
                raise ValueError('Coalesced platform events')
            origin = one([c['time_us'] for c in info['component_info']
                          if c['component_type'] == 'COMPONENT_INPUT_EVENT_LATENCY_ORIGINAL'], 'original timestamp')
            impl = one(traces[(trace_id, 'STEP_HANDLE_INPUT_EVENT_IMPL')], 'renderer input')
            main = one(enclosing(spans['frame'], submit), 'main frame')
            sequence = main['args']['begin_frame_id']
            siblings = reports[(main['pid'], sequence)]
            # A missed deadline can produce both partial/dropped and complete
            # reports for the same surface. Preserve all their states and tie
            # the actual finished main frame to its own complete display swap.
            if len({(r.get('frame_source'), r.get('layer_tree_host_id'), r.get('surface_frame_trace_id'))
                    for r, _ in siblings}) != 1:
                raise ValueError('Frame sequence has missing or ambiguous surfaces')
            reporter, end = one([(r, e) for r, e in siblings if r['state'] == 'STATE_PRESENTED_ALL'], 'complete frame report')
            draw = one(main_draws[(main['pid'], main['args']['main_frame_pipeline']['main_frame_id'])], 'first compositor draw')
            draw_frame = draw['args']['main_frame_pipeline']['last_begin_frame_id_during_first_draw']
            drawn_sequence = draw_frame['sequence_number']
            if draw_frame['source_id'] != reporter.get('frame_source') or drawn_sequence < sequence:
                raise ValueError('First draw has a conflicting frame source or sequence')
            surface = one(surface_frames[(draw['pid'], draw['tid'], drawn_sequence)], 'first-draw surface')
            display = reporter.get('display_trace_id')
            if surface is None or surface not in aggregated[display]:
                raise ValueError('Missing complete presented frame or surface aggregation')
            finish = one(finishes[display], 'display swap')
            timestamps = [origin, impl['ts'], handle['ts'], listener['ts'], submit['ts'], finish['ts'], end['ts']]
            if timestamps != sorted(timestamps):
                raise ValueError('Nonmonotonic trace chain')
            if abs((listener['ts']-origin)/1000-(event['arrival']-event['time'])) > 1:
                raise ValueError('DOM and platform input clocks disagree')
            rows.append(dict(serial=serial, phase=event['phase'], frameSequence=sequence, firstDrawSequence=drawn_sequence,
                             inputTraceId=str(trace_id), surfaceTraceId=str(surface), displayTraceId=str(display),
                             reportedStates=[r['state'] for r, _ in siblings],
                             originToImplMs=(impl['ts']-origin)/1000, implToMainMs=(handle['ts']-impl['ts'])/1000,
                             listenerToSubmitMs=(submit['ts']-listener['ts'])/1000,
                             inputToSubmitMs=(submit['ts']-origin)/1000, submitToSwapFinishMs=(finish['ts']-submit['ts'])/1000,
                             inputToChromiumReporterEndMs=(end['ts']-origin)/1000))
        except ValueError as error:
            unmatched.append(dict(serial=serial,phase=event['phase'],reason=str(error)))
    stages = sorted({r['phase'] for r in rows})
    summary = {name: {key:metrics([r[key] for r in rows if r['phase']==name])
                      for key in rows[0] if key.endswith('Ms')} for name in stages}
    return dict(run=folder.name, tracedEvents=len(events), trustedEvents=len(data['inputs']),
                matched=len(rows), unmatched=unmatched, phases=summary, events=rows)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder',type=Path)
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    result=analyze(args.folder)
    if args.output:
        args.output.write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='events'},indent=2))
