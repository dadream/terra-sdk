// Offline oracle only: sample visibility at fixed dyadic UV cells against the
// original terrain depth. It must never be consumed as runtime culling proof.
window.probeVisibleUv = async function ({gl, draw, fence, draws, depth}) {
  if (!Number.isInteger(depth) || depth < 0 || depth > 4) throw Error('UV probe depth must be 0..4')
  if (new Set(draws.map(d => d.resourceId)).size !== draws.length) throw Error('UV probe requires unique mesh instances')
  const started = performance.now(), live = new Set(), levels = []
  let count = 0, maximumLive = 0
  const source = new Map(draws.map(d => [d.resourceId, d]))
  let frontier = draws.map(d => ({id:d.resourceId, scale:d.imageryClipCell ? d.imageryCellScale : 1,
    x:d.imageryClipCell ? -d.imageryCellOffsetX : 0, y:d.imageryClipCell ? -d.imageryCellOffsetY : 0}))
  try {
    // A removed imagery region must not also remove its terrain occluder.
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.colorMask(false,false,false,false)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    draw({id:1,draws})
    await fence()
    gl.depthMask(false)
    for (let level = 0; level <= depth; ++level) {
      const visible = []
      for (let first = 0; first < frontier.length; first += 64) {
        if (performance.now()-started > 45000 || count + Math.min(64,frontier.length-first) > 32768)
          throw Error('UV probe work limit exceeded')
        const batch = frontier.slice(first,first+64)
        for (const cell of batch) {
          const query = gl.createQuery()
          if (!query) throw Error('UV query allocation failed')
          live.add(query); cell.query = query; ++count
          gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE,query)
          try {
            draw({id:1,draws:[Object.assign({},source.get(cell.id),{
              imageryClipCell:true,imageryCellScale:cell.scale,
              imageryCellOffsetX:-cell.x,imageryCellOffsetY:-cell.y})]})
          } finally {gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE)}
        }
        maximumLive = Math.max(maximumLive,live.size)
        await fence()
        for (const cell of batch) {
          if (!gl.getQueryParameter(cell.query,gl.QUERY_RESULT_AVAILABLE)) throw Error('UV query receipt unavailable')
          if (gl.getQueryParameter(cell.query,gl.QUERY_RESULT)) visible.push({id:cell.id,scale:cell.scale,x:cell.x,y:cell.y})
          gl.deleteQuery(cell.query); live.delete(cell.query)
        }
      }
      levels.push({depth:level,queried:frontier.length,visible})
      frontier = visible.flatMap(cell => [0,1,2,3].map(i => ({id:cell.id,scale:cell.scale*2,
        x:cell.x*2+i%2,y:cell.y*2+Math.floor(i/2)})))
    }
    return {schema:'terra.offline-visible-uv.v1',levels,queries:count,maximumLive,
      durationMs:performance.now()-started,
      scope:'Fixed geometry/view and raster samples; no image payload, motion, conservative runtime certificate or performance claim.'}
  } finally {
    live.forEach(query => gl.deleteQuery(query))
    gl.depthMask(true);gl.colorMask(true,true,true,true)
  }
}
