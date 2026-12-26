const assert = require('assert')
const {textureKeyString: key} = require('../reference/sdk/js/core/terra_globe_common')
const {parentTextureTile} = require('../reference/sdk/js/imagery/terra_texture_tiles')

// Deliver display and resource turns independently. Resident cache inputs are
// fixed, so request-tree work cannot hide behind image completion callbacks.
module.exports = async function ({Renderer, FakeGl, FakeCanvas, frame}) {
  const leaf = {level: 2, matrix: 2, row: 0, column: 0}
  const middle = parentTextureTile(leaf), root = parentTextureTile(middle)
  const descriptor = {kind: 'global-geodetic', matrix_level_offset: 0,
    level_zero_columns: 2, level_zero_rows: 1, tile_size: 16, minimum_level: 0, maximum_level: 8,
    bounds: [[-180, -90], [180, 90]]}
  const wait = () => new Promise(resolve => setTimeout(resolve, 0))
  function fixture() {
    let queued = false, wakes = 0
    const gl = new FakeGl(), canvas = new FakeCanvas(gl)
    canvas.width = canvas.height = 64
    const renderer = new Renderer(canvas, {mode: 'height', urlForTile: () => '',
      textureTransitionMs: 0, textureRequestGraceMs: 0,
      requestResources() { queued = true; ++wakes }, cancelResources() { queued = false }})
    const texture = renderer.textures
    for (const tile of [root, middle, leaf]) texture.cache.set(key(tile), {
      texture: gl.createTexture(), image: {width: 16, height: 16}, width: 16, height: 16}, 1364)
    const draw = {resourceId: 1, textureResourceId: 4294967297, geometryKey: 'mesh:1',
      key: {level: 0, i: 0, j: 0, k: 0}, fragment: 0, texture: leaf,
      textureNode: {level: 1, row: 0, column: 0},
      firstVertex: 0, vertexCount: 3, firstIndex: 0, indexCount: 3, origin: [0, 0, 0]}
    const mesh = {resourceId: 1, positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
      textureUv: new Float32Array([0,0, 1,0, 0,1])}
    renderer.setMeshFrame(Object.assign(frame(), {sequence: 1}), [draw],
      new Map([[1, mesh]]), new Uint16Array([0,1,2]), {modelRevision: 1})
    const work = () => { queued = false; renderer.advanceResources() }
    const reconcile = () => {
      // A prior sync can owe an ordinary preparation turn. The next sync
      // must still complete within two explicitly delivered resource turns.
      for (let turn = 0; turn < 2 && renderer.presentationResourcesPending; ++turn) work()
      assert(!renderer.presentationResourcesPending, 'Presentation reconciliation was starved')
    }
    work(); work()
    return {renderer, texture, gl, canvas, work, reconcile, queued: () => queued, wakes: () => wakes}
  }

  const f = fixture(), r = f.renderer, store = f.texture
  const sync = store.sync, refresh = store.refreshPresentation, advance = store.advance, records = []
  let displaying = false, advances = 0
  store.sync = function (draws, retained, coarsening) {
    assert(!displaying, 'Display submission rebuilt the imagery request tree')
    records.push({draws: draws.slice(), retained: retained.slice(), coarsening})
    return sync.call(this, draws, retained, coarsening)
  }
  store.refreshPresentation = function (retained, coarsening) {
    assert(!displaying, 'Display submission reconciled imagery production')
    records.push({retained:retained.slice(), coarsening})
    return refresh.call(this,retained,coarsening)
  }
  store.advance = function () {
    assert(!displaying, 'Display submission ran imagery scheduling/admission')
    ++advances
    return advance.call(this)
  }
  const display = tile => {
    // These ready images may enter the available cut independently of the
    // display callback. Only the selected ancestor is eligible this turn.
    store.availableKeys = new Set([key(root), key(tile)])
    displaying = true
    try { assert(r.render().submitted > 0) } finally { displaying = false }
    assert(r.presentedTextures.has(key(tile)), 'Fixture did not submit its selected image')
  }
  try {
    display(root)
    f.work()
    records.length = 0; advances = 0
    store.protectedKeys.delete(key(middle))
    const revision = store.protectionRevision || 0
    display(middle)
    assert.strictEqual(records.length, 0)
    assert.strictEqual(advances, 0)
    assert(r.presentationResourcesPending && f.queued())
    assert(store.protectedKeys.has(key(middle)), 'A newly submitted image was evictable before the work turn')
    assert(store.protectionRevision > revision, 'Admission retained the previous protection identity')
    display(leaf)
    assert.strictEqual(records.length, 0, 'A second display bypassed coalescing')
    assert(store.protectedKeys.has(key(middle)), 'Display removed old protection before resource reconciliation')
    store.cache.maximumEntries = 2
    store.cache.evict()
    assert(store.cache.has(key(middle)) && store.cache.has(key(leaf)),
      'Delayed resource reconciliation lost an old or newly submitted image under cache pressure')
    store.cache.maximumEntries = store.requestedMaximumEntries
    // Presentation changes reuse owned logical inputs. Raw draw mutations do
    // not replace that goal; an authoritative plan update below still does.
    const goal = store.pyramid.inputRevision
    r.renderDraws = r.renderDraws.map(d => Object.assign({}, d, {imageryPriority: 17}))
    r.current.imageryPlan = {draws: r.renderDraws, levels: new Map(), quality: {coarsening: true}}
    f.reconcile()
    assert.strictEqual(records.length, 1, 'The resource turn replayed superseded presentation updates')
    assert.deepStrictEqual(records[0].retained.map(d => key(d.texture)), [key(leaf)])
    assert.strictEqual(store.pyramid.inputRevision,goal,'A presentation reread raw mesh demand')
    assert.strictEqual(records[0].coarsening, true)
    assert(!r.presentationResourcesPending)
    assert(!store.protectedKeys.has(key(middle)), 'Obsolete display ownership survived reconciliation')
    store.cache.maximumEntries = 2; store.cache.evict()
    assert(!store.cache.has(key(middle)) && store.cache.has(key(leaf)),
      'Reconciled old image remained unevictable, or current display was reclaimed')
    store.cache.maximumEntries = store.requestedMaximumEntries

    // Give the otherwise complete height fixture a finite imagery precision
    // witness; the pending resource update alone must invalidate readiness.
    r.qualityStats = Object.assign({}, r.qualityStats,
      {targetPixelError: 1.25, resolvedMaxPixelError: 1, coverageSubmitted: 0, planningComplete: true})
    assert(r.stats().quality.ready && r.stats().quality.quiescent)
    r.requestPresentationResources()
    const quality = r.stats().quality
    assert(quality.presentationResourcesPending)
    assert(!quality.ready && !quality.settled && !quality.resourceStable && !quality.quiescent,
      'Queued presentation reconciliation was reported as ready or quiescent')
    f.reconcile()
    assert(r.stats().quality.ready && r.stats().quality.quiescent)

    // A display-only resource turn must consume the submitted logical goal,
    // even when the original mesh list is unavailable to that phase.
    const drawsProperty = Object.getOwnPropertyDescriptor(r,'renderDraws')
    r.presentationPreparationDue = false
    r.requestPresentationResources()
    Object.defineProperty(r,'renderDraws',{configurable:true,
      get() {throw Error('Presentation traversed raw mesh demand')}})
    try {
      f.work()
      assert(!r.presentationResourcesPending)
    } finally { Object.defineProperty(r,'renderDraws',drawsProperty) }

    r.requestPresentationResources()
    const plannedVersion = r.plannedCameraVersion
    r.plannedCameraVersion = r.cameraVersion - 1
    f.reconcile()
    assert.strictEqual(records[records.length - 1].coarsening, false,
      'Deferred presentation inherited obsolete camera coarsening cancellation')
    r.plannedCameraVersion = plannedVersion

    // A complete new plan already includes the old display's retained draws.
    // A stale presentation-only sync must not overwrite that broader receipt.
    store.cache.set(key(middle), {texture: f.gl.createTexture(), width: 16, height: 16}, 1364)
    r.displaySurface = Object.assign({}, r.displaySurface, {current: Object.assign({}, r.current),
      renderDraws: [Object.assign({}, r.current.draws[0], {texture: middle})]})
    r.requestPresentationResources()
    records.length = 0
    r.setImageryPlan(1, {draws: r.current.draws, levels: new Map(),
      quality: {targetPixelError: 1.25, planningComplete: true}}, [])
    assert(!r.presentationResourcesPending)
    assert(store.pyramid.inputRevision>goal,'An authoritative plan did not replace logical demand')
    assert(records[0].retained.some(d => key(d.texture) === key(middle)))
    f.work()
    assert.strictEqual(records.length, 1, 'A superseded pending update discarded full-plan retention')
    assert(store.retainedTargets.has(key(middle)))
  } finally { r.destroy() }
  await wait()
  assert(!f.queued() && !r.presentationResourcesPending)
  assert.strictEqual(r.resourceLedger.bytes, 0)

  for (const action of ['pause', 'context-loss', 'source', 'destroy']) {
    const f = fixture(), r = f.renderer
    try {
      r.render(); f.work(); r.requestPresentationResources()
      assert(r.presentationResourcesPending)
      const wakes = f.wakes()
      if (action === 'pause') {
        r.setPaused(true); r.advanceResources()
        assert(r.presentationResourcesPending && !f.queued())
        assert.strictEqual(f.wakes(), wakes)
        r.setPaused(false); f.reconcile()
        assert(!r.presentationResourcesPending)
      } else if (action === 'context-loss') {
        r.contextWasLost(); r.advanceResources()
        assert(r.presentationResourcesPending && !f.queued())
        assert.strictEqual(f.wakes(), wakes)
        r.contextWasRestored(); f.reconcile()
        assert(!r.contextLost && !r.presentationResourcesPending)
      } else if (action === 'source') {
        r.setImagerySource(descriptor, () => '')
        assert(!r.presentationResourcesPending)
        assert.strictEqual(r.presentedTextures.size, 0)
      } else {
        r.destroy(); r.advanceResources()
        assert(!r.presentationResourcesPending && !f.queued())
      }
    } finally { if (!r.destroyed) r.destroy() }
    await wait()
    assert.strictEqual(r.resourceLedger.bytes, 0, action + ' retained owned resources')
    assert(!f.queued(), action + ' retained resource callbacks')
    assert.strictEqual(f.canvas.images.filter(image => image.src).length, 0,
      action + ' retained image requests')
  }

  // Switching sources can occur before the first terrain frame; that rebuild
  // returns early and cannot be relied on to discard an old pending epoch.
  const empty = new Renderer(new FakeCanvas(new FakeGl()), {mode: 'height',
    urlForTile: () => '', requestResources() {}, cancelResources() {}})
  try {
    empty.requestPresentationResources()
    empty.setImagerySource(descriptor, () => '')
    assert(!empty.presentationResourcesPending)
  } finally { empty.destroy() }
  await wait()
  assert.strictEqual(empty.resourceLedger.bytes, 0)
}

if (require.main === module) module.exports(Object.assign({
  Renderer: require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer
}, require('./support/webgl_fixture'))).then(() => {
  console.log('Presentation resources: independent clocks, protection, coalescing and lifecycle passed')
}).catch(error => { console.error(error.stack); process.exitCode = 1 })
