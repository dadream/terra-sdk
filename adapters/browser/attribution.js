'use strict'

const {displayedImageryCredits} = require('../../sdk/js/imagery/imagery_credits')

// A Web host can supply an existing text node, e.g. in its map status bar.
// Keep markup and URLs from remote metadata out of the DOM.
function bindAttribution(viewer, {canvas, attributionContainer}) {
  const parent = canvas?.parentElement
  let node = attributionContainer
  if (!node && !parent) return
  const original = node?.textContent
  let text
  function update() {
    const scene = viewer.runtime.scene
    const next = displayedImageryCredits(scene.pipeline.displayedCut, scene.images, viewer.runtime.presented).join(' · ')
    if (next === text) return
    if (!node && next) {
      node = canvas.ownerDocument.createElement('div')
      node.className = 'terra-imagery-attribution'
      node.style.cssText = 'position:absolute;z-index:1;right:4px;bottom:4px;max-width:95%;' +
        'color:white;background:rgba(0,0,0,.7);font:12px/1.4 sans-serif;padding:2px 5px;overflow-wrap:anywhere'
      parent.appendChild(node)
    }
    text = next
    if (node) {
      node.textContent = next
      if (!attributionContainer) node.hidden = !next
    }
  }
  update()
  viewer.on('statechange', update)
  return () => {
    viewer.off('statechange', update)
    if (!attributionContainer) node?.remove()
    else if (node.textContent === text) node.textContent = original
  }
}

module.exports = {bindAttribution}
