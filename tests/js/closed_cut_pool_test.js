'use strict'
const assert = require('assert')
const {ClosedCutPool} = require('../reference/sdk/js/terrain/closed_cut_pool')
const {ancestorRect, childBindings, createSurfaceProgram} = require('../../adapters/webgl/lightweight_surface')

// Independent fixture closure oracle: dyadic intervals must exactly cover the
// domain, with shared endpoints and no omitted/overlapping cell. Actual CBDAM
// integration must supply its diamond-DAG closure validation, not this fixture.
function validateCut(cut) {
  if (!cut.cells || !cut.cells.length) return false
  const cells = cut.cells.slice().sort((a,b) => a[0]-b[0])
  return cells[0][0] === 0 && cells[cells.length-1][1] === 1 &&
    cells.every((cell,i) => cell[0]<cell[1] && (!i || cells[i-1][1] === cell[0]))
}
const cut = (id, bytes, keys = [id]) => ({id, cells: [[0,.5],[.5,1]], resources: keys.map(key => ({key,bytes:bytes/keys.length}))})
const displayHistory = []
let permitSubmission = true
const pool = new ClosedCutPool({maximumBytes:12,validateCut,publish(next,previous) {
  assert(validateCut(next)); if (previous) assert(validateCut(previous))
  if (!permitSubmission) return false
  displayHistory.push(next.id); return true
}})
function uploadAll(owner) { for (const ticket of owner.pending()) { owner.start(ticket); owner.complete(ticket) } }
function retireAll(owner) { for (const ticket of owner.retiring()) owner.release(ticket) }
assert.throws(() => pool.begin({...cut('broken',8),cells:[[0,.4],[.5,1]]}),/closed surface/)
assert.strictEqual(pool.begin(cut('old',8,['a','b'])).status,'upload-pending')
let tickets=pool.pending();pool.start(tickets[0]);pool.complete(tickets[0])
assert.strictEqual(pool.publish(),false,'Partial uploads published a non-closed surface')
uploadAll(pool);assert(pool.publish());assert.strictEqual(pool.bytes(),8)
pool.pin('a','display-root');pool.pin('a','display-root');pool.pin('a','flight')
pool.unpin('a','display-root');pool.unpin('a','flight')
assert.strictEqual(pool.entries.get('a').pins.get('external:display-root'),1)
assert.strictEqual(pool.begin(cut('new',8,['c','d'])).status,'needs-bridge')
assert.strictEqual(pool.display.id,'old');assert.strictEqual(pool.bytes(),8)
assert.strictEqual(pool.begin(cut('new',8,['c','d']),cut('bridge',4)).status,'needs-capacity',
  'Admission ignored a separate root pin in the bridge/target union')
pool.unpin('a','display-root')
assert.throws(()=>pool.unpin('a','display-root'),/underflow/)
assert.strictEqual(pool.begin(cut('new',8,['c','d']),cut('bridge',4)).status,'upload-pending')
uploadAll(pool);assert.strictEqual(pool.bytes(),12)
permitSubmission=false
assert.strictEqual(pool.publish(),false);assert.strictEqual(pool.display.id,'old')
permitSubmission=true;assert(pool.publish());assert.strictEqual(pool.display.id,'bridge')
assert.strictEqual(pool.progress().status,'retirement-pending')
assert.strictEqual(pool.bytes(),12,'Deleting old ownership refunded physical allocations before completion')
assert.strictEqual(pool.pending().length,0,'Target reserved credits still owned by retiring GPU resources')
assert.strictEqual(pool.retiring().length,2)
retireAll(pool);assert.strictEqual(pool.bytes(),4)
assert.strictEqual(pool.progress().status,'upload-pending');assert.strictEqual(pool.bytes(),12)
uploadAll(pool);assert(pool.publish());assert.strictEqual(pool.display.id,'new')
assert.deepStrictEqual(displayHistory,['old','bridge','new'])
pool.destroy();assert(!pool.drained);retireAll(pool);assert(pool.drained)

// Cut cancellation cannot cancel physical completion or discard still-valid
// content merely because the assembly epoch changed.
const reused = new ClosedCutPool({maximumBytes:12,validateCut,publish:()=>true})
reused.begin(cut('first',8,['shared','unused']))
const late = reused.pending()[0];reused.start(late)
reused.cancel();assert.strictEqual(reused.bytes(),4,'Cancelled queued work kept credits, or started work refunded early')
reused.begin(cut('second',8,['shared','replacement']))
reused.complete(late);uploadAll(reused);assert(reused.publish())
assert.strictEqual(reused.entries.get('shared').id,late.id,'Late valid content was downloaded/uploaded again')
const second = reused.display
assert.throws(()=>reused.begin(cut('wrong-size',6,['shared'])),/identity/)
assert.strictEqual(reused.display,second)
reused.destroy();retireAll(reused);assert(reused.drained)
assert.throws(()=>reused.complete(late),/Stale/)

const failure = new ClosedCutPool({maximumBytes:8,validateCut,publish:()=>true})
failure.begin(cut('failed',8))
const failed=failure.pending()[0];failure.start(failed);failure.fail(failed)
assert.strictEqual(failure.progress().status,'upload-failed');assert(!failure.publish())
assert.strictEqual(failure.pending().length,0,'Failed uploads spun automatically')
failure.retry(failed);failure.start(failed);failure.complete(failed);assert(failure.publish())
failure.destroy();retireAll(failure);assert(failure.drained)

const closing = new ClosedCutPool({maximumBytes:8,validateCut,publish:()=>true})
closing.begin(cut('closing',8,['inflight','queued']))
const inflight=closing.pending()[0];closing.start(inflight);closing.destroy()
assert.strictEqual(closing.bytes(),4);assert(!closing.drained)
assert.throws(()=>closing.release(inflight),/retirement/)
closing.complete(inflight);assert(!closing.drained)
retireAll(closing);assert(closing.drained)
assert.throws(()=>closing.begin(cut('resurrected',8)),/destroyed/)

for (const delta of [0,1,8,9,20,28]) {
  const extent=2**delta,column=Math.floor(.31*extent),row=Math.floor(.77*extent)
  const tile={level:delta,column,row},parent={level:0,column:0,row:0}
  assert.deepStrictEqual(ancestorRect(tile,parent),[1/extent,1/extent,column/extent,row/extent])
  for (const [i,rect] of childBindings(tile,Array(4).fill(parent)).entries()) {
    const local=[.25,.75],anchor=[(local[0]+i%2)/2,(local[1]+(i>>1))/2]
    assert.strictEqual(local[0]*rect[0]+rect[2],(anchor[0]+column)/extent)
    assert.strictEqual(local[1]*rect[1]+rect[3],(anchor[1]+row)/extent)
  }
}
assert.throws(()=>ancestorRect({level:3,column:5,row:0},{level:2,column:0,row:0}),/ancestor/)
assert.throws(()=>ancestorRect({level:0,column:0,row:1},{level:0,column:0,row:0}),/coordinates/)
assert.throws(()=>createSurfaceProgram({getShaderPrecisionFormat:()=>({precision:10})}),/highp/)
assert.throws(()=>createSurfaceProgram({getShaderPrecisionFormat:()=>({precision:23}),getParameter:()=>4}),/eight texture units/)
console.log('Closed cuts: atomic publication, 8+8/12 bridge progress, multi-reason pins, retirement receipts, late reuse, upload failure and destroy drainage passed')
