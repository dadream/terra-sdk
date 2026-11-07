#!/usr/bin/env node
'use strict'
// Same declared Web scene, settled native poses. Isolates terrain selection;
// this does not benchmark the desktop GUI or continuous Web scheduling.
const fs = require('fs'), path = require('path'), {execFileSync} = require('child_process')
const {runBackend} = require('./benchmark_headless_scheduling')
const {commandFor} = require('../tests/benchmarks/headless_scheduling/case')
const {Records, digest, datasetIdentity} = require('../tests/benchmarks/headless_scheduling/records')
const {difference} = require('../tests/benchmarks/headless_scheduling/compare')
const {reverseView} = require('../tests/benchmarks/navigation/scenarios')
async function main() {
  const root = path.resolve(__dirname, '..'), output = path.resolve(process.argv[2] || '')
  execFileSync('mountpoint', ['-q', path.join(root, 'viewer_verify_output')])
  if (!output.startsWith(path.join(root, 'viewer_verify_output') + path.sep) || fs.existsSync(output)) {
    throw Error('Supply a new output directory on viewer_verify_output')
  }
  fs.mkdirSync(output, {recursive: true})
  const scene = require('../testdata/benchmarks/beijing-oblique-reverse-v1.json')
  const catalogue = path.join(root, 'testdata/benchmarks', scene.terrain)
  const pack = JSON.parse(fs.readFileSync(catalogue))
  if (datasetIdentity(pack) !== scene.terrainIdentity) throw Error('Terrain pack identity changed')
  const config = {...require('../testdata/benchmarks/taian-scheduling-v1.json'),
    viewport: scene.viewport, target: scene.view.target, verticalFovRadians: scene.verticalFovRadians,
    radiusMeters: pack.manifest.transform.radius, patchDimension: pack.manifest.patch_dim}
  const poses = Array.from({length: 17}, (_, i) => ({...reverseView(scene.view,
    scene.motion.headingDegrees, i / 16), id: 'reverse-' + i}))
  const binary = path.join(root, 'workspace_old/build/cmake/tests/benchmarks/headless_scheduling/terra_benchmark_terrain')
  const report = {schema: 'terra.globe-core-comparison.v1', scene, configuration: config, poses,
    binarySha256: digest(fs.readFileSync(binary)), terrainIdentity: scene.terrainIdentity,
    scope: 'Settled native desktop runtime and SDK terrain; no GL, continuous input or imagery',
    backends: [], status: 'running', sdkProductAccepted: false}
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const lifetime = new AbortController(), timer = setTimeout(() => lifetime.abort(), 180000)
  const abort = () => lifetime.abort()
  process.once('SIGINT', abort); process.once('SIGTERM', abort)
  let records
  try {
    records = new Records(root, output, config, {records: catalogue})
    await records.connect(lifetime.signal)
    const commands = poses.map(commandFor)
    for (const backend of ['desktop', 'desktop-target', 'sdk']) {
      const result = await runBackend(binary, config, backend, backend === 'sdk'
        ? commands.concat('freeze\n', commands) : commands, records, lifetime.signal)
      const rows = result.rows.filter(row => row.type === 'result')
      const rounds = backend === 'sdk' ? [rows.slice(0, 17), rows.slice(17)] : [rows]
      const comparisons = rounds.map((round, index) => {
        const first = round[0], last = round[16]
        if (!first || !last) return {phase: index ? 'frozen' : 'progressive', complete: false}
        const sets = {all: difference(first.allKeys, last.allKeys), visible: difference(first.visibleKeys, last.visibleKeys)}
        const identity = row => row.resourceInput ? digest(Buffer.from(JSON.stringify(row.resourceInput))) : null
        return {phase: index ? 'frozen' : 'progressive', complete: true,
          resourceInput: {first: identity(first), last: identity(last),
            fixed: Boolean(identity(first)) && identity(first) === identity(last)},
          consumedInput:backend==='sdk'?{first:first.inputEvidence,last:last.inputEvidence,
            firstVerified:first.inputEvidenceVerification,lastVerified:last.inputEvidenceVerification,
            fixed:first.inputEvidence.input.digest===last.inputEvidence.input.digest}:null,
          sameSets: Object.values(sets).every(s => !s.onlyFirst.length && !s.onlySecond.length), sets,
          targetsMet: round.every(row => row.status === 'ready' && row.targetMet === true)}
      })
      report.backends.push({...result, comparisons}); save()
    }
    report.status = report.backends.every(b => b.complete) ? 'collected' : 'collected-incomplete'
    // This diagnostic must not masquerade as a passed desktop comparison.
    if (report.backends.some(b => !b.complete || b.comparisons.some(c => !c.sameSets || !c.targetsMet))) process.exitCode = 2
  } catch (error) { report.status = 'failed'; report.error = error.stack; process.exitCode = 1 }
  finally {
    clearTimeout(timer); process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort)
    if (records) {await records.close(); report.data = records.save()}
    report.cleanup = {nativeProcessesClosed: true, requests: records ? records.network.active : 0,
      sockets: records ? records.sockets.size : 0}
    save()
  }
  console.log(JSON.stringify({status: report.status, results: report.backends.map(b => ({backend: b.backend,
    complete: b.complete, comparisons: b.comparisons.map(c => ({phase: c.phase,
      sameSets: c.sameSets, targetsMet: c.targetsMet}))})), cleanup: report.cleanup}))
}
main().catch(error => {console.error(error); process.exitCode = 1})
