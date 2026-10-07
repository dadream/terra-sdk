const assert = require('assert')
const fs = require('fs')
const loader = require('../../apps/miniprogram/utils/terra_wasm')
const { TerraAbi } = require('../../apps/miniprogram/utils/terra_globe_runtime')
const { planImageryFrontier } = require('../../apps/miniprogram/utils/terra_imagery_frontier')

async function main() {
  assert(process.argv[2], 'A Wasm build path is required')
  const abi = new TerraAbi(await loader.instantiateTerraWasmBytes(fs.readFileSync(process.argv[2])))
  const descriptor = { matrix_level_offset: 1, maximum_level: 8, minimum_level: 0,
    tile_size: 256, level_zero_columns: 2, level_zero_rows: 1, bounds: [[-180, -90], [180, 90]] }
  try {
    abi.loadManifest({ formatVersion: 1, patchDimension: 64, transform: 'cylindrical',
      heightScale: 1, minimumU: -180, minimumV: -90, maximumU: 180, maximumV: 90,
      radius: 6378000, texture: descriptor })
    assert(abi.imageryLayout, 'Core imagery exports are missing')
    const square = [[0, 0], [1, 0], [1, 1], [0, 1]]
    const triangle = [[0, 0], [1, 0], [0, 1]]
    const scenes = [
      [{ level: 0, row: 0, column: 0, pixels: 4096, hull: square }],
      [{ level: 0, row: 0, column: 0, pixels: 4096, hull: triangle },
        { level: 0, row: 0, column: 0, pixels: 4096, hull: [[1, 0], [1, 1], [0, 1]] }],
      [{ level: 2, row: 1, column: 2, pixels: 1536, hull: triangle },
        { level: 2, row: 1, column: 3, pixels: 768, hull: triangle },
        { level: 1, row: 0, column: 2, pixels: 640, hull: square }],
      [{ level: 0, row: 0, column: 0, pixels: 4096, hull: square, varied: true }],
      [{ level: 0, row: 0, column: 0, pixels: Infinity, hull: square },
        { level: 0, row: 0, column: 1, pixels: 4096, hull: square }]
    ]
    let comparisons = 0
    for (const scene of scenes) for (const capacity of [8, 64, 214, 512]) {
      const draws = scene.map((surface, index) => ({ key: { level: 0, i: index, j: 0, k: 0 },
        fragment: 0, texture: { level: surface.level, matrix: surface.level + 1,
          row: surface.row, column: surface.column }, origin: [0, 0, 0], vertexCount: 3 }))
      const measurements = new Map(draws.map((draw, i) => {
        const source = scene[i], uv = { minimumU: 0, minimumV: 0, maximumU: 1, maximumV: 1 }
        const regions = source.varied ? [
          { uv: Object.assign({}, uv, { maximumU: 0.5 }), pixelsPerUv: source.pixels },
          { uv: Object.assign({}, uv, { minimumU: 0.5 }), pixelsPerUv: source.pixels / 8 }
        ] : [{ uv, pixelsPerUv: source.pixels }]
        return [draw, { visible: true, regions, bounds: uv, pixelsPerUv: source.pixels,
          model: { hull: source.hull, bounds: uv } }]
      }))
      const options = { descriptor, targetPixelError: 1.25, maximumTextures: capacity, maximumDraws: 1024 }
      const measure = draw => measurements.get(draw)
      abi.resetImagery()
      const actual = abi.planImagery(draws, measure, options)
      const legacyOptions = Object.assign({}, options, { measureDraw: measure, previousLevels: new Set() })
      let expected = planImageryFrontier(null, draws, null, null, {}, descriptor, legacyOptions)
      if (expected.quality.limitedByBudget && expected.quality.measuredMaxPixelError > options.targetPixelError) {
        expected = planImageryFrontier(null, draws, null, null, {}, descriptor,
          Object.assign({}, legacyOptions, { targetPixelError: expected.quality.measuredMaxPixelError }))
      }
      const signature = result => result.draws.map(draw => [draw.key.i, draw.texture.level,
        draw.texture.matrix, draw.texture.row, draw.texture.column, draw.imageryPixelError].join('/')).sort()
      assert.deepStrictEqual(signature(actual), signature(expected), `Scene/capacity mismatch at ${comparisons}`)
      assert(actual.quality.selectedTextureCount <= capacity)
      assert.strictEqual(actual.quality.targetPixelError, options.targetPixelError)
      assert.strictEqual(actual.quality.planner, 'terra-core')
      assert(actual.draws.every(draw => draw.imageryPixelError <= actual.quality.feasiblePixelError))
      const repeated = abi.planImagery(draws, measure, options)
      assert.deepStrictEqual(signature(repeated), signature(actual), 'A stable view did not keep its imagery cut')
      comparisons += 1
    }
    const invalid = { texture: { level: 0, matrix: 1, row: 0, column: 0 } }
    assert.throws(() => abi.planImagery([invalid], () => ({ visible: true,
      regions: [{ uv: { minimumU: 0, minimumV: 0, maximumU: 1, maximumV: 1 }, pixelsPerUv: NaN }] }),
    { descriptor }), /Terra status 1/)
    console.log(`Wasm/C++ imagery frontier parity passed for ${comparisons} view and budget cases.`)
  } finally { abi.destroy() }
}

main().catch(error => { console.error(error.stack); process.exitCode = 1 })
