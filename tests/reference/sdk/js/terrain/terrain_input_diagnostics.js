const {invariant} = require('../core/terra_globe_common')

// A small streaming SHA-256 writer for canonical spatial membership. No Web
// Crypto/Node dependency, asynchronous work, retained input or resource owners.
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
])
const rotate = (value, bits) => (value >>> bits) | (value << (32 - bits))

class Sha256 {
  constructor() {
    this.state = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
      0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19])
    this.words = new Uint32Array(64)
    this.block = new Uint8Array(64)
    this.length = 0
    this.offset = 0
  }

  byte(value) {
    this.block[this.offset++] = value
    ++this.length
    if (this.offset === 64) { this.compress(); this.offset = 0 }
    return this
  }

  text(value) {
    for (let i = 0; i < value.length; ++i) this.byte(value.charCodeAt(i))
    return this
  }

  uint32(value) {
    for (let shift = 0; shift < 32; shift += 8) this.byte(value >>> shift)
    return this
  }

  compress() {
    const w = this.words, block = this.block, state = this.state
    for (let i = 0; i < 16; ++i) {
      const p = i * 4
      w[i] = (block[p] << 24) | (block[p + 1] << 16) | (block[p + 2] << 8) | block[p + 3]
    }
    for (let i = 16; i < 64; ++i) {
      const a = w[i - 15], b = w[i - 2]
      w[i] = w[i - 16] + (rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3)) +
        w[i - 7] + (rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10))
    }
    let [a, b, c, d, e, f, g, h] = state
    for (let i = 0; i < 64; ++i) {
      const first = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) +
        ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0
      const second = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) +
        ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      h = g; g = f; f = e; e = (d + first) >>> 0
      d = c; c = b; b = a; a = (first + second) >>> 0
    }
    const next = [a, b, c, d, e, f, g, h]
    for (let i = 0; i < 8; ++i) state[i] += next[i]
  }

  finish() {
    const bits = this.length * 8
    this.byte(0x80)
    while (this.offset !== 56) this.byte(0)
    const high = Math.floor(bits / 4294967296), low = bits >>> 0
    for (let shift = 24; shift >= 0; shift -= 8) this.byte(high >>> shift)
    for (let shift = 24; shift >= 0; shift -= 8) this.byte(low >>> shift)
    return Array.from(this.state, word => word.toString(16).padStart(8, '0')).join('')
  }
}

function memberTuple(member) {
  const key = member.key
  const tuple = key ? [key.level, key.i, key.j, key.k, member.fragment] : member
  invariant(Array.isArray(tuple) && tuple.length === 5 && tuple.every((value, index) =>
    Number.isInteger(value) && (index === 0 || index === 4
      ? value >= 0 && value <= 0xffffffff : value >= -0x80000000 && value <= 0x7fffffff)),
  'Invalid terrain diagnostic member')
  return tuple
}

function compareMembers(a, b) {
  for (let i = 0; i < 5; ++i) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

function membershipDigest(members) {
  const ordered = members.map(memberTuple).sort(compareMembers)
  let count = 0, previous
  for (const member of ordered) {
    if (!previous || compareMembers(previous, member)) ++count
    previous = member
  }
  const hash = new Sha256().text('terra.terrain-members.v1\0').uint32(count)
  previous = undefined
  for (const member of ordered) {
    if (!previous || compareMembers(previous, member)) for (const value of member) hash.uint32(value)
    previous = member
  }
  return {digest: hash.finish(), count}
}

function drawMembership(draws) {
  const terrain = [], coverage = []
  for (const draw of draws) (draw.flags & 1 ? coverage : terrain).push(draw)
  return {terrain: membershipDigest(terrain), coverage: membershipDigest(coverage)}
}

// Receipts consist exclusively of bounded scalar records. Never copy a frame,
// resource map, draw array or a native owner into public diagnostic state.
function copyReceipt(value) {
  if (value === null || value === undefined || typeof value !== 'object') return value
  const copy = {}
  for (const key of Object.keys(value)) copy[key] = copyReceipt(value[key])
  return copy
}

function retainedPacketReceipt(packet, draws) {
  if (!packet) return null
  return Object.assign(copyReceipt(packet), drawMembership(draws), {mixed: true})
}

function copyStateReceipts(state) {
  return state ? Object.assign({}, state, {
    selectionReceipt: copyReceipt(state.selectionReceipt),
    packetReceipt: copyReceipt(state.packetReceipt)
  }) : state
}

class TerrainInputDiagnostics {
  constructor() {
    this.consumed = this.accepted = this.presented = null
    this.displayRevision = 0
  }

  consume(selection, viewRevision) {
    if (!selection) return
    const previous = this.consumed
    if (previous && previous.ownerGeneration === selection.ownerGeneration &&
        previous.controllerGeneration === selection.controllerGeneration &&
        previous.selectionCallId > selection.selectionCallId) return
    this.consumed = copyReceipt(selection)
    if (this.consumed.selectionViewRevision == null && viewRevision !== undefined)
      this.consumed.selectionViewRevision = viewRevision
  }

  accept(packet) {
    this.accepted = packet ? copyReceipt(packet) : null
    if (packet) this.consume(packet.selection)
  }

  submit(packet, cameraVersion, coverageOnly = false, terrainSubmitted = 0, geometryCoverageSubmitted = 0,
    reusedCommands = false) {
    if (packet && packet === this.submittedPacket && this.presented) {
      this.presented.submittedCameraVersion = cameraVersion
      this.presented.coverageOnly = coverageOnly
      this.presented.terrainSubmitted = terrainSubmitted
      this.presented.geometryCoverageSubmitted = geometryCoverageSubmitted
      this.presented.reusedCommands = reusedCommands
      return
    }
    this.submittedPacket = packet
    // No receipt is an unknown origin, never evidence of an empty input set.
    this.presented = packet ? {
      schema: 'terra.terrain-display.v1',
      targetSelection: copyReceipt(packet.selection),
      sequence: packet.sequence,
      planSelectionRevision: packet.planSelectionRevision,
      displayRevision: ++this.displayRevision,
      submittedCameraVersion: cameraVersion,
      coverageOnly, terrainSubmitted, geometryCoverageSubmitted, reusedCommands,
      terrain: copyReceipt(packet.terrain),
      coverage: copyReceipt(packet.coverage),
      mixed: packet.mixed,
      singleInputIdentity: !packet.mixed && packet.selection.input ? packet.selection.input.digest : null
    } : null
  }

  restart() {
    // Worker replacement can leave the old surface visible. Retain that exact
    // submission's origin until an actual new surface submits.
    this.consumed = this.accepted = null
  }

  snapshot(sourceGeneration) {
    return {
      schema: 'terra.terrain-input-diagnostics.v1',
      source: {generation: sourceGeneration, contentIdentityStatus: 'unverified'},
      consumed: copyReceipt(this.consumed),
      accepted: copyReceipt(this.accepted),
      presented: copyReceipt(this.presented)
    }
  }
}

module.exports = {membershipDigest, drawMembership, copyReceipt, copyStateReceipts,
  retainedPacketReceipt, TerrainInputDiagnostics}
