const assert = require('assert')
const {CooperativeStages} = require('../reference/sdk/js/runtime/cooperative_stages')
const {TASK_WAIT} = require('../reference/sdk/js/runtime/cooperative_task')

module.exports = function() {
  let now = 0
  const stages = new CooperativeStages(3, () => now), starts = []
  const visit = (stage, deadline) => {
    assert(now < deadline, 'A phase started after its shared deadline')
    starts.push(stage)
    now += 3 // One indivisible operation may finish past the deadline.
  }
  for (let turn = 0; turn < 3; ++turn) {
    const result = stages.advance(now + 4, visit)
    assert(result.pending && !result.waiting)
  }
  assert.deepStrictEqual(starts, [0,1,2,0,1,2], 'A busy phase starved its successor')
  const cursor = stages.cursor
  assert(stages.advance(now, () => assert.fail('Expired work ran')).pending)
  assert.strictEqual(stages.cursor, cursor)
  let calls = 0
  const yielded = stages.advance(Infinity, () => { ++calls; return false })
  assert(yielded.pending && !yielded.waiting && calls === 1 && stages.cursor === cursor)
  const waiting = stages.advance(Infinity, () => { ++calls; return TASK_WAIT })
  assert(waiting.pending && waiting.waiting && calls === 2 && stages.cursor === cursor)
  const complete = stages.advance(Infinity, stage => starts.push(stage))
  assert(!complete.pending && !complete.waiting && stages.cursor === cursor)
  assert.deepStrictEqual(starts.slice(-3), [0,1,2])
  const next = stages.advance(Infinity, () => ({waiting:true}))
  assert(next.waiting && stages.cursor === 1, 'A completed failed stage blocked prerequisite recovery')
  for (const count of [0,-1,1.5,NaN]) assert.throws(() => new CooperativeStages(count))
  console.log('Cooperative stages share deadlines, resume fairly and distinguish CPU/dependency waits')
}
