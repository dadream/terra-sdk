const {CooperativeTurn} = require('../../sdk/js/runtime/cooperative_turn')

// A browser task gives input/rendering a turn without nested-timer clamping.
// Each pending turn owns exactly two ports; resume and cancellation close both.
// Platforms without MessageChannel retain the core's timer implementation.
function createTaskTurn(options = {}) {
  if (typeof MessageChannel !== 'function') return new CooperativeTurn(options)
  const close = channel => {
    channel.port1.onmessage = null
    channel.port1.close()
    channel.port2.close()
  }
  return new CooperativeTurn(Object.assign({}, options, {
    schedule(callback) {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {close(channel); callback()}
      channel.port2.postMessage(0)
      return channel
    },
    cancel:close
  }))
}

module.exports = {createTaskTurn}
