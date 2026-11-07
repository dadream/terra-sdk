const {invariant}=require('../../sdk/js/core/terra_globe_common')

// HTML canvas has no frame methods. Its owning Window supplies both halves
// of the display clock, including iframe realms and cancellation at teardown.
function createFrameScheduler(canvas) {
  const view=canvas&&canvas.ownerDocument&&canvas.ownerDocument.defaultView
  invariant(view&&typeof view.requestAnimationFrame==='function'&&
    typeof view.cancelAnimationFrame==='function','Browser canvas requires an owning animation-frame window')
  return {kind:'browser-animation-frame',requestFrame:view.requestAnimationFrame.bind(view),
    cancelFrame:view.cancelAnimationFrame.bind(view)}
}

module.exports={createFrameScheduler}
