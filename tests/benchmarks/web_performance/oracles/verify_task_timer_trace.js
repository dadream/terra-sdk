'use strict'

const assert = require('assert')
const {traceTaskTimers} = require('../task_timer_trace')

const handle = {}, scheduled = [], records = []
const platform = {setTimer(callback, ...args) {
  assert.strictEqual(this, platform)
  scheduled.push({callback, args})
  return handle
}}
let time = 1, phase = 'start'
traceTaskTimers(platform, records, () => phase, () => time)
function work(value) { assert.strictEqual(this, handle); return value }
assert.strictEqual(platform.setTimer(work, 0, 'background'), handle)
platform.setTimer(work, 0)
platform.setTimer(work, 7, 'user-visible')
assert.deepStrictEqual(scheduled.map(s => s.args), [[0,'background'],[0],[7,'user-visible']])
assert.strictEqual(scheduled[2].callback, work)
time = 5; phase = 'gesture'
assert.strictEqual(scheduled[0].callback.call(handle, 42), 42)
scheduled[1].callback.call(handle)
assert.deepStrictEqual(records, [{phase,wait:4,priority:'background'}, {phase,wait:4,priority:null}])
