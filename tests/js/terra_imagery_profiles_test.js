const assert = require('assert')

const profiles = require('../../sdk/js/imagery/terra_imagery_profiles')

function main() {
  const token = '0123456789abcdef0123456789abcdef'
  const origin = 'https://terra-imagery.example.com'
  const planar = profiles.resolvePlanarImageryProfile(origin)
  assert.strictEqual(planar.tileScheme, 'planar-tms')
  assert.strictEqual(planar.texture.maximum_level, 2)
  assert.strictEqual(planar.urlForTile({
    level: 2,
    matrix: 2,
    row: 1,
    column: 3
  }), origin + '/terra/v1/imagery/ps-1k/2/3/1.jpg')

  const blue = profiles.resolveImageryProfile('blue-marble', '', 'blue-marble')
  assert.strictEqual(blue.textureId, 'blue-marble')
  assert.strictEqual(blue.texture, null)
  assert.strictEqual(blue.attribution, 'Imagery: NASA Blue Marble')
  const hostedBlue = profiles.resolveImageryProfile(
    'blue-marble', '', 'blue-marble', origin)
  assert.strictEqual(hostedBlue.texture.maximum_level, 7)
  assert.strictEqual(hostedBlue.attribution, 'Imagery: NASA Blue Marble')
  assert.strictEqual(hostedBlue.urlForTile({
    level: 7,
    matrix: 7,
    row: 63,
    column: 128
  }), origin + '/terra/v1/imagery/blue-marble/7/128/63.jpg')

  const tianditu = profiles.resolveImageryProfile('tianditu-img-c', token)
  assert.strictEqual(hostedBlue.texture.crs, 'EPSG:4326')
  assert.strictEqual(tianditu.texture.crs, 'EPSG:4490')
  const wm = profiles.resolveImageryProfile('tianditu-img-w', token)
  const hosted = profiles.resolveImageryProfile('tianditu-img-w', '', '', origin)
  const first = {level:0, matrix:1, column:1, row:1}
  for (const source of [wm, hosted]) {
    assert.strictEqual(source.texture.crs, 'EPSG:3857')
    assert.strictEqual(source.texture.kind, 'global-mercator')
    assert.strictEqual(source.texture.level_zero_rows, 2)
    assert.strictEqual(source.texture.level_zero_columns, 2)
    assert.strictEqual(source.maximumLevel, 17)
    assert.strictEqual(source.matrixLevelOffset, 1)
    assert(!JSON.stringify(source).includes(token))
    for (const invalid of [{matrix:0},{row:2},{column:2},{level:18,matrix:19}])
      assert.throws(() => source.resolveTile({...first,...invalid}))
  }
  const actual = new URL(wm.resolveTile(first))
  assert.strictEqual(actual.origin + actual.pathname, 'https://t2.tianditu.gov.cn/img_w/wmts')
  assert.deepStrictEqual(Object.fromEntries(actual.searchParams), {SERVICE:'WMTS',REQUEST:'GetTile',VERSION:'1.0.0',
    LAYER:'img',STYLE:'default',FORMAT:'tiles',TILEMATRIXSET:'w',TILEMATRIX:'1',TILECOL:'1',TILEROW:'1',tk:token})
  assert.strictEqual(hosted.urlForTile(first), origin+'/terra/v1/imagery/tianditu/img-w/1/1/1.jpg')
  assert.strictEqual(hosted.resolveTile({level:17,matrix:18,column:262143,row:262143}),
    origin+'/terra/v1/imagery/tianditu/img-w/18/262143/262143.jpg')
  assert.throws(() => tianditu.resolveTile(first), /row/)
  assert.throws(() => profiles.resolveImageryProfile('tianditu-img-w', 'bad'), /credential/)
  assert.throws(() => profiles.resolveImageryProfile('tianditu-img-w', '', '', 'http://example.com'), /HTTPS/)
  assert.strictEqual(tianditu.texture.matrix_level_offset, 1)
  assert.strictEqual(tianditu.texture.maximum_level, 17)
  assert.strictEqual(JSON.stringify(tianditu).indexOf(token), -1)
  assert.strictEqual(tianditu.urlForTile({
    level: 0,
    matrix: 1,
    row: 0,
    column: 0
  }), 'https://t0.tianditu.gov.cn/img_c/wmts?' +
    'SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=img&STYLE=default&' +
    'TILEMATRIXSET=c&FORMAT=tiles&TILEMATRIX=1&TILEROW=0&TILECOL=0&tk=' + token)
  assert.strictEqual(tianditu.urlForTile({
    level: 0,
    matrix: 1,
    row: 0,
    column: 1
  }).indexOf('https://t1.tianditu.gov.cn/'), 0)
  const proxied = profiles.resolveImageryProfile(
    'tianditu-img-c', '', '', origin)
  assert.strictEqual(proxied.urlForTile({
    level: 2,
    matrix: 3,
    row: 1,
    column: 3
  }), origin + '/terra/v1/imagery/tianditu/' +
    'img-c/2/3/1.jpg')
  assert.throws(() => profiles.resolveImageryProfile(
    'tianditu-img-c', '', '', 'http://terra-tianditu.example.com'),
  /HTTPS/)
  assert.throws(() => profiles.resolveImageryProfile('tianditu-img-c', 'bad'),
    /credential/)
  assert.throws(() => profiles.tiandituUrlForTile({
    level: 1,
    matrix: 1,
    row: 0,
    column: 0
  }, token), /matrix/)
  assert.throws(() => profiles.resolveImageryProfile('unsupported', token),
    /Unsupported/)
  console.log('Mini Program imagery profile tests passed.')
}

try {
  main()
} catch (error) {
  console.error(error.stack || error.message || String(error))
  process.exitCode = 1
}
