const assert = require('assert')
const {createTaskTurn} = require('../../adapters/browser/task_turn')

module.exports = async function () {
  const original = Object.getOwnPropertyDescriptor(global, 'MessageChannel')
  let now = 0, posts = 0
  const channels = []
  class Channel {
    constructor() {
      this.port1 = {close() {this.closed = true}}
      this.port2 = {close() {this.closed = true}, postMessage() {++posts}}
      channels.push(this)
    }
  }
  Object.defineProperty(global, 'MessageChannel', {value:Channel, configurable:true, writable:true})
  let turn
  try {
    turn = createTaskTurn({now:() => now})
    await turn.wait()
    assert.strictEqual(posts, 0)
    now = 4
    const pending = turn.wait()
    assert.strictEqual(turn.wait(), pending)
    assert.strictEqual(posts, 1)
    channels[0].port1.onmessage()
    await pending
    assert(channels[0].port1.closed && channels[0].port2.closed)
    assert.strictEqual(channels[0].port1.onmessage, null)
    now = 8
    const cancelled = turn.wait()
    turn.close()
    await cancelled
    assert(channels[1].port1.closed && channels[1].port2.closed)
    assert.strictEqual(channels[1].port1.onmessage, null)
    global.MessageChannel = undefined
    turn = createTaskTurn({now:() => now})
    now += 4
    const fallback = turn.wait()
    turn.close()
    await fallback
    assert.strictEqual(posts, 2, 'Fallback required a browser channel')
  } finally {
    if (turn) turn.close()
    if (original) Object.defineProperty(global, 'MessageChannel', original)
    else delete global.MessageChannel
  }
}
