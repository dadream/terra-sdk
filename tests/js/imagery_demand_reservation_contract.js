const assert = require('assert')
const {textureByteSize} = require('../../adapters/webgl/texture_store')

// A terrain feasibility check must not leave the image group's continuation
// space available to another producer before that group starts its request.
module.exports = function verifyDemandReservation(makeStore) {
  const image = textureByteSize(256, 256), workspace = 1024 * 1024
  const required = 4 * image + workspace, room = 100
  const store = makeStore({tileSize: 256, maximumBytes: required,
    maximumShareBytes: required + 2 * image, sharedMaximumBytes: required + room,
    maximumEntries: 100, prefetchAncestors: false})
  const ledger = store.cache.ledger
  const children = new Map(Array.from({length: 4}, (_, column) => {
    const tile = {level: 2, matrix: 2, row: 0, column}
    return [`2/2/0/${column}`, tile]
  }))
  let competing, active
  try {
    children.forEach((tile, id) => store.targetDesired.set(id, tile))
    assert(store.resourceShare.grow(image)); store.applyShareLimit()
    const quote = store.resourceDemand()
    assert.strictEqual(quote.requiredBytes, required)
    competing = ledger.reserve('competing-terrain', room + 1)
    assert(competing)
    assert.strictEqual(store.reserveDemand(quote), false, 'One-byte-short demand was partially admitted')
    assert.strictEqual(store.demandCredit.bytes, 0)
    assert.strictEqual(store.resourceShare.workspace.availableBytes, image, 'Refusal spent its share offer')
    competing.release(); competing = null
    assert(store.reserveDemand(store.resourceDemand()))
    assert.strictEqual(ledger.bytes, required, 'The share was counted twice during demand funding')
    assert.strictEqual(store.resourceShare.workspace.availableBytes, 0)
    assert.strictEqual(store.resourceDemand().bytes, 0)
    const grants = store.demandGrants
    assert(store.reserveDemand(store.resourceDemand()))
    assert.strictEqual(store.demandGrants, grants, 'Unchanged pricing reserved the same destinations again')
    store.withdrawShare(true)
    assert.strictEqual(ledger.bytes, required, 'Revoking optional share spent the admitted plan')
    competing = ledger.reserve('competing-terrain', room)
    assert(competing)
    assert.strictEqual(ledger.reserve('unfunded-terrain', 1), null,
      'Terrain consumed space promised to the current image plan')
    assert(store.admitGroup(children), 'The promised group could not consume its own credit')
    assert.strictEqual(ledger.bytes, required + room, 'Production allocated the same forecast twice')
    assert.strictEqual(store.demandCredit.bytes, 0)
    assert.strictEqual(store.pipelineBytes(), workspace)
    assert.strictEqual(store.cache.reservations.size, 4)
    active = store.groupAdmission.take(children.keys().next().value)
    store.releaseDemand()
    store.clear()
    assert.strictEqual(ledger.bytes, image + room,
      'Source replacement refunded an active producer before its receipt')
    active.cancel(); active = null
    assert.strictEqual(ledger.bytes, room)
    competing.release(); competing = null

    // An unstarted old-view forecast is reversible; source failure removes
    // only that destination, and remaining targets can still be funded.
    children.forEach((tile, id) => store.targetDesired.set(id, tile))
    assert(store.reserveDemand(store.resourceDemand()))
    store.failed.set(children.keys().next().value, {})
    assert(store.reserveDemand(store.resourceDemand()))
    assert.strictEqual(store.demandCredit.bytes, required - image)
    store.setPaused(true)
    assert.strictEqual(ledger.bytes, 0, 'Pause retained unstarted forecast credit')
  } finally {
    if (active) active.cancel()
    if (competing) competing.release()
    store.destroy()
    assert.strictEqual(ledger.bytes, 0)
  }

  // Root coverage is allowed to use the same production lane before the
  // final leaves. Keep that root until all four replacement outputs fit.
  const coverage = makeStore({tileSize: 256, maximumBytes: required + image,
    sharedMaximumBytes: required + image, maximumEntries: 100, prefetchAncestors: false})
  try {
    children.forEach((tile, id) => coverage.targetDesired.set(id, tile))
    assert(coverage.reserveDemand(coverage.resourceDemand()))
    const root = new Map([['0/0/0/0', {level: 0, matrix: 0, row: 0, column: 0}]])
    assert(coverage.admitGroup(root), 'Final-target credit prevented coarse coverage from starting')
    const pending = coverage.groupAdmission.take('0/0/0/0')
    assert(pending.commit({texture: {}, width: 256, height: 256}))
    coverage.protectedKeys.add('0/0/0/0')
    assert(coverage.admitGroup(children), 'Coarse coverage stranded its complete finer replacement')
    assert(coverage.cache.entries.has('0/0/0/0'), 'Replacement evicted displayed root before its receipt')
    assert.strictEqual(coverage.cache.ledger.bytes, required + image)
    const child = coverage.groupAdmission.take(children.keys().next().value)
    assert(child.commit({texture: {}, width: 256, height: 256}))
    assert.strictEqual(coverage.cache.ledger.reserve('terrain-after-upload', 1), null,
      'Completing an image refunded its promised residency to unrelated terrain')
    coverage.releaseDemand()
    const reclaimed = coverage.cache.ledger.reserve('new-view', 1)
    assert(reclaimed, 'An obsolete demand kept the previous target cache pinned')
    reclaimed.release()
  } finally {
    coverage.destroy()
    assert.strictEqual(coverage.cache.ledger.bytes, 0)
  }
}
