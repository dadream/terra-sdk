const assert = require('assert')
const {textureKeyString: key} = require('../reference/sdk/js/core/terra_globe_common')

module.exports = function textureKeyIdentityContract() {
  const reference = tile => `${tile.level}/${tile.matrix}/${tile.row}/${tile.column}`
  const fields = ['level', 'matrix', 'row', 'column']
  const tile = {level: 7, matrix: 9, row: 61, column: 122}
  for (const field of fields) {
    const before = key(tile)
    ++tile[field]
    assert.notStrictEqual(key(tile), before, 'Mutable ' + field + ' reused a stale identity')
    assert.strictEqual(key(tile), reference(tile))
    assert.strictEqual(key({...tile}), reference(tile), 'Independent descriptor changed identity')
  }
  for (let n = 0; n < 16384; ++n) {
    const value = {level: n % 27, matrix: n % 29, row: n * 131, column: n * 1024}
    assert.strictEqual(key(value), reference(value))
    assert.strictEqual(key(tile), reference(tile), 'Unrelated keys corrupted a live descriptor')
  }
  const numbers = [0, -0, 1, -1, 0.25, NaN, Infinity, -Infinity,
    Number.MAX_SAFE_INTEGER, Number.MAX_VALUE, Number.MIN_VALUE]
  for (const field of fields) for (const number of numbers) {
    const value = {...tile, [field]: number}
    assert.strictEqual(key(value), reference(value))
    assert.strictEqual(key(value), reference(value))
  }
  assert.strictEqual(key(Object.freeze({...tile})), reference(tile))
  for (const value of [false, 17, 'tile', Symbol('tile')])
    assert.strictEqual(key(value), reference(value))
  for (const value of [null, undefined]) assert.throws(() => key(value), TypeError)

  // Property access and coercion remain left-to-right, including descriptors
  // with getters and nonnumeric components. Coercion may mutate later fields.
  function run(reader, special) {
    const events = [], values = [7, 9, 61, 122], value = {}
    if (special >= 0) values[special] = {
      toString() {
        events.push('coerce:' + special)
        if (special < 3) values[special + 1] = 12345
        return 'coordinate'
      }
    }
    fields.forEach((field, index) => Object.defineProperty(value, field, {
      get() { events.push(field); return values[index] }
    }))
    return {value: reader(value), events}
  }
  for (let special = -1; special < fields.length; ++special) {
    assert.deepStrictEqual(run(key, special), run(reference, special))
    assert.deepStrictEqual(run(key, special), run(reference, special))
  }
  for (const field of fields) for (const component of ['7', null, undefined, true, 7n]) {
    const value = {...tile, [field]: component}
    assert.strictEqual(key(value), reference(value))
  }
  for (const field of fields)
    assert.throws(() => key({...tile, [field]: Symbol('coordinate')}), TypeError)
}
