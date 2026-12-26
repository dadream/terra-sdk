const assert = require('assert')
const {TerrainInputDiagnostics} = require('../reference/sdk/js/terrain/terrain_input_diagnostics')
const {packet} = require('./terrain_input_diagnostics_test')

module.exports = async function ({Renderer, FakeGl, FakeCanvas, frame}) {
  const gl = new FakeGl(), canvas = new FakeCanvas(gl), state = new TerrainInputDiagnostics()
  canvas.width = canvas.height = 64
  const renderer = new Renderer(canvas, {mode: 'height', urlForTile: () => '',
    requestResources() {}, cancelResources() {},
    onTerrainSelectionSubmitted: (...args) => state.submit(...args)})
  const draw = {resourceId: 1, textureResourceId: 4294967297, key: {level: 0, i: 0, j: 0, k: 0},
    fragment: 0, flags: 0, texture: {level: 0, matrix: 0, row: 0, column: 0},
    textureNode: {level: 0, row: 0, column: 0}, firstVertex: 0, vertexCount: 3,
    firstIndex: 0, indexCount: 3, origin: [0, 0, 0]}
  const resources = new Map([[1, {resourceId: 1,
    positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
    textureUv: new Float32Array([0,0, 1,0, 0,1])}]])
  const indices = new Uint16Array([0,1,2])
  function prepare(id) {
    const receipt = packet(id, [draw])
    renderer.setMeshFrame(Object.assign(frame(), {sequence: id, coverageComplete: true}),
      [draw], resources, indices, {modelRevision: id}, undefined, undefined,
      {packetReceipt: receipt, selectionCurrent: true, camera: {}})
    state.accept(receipt)
    for (let i = 0; i < 3; ++i) renderer.advanceResources()
  }
  try {
    prepare(1)
    assert.strictEqual(state.snapshot(1).presented, null, 'Preparation fabricated a submitted receipt')
    assert(renderer.render().submitted > 0)
    assert.strictEqual(state.snapshot(1).presented.sequence, 1)
    const current = renderer.current
    prepare(2)
    assert.strictEqual(renderer.current, current, 'Fixture missed the same-owner fast path')
    assert.strictEqual(state.snapshot(1).presented.sequence, 1)
    const commands = gl.calls.filter(call => call.name === 'drawElements').length
    renderer.render(false)
    assert.strictEqual(gl.calls.filter(call => call.name === 'drawElements').length, commands,
      'An identical source/camera issued fresh commands in the reuse fixture')
    assert.strictEqual(state.snapshot(1).presented.sequence, 2)
    assert.strictEqual(state.snapshot(1).presented.reusedCommands, true,
      'Reusing successful commands was reported as a fresh draw')
    prepare(3)
    renderer.setDebugOptions({webglErrors: true})
    let drawing = false
    const drawElements = gl.drawElements
    gl.drawElements = function (...args) { drawing = true; return drawElements.apply(this, args) }
    gl.getError = () => drawing ? 0x0502 : 0
    renderer.render()
    assert(drawing, 'Failure fixture did not issue draw commands')
    assert.strictEqual(state.snapshot(1).presented.sequence, 2, 'Failed commands published a new selection')
    gl.getError = () => 0; drawing = false
    assert(renderer.render().submitted > 0)
    assert.strictEqual(state.snapshot(1).presented.sequence, 3,
      'Same-source object reused a stale successful selection receipt')
    assert.strictEqual(state.snapshot(1).presented.reusedCommands, false)
    const successful = state.snapshot(1).presented
    renderer.contextWasLost(); renderer.render()
    assert.deepStrictEqual(state.snapshot(1).presented, successful, 'Context loss advanced selection evidence')
  } finally {
    renderer.destroy()
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  assert.strictEqual(renderer.resourceLedger.bytes, 0)
}
