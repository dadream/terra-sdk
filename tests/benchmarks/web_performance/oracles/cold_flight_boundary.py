"""First-submission ordering for the untimed cold-flight coverage replay."""
import math


def instrument_cold_start(harness, replace_hook):
    """Record the first supporting root and the logical camera start."""
    browser = harness / 'browser.js'
    code = browser.read_text()
    changes = [
        ('function observeJointFlightCoverage(scene, currentFrame) {',
         'function observeJointFlightCoverage(scene, currentFrame, startupFrames) {'),
        ("if (!sample.phase.startsWith('measure-')) return original.call(this, frame)",
         """const measure = sample.phase.startsWith('measure-')
    if (!measure && sample.phase !== 'startup') return original.call(this, frame)"""),
        ('    const source = root.spec.source', """    const submittedAt = performance.now()
    const drawVersion = hal.drawVersion
    const source = root.spec.source"""),
        ('    samples.push({...sample, generation, width, height, draws: draws.length, rootDraws: roots.length,',
         """    const records = measure ? samples : startupFrames
    const rootInSubmission = draws.filter(draw => root.resolved.includes(draw)).length
    records.push({...sample, submittedAt, drawVersion, rootInSubmission, rootCut: root.spec.id,
      rootState: root === pool.rootCut ? 'published' : 'staged',
      generation, width, height, draws: draws.length, rootDraws: roots.length,"""),
        ('  report.jointFlightCoverage = observeJointFlightCoverage(scene, () =>\n'
         '    ({phase, frameNumber, frameIndex: report.frames.length}))',
         """  report.coldStartupCoverage = []
  report.jointFlightCoverage = observeJointFlightCoverage(scene, () =>
    ({phase, frameNumber, frameIndex: report.frames.length}), report.coldStartupCoverage)"""),
        ('      report.motionStart[name] = start', """      report.motionStart[name] = start
      if(index===0 && name.startsWith('measure-')) {
        const root = pipeline.rootCut, stage = pipeline.surfaceStage
        report.coldRequest = {at:start, generation:scene.imageryVersion, durationMs:motion.durationMs,
          drawVersion:runtime.hal.drawVersion,
          root:root?.spec.id ?? null, stagedRoot:stage?.root ? stage.spec.id : null}
      }"""),
        ("    if(event.mode==='idle' && event.progress===1) arrivedAt=now()", """    if(event.mode==='idle' && event.progress===1) arrivedAt=now()
    if(report.coldRequest && !report.coldArrival) {
      if(event.mode==='flying') {
        if(event.waitingForSurface) {
          if(!report.coldQueued)
            report.coldQueued={at:now(), progress:event.progress, drawVersion:runtime.hal.drawVersion, reason:event.reason}
          return
        }
        if(!report.coldStarted)
          report.coldStarted={at:now(), progress:event.progress, drawVersion:runtime.hal.drawVersion, reason:event.reason,
            rootPresentedAtMs:event.rootPresentedAtMs, requestToRootMs:event.requestToRootMs}
        if(event.progress>0 && !report.coldFirstProgress)
          report.coldFirstProgress={at:now(), progress:event.progress, drawVersion:runtime.hal.drawVersion}
      } else if(event.mode==='idle' && event.progress===1 && report.coldStarted) report.coldArrival=now()
    }"""),
    ]
    for before, after in changes:
        code = replace_hook(code, before, after)
    browser.write_text(code)


def assess_cold_start(data):
    """Certify root-before-movement ordering without qualifying flight timing."""
    request = data.get('coldRequest')
    queued = data.get('coldQueued')
    started = data.get('coldStarted')
    movement = data.get('coldFirstProgress')
    arrival = data.get('coldArrival')
    startup = data.get('coldStartupCoverage')
    measured = data.get('jointFlightCoverage')
    if not request or not started or not movement or arrival is None or startup is None or measured is None:
        return {'passed': False, 'recorded': False, 'atRequest': 'unknown', 'atMotionStart': 'unknown', 'queued': queued}
    observed = sorted(startup + measured, key=lambda row: row['drawVersion'])
    roots = [row for row in observed if row['rootInSubmission'] and row['generation'] == request['generation']
             and row['roots'] and row['covered'] and not row['missing'] and not row['wrongSource']]
    first_root = roots[0] if roots else None
    previous = [row for row in observed if row['submittedAt'] <= request['at']]
    at_request = 'unknown'
    if request['drawVersion'] == 0:
        at_request = 'no-successful-terrain-submission'
    elif previous and previous[-1]['drawVersion'] == request['drawVersion'] and any(
            row['submittedAt'] <= request['at'] for row in roots):
        last = previous[-1]
        if last['roots'] and last['covered'] and not last['missing'] and not last['wrongSource']:
            at_request = 'covered'
    def rooted_at(boundary):
        return bool(first_root and first_root['submittedAt'] <= boundary['at']
                    and first_root['drawVersion'] <= boundary['drawVersion'])
    root_before_start = rooted_at(started)
    root_before_motion = rooted_at(movement)
    sdk_receipt_matches = None
    if queued:
        reported_root = started.get('rootPresentedAtMs')
        reported_wait = started.get('requestToRootMs')
        timestamps = (reported_root, reported_wait)
        valid_timestamps = all(isinstance(value, (int, float)) and math.isfinite(value) for value in timestamps)
        sdk_receipt_matches = bool(first_root and valid_timestamps and reported_wait >= 0 and
            queued['progress'] == started['progress'] == 0 and request['at'] <= queued['at'] <= started['at'] and
            queued['drawVersion'] == request['drawVersion'] < first_root['drawVersion'] and
            first_root['submittedAt'] <= reported_root <= started['at'] and
            request['at'] - .25 <= reported_root - reported_wait <= queued['at'] + .25)
    chronology = (request['at'] <= started['at'] <= movement['at'] <= arrival and
                  request['drawVersion'] <= started['drawVersion'] <= movement['drawVersion'] and
                  started['progress'] == 0 and movement['progress'] > 0)
    return {'passed': chronology and root_before_start and root_before_motion and sdk_receipt_matches is not False,
            'recorded': True, 'motionEventsInOrder': chronology,
            'atRequest': at_request, 'atMotionStart': 'root-submitted' if root_before_start else 'unverified',
            'rootBeforeFirstPositiveProgress': root_before_motion, 'request': request, 'queued': queued,
            'sdkRootReceiptMatches': sdk_receipt_matches,
            'firstRoot': first_root, 'start': started, 'firstPositiveProgress': movement,
            'requestToStartMs': started['at'] - request['at'],
            'requestToRootMs': first_root['submittedAt'] - request['at'] if first_root else None,
            'movementMs': arrival - started['at']}

