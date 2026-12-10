'use strict'

const {clearanceCancellation} = require('../camera/camera_clearance')
const radians = Math.PI / 180
const wrap = value => ((value + 180) % 360 + 360) % 360 - 180

// CBDAM's geographic anchor is a 90° / 2^level square. The eight
// native affine UV patterns identify the represented triangle within it.
// Explicit UV rows use the whole anchor as an approximate neighborhood.
function contains(pattern, u, v) {
  const e = 1e-9
  switch (pattern) {
    case 0: return u + v <= 1 + e
    case 1: return u + v >= 1 - e
    case 2: return v >= u - e
    case 3: return u >= v - e
    case 4: return v <= Math.min(u, 1-u) + e
    case 5: return 1-u <= Math.min(v, 1-v) + e
    case 6: return 1-v <= Math.min(u, 1-u) + e
    case 7: return u <= Math.min(v, 1-v) + e
    default: return true
  }
}

// Only references to the already-owned draw metadata, bounded by the
// published cut. No retained height arrays, fetches, or native calls.
class ResidentGroundIndex {
  constructor(radius) { this.radius = radius; this.rows = new Map(); this.depth = 0 }
  add(draw) {
    if (!Number.isFinite(draw.minimum) || !Number.isFinite(draw.maximum)) return
    const [level,row,column] = draw.anchor, key = `${level}/${row}/${column}`
    let rows = this.rows.get(key)
    if (!rows) this.rows.set(key, rows = [])
    rows.push(draw)
    this.depth = Math.max(this.depth, level)
  }
  sample(lon, lat) {
    const x = (wrap(lon)+180)/90, y = (90-Math.max(-90,Math.min(90,lat)))/90
    for (let level=this.depth;level>=0;--level) {
      const scale=2**level, row=Math.min(2*scale-1,Math.floor(y*scale)), column=Math.min(4*scale-1,Math.floor(x*scale))
      const rows=this.rows.get(`${level}/${row}/${column}`)
      if (!rows) continue
      let minimum=Infinity,maximum=-Infinity
      for (const draw of rows) if (contains(draw.uvPattern,x*scale-column,y*scale-row)) {
        minimum=Math.min(minimum,draw.minimum);maximum=Math.max(maximum,draw.maximum)
      }
      if (Number.isFinite(maximum)) return {minimum,maximum,span:90*radians*this.radius/scale}
    }
    return null
  }
}

const reference = Object.freeze({source:'reference-sphere',heightMeters:null,maximumMeters:null,point:false})
function nearby(a,b,radius,metres=25) {
  return a && b && Math.abs(a.v-b.v)*radius*radians<=metres &&
    Math.hypot(wrap(a.u-b.u)*Math.cos(b.v*radians),a.v-b.v)*radius*radians<=metres
}

// One optional current-representation sample producer. Input never waits
// for it, does not fetch terrain, and cannot replay an obsolete camera pose.
class ResidentEyeGround {
  constructor(scene,clock,onChange) {
    Object.assign(this,{scene,clock,onChange,samples:[]})
  }
  revision() { return this.scene.groundCapture()?.revision }
  estimate(eye,range) {
    const pool=this.scene.pipeline,revision=this.revision(),radius=this.scene.manifest.radius
    const grid=this.scene.groundGrid.sample(eye.u,eye.v)
    if(grid && grid.revision===revision)
      return {source:'rendered-surface',heightMeters:grid.heightMeters,maximumMeters:grid.heightMeters,point:true}
    const cached=this.samples.find(s=>s.revision===revision&&nearby(s,eye,radius,s.spacing))
    if(cached)return {source:'rendered-surface',heightMeters:cached.height,maximumMeters:cached.height,point:true}
    const displayed=pool.displayedCut?.spec.groundIndex?.sample(eye.u,eye.v)
    const bounds=displayed||pool.rootCut?.spec.groundIndex?.sample(eye.u,eye.v)
    if(!bounds)return reference
    // A small resident triangle can provide a useful immediate floor. A
    // broad overview rectangle must not raise a valley camera to distant
    // mountain peaks. Use its minimum provisionally and sample the eye.
    const local=bounds.span<=Math.max(100,Math.min(1000,range*.25))
    return {source:'resident-region',heightMeters:local?bounds.maximum:Math.max(0,bounds.minimum),
      // The eye can lie behind the visible projection, over finer native
      // terrain than the root actually drawn there. Probe close to ground
      // even if the coarse root looks flat; no network dependency.
      probeHeight:displayed?bounds.maximum:Math.max(bounds.maximum,bounds.minimum+Math.max(50,range*.1)),
      point:false}
  }
  update(eye,height,estimate,activation,clearance) {
    const revision=this.revision(),radius=this.scene.manifest.radius
    if(this.closed||this.paused||this.scene.pipeline.surfaceLost||revision===undefined||height>activation||estimate.point||
        Number.isFinite(estimate.probeHeight)&&height>estimate.probeHeight+clearance+20) {
      this.target=null
      this.clock.cancelWork('camera-ground-sample')
      if(this.job&&(revision!==this.job.revision||!nearby(this.job,eye,radius)))this.job.controller.abort()
      return
    }
    if(this.attempt?.revision===revision&&nearby(this.attempt,eye,radius,5)){this.target=null;return}
    this.target={u:eye.u,v:eye.v,revision}
    if(this.job) {
      if(this.job.revision!==revision||!nearby(this.job,eye,radius,100))this.job.controller.abort()
      return
    }
    this.clock.enqueueWork('camera-ground-sample',()=>this.pump())
  }
  pump() {
    if(this.closed||this.paused||this.job||!this.target)return
    const target=this.target;this.target=null
    const controller=clearanceCancellation(),job=this.job={...target,controller}
    this.attempt=target
    this.pending=Promise.resolve().then(()=>this.scene.queryGround(target.u,target.v,{signal:controller.signal}))
      .then(result=>{
        if(controller.signal.aborted||this.closed||this.paused||this.scene.pipeline.surfaceLost||this.revision()!==target.revision||
            result.revision!==target.revision||!Number.isFinite(result.heightMeters))return
        this.samples.unshift({...target,height:result.heightMeters,
          spacing:Math.max(2,Math.min(25,result.sampleSpacingMeters||2))})
        this.samples.length=Math.min(32,this.samples.length)
        // Resolve only the latest actual pose. A sample changes the floor,
        // not the user's previously requested range or angle.
        this.onChange()
      },()=>{})
      .finally(()=>{
        if(this.job!==job)return
        this.job=null
        if(controller.signal.aborted&&this.attempt===target)this.attempt=null
        if(!this.closed&&!this.paused&&this.target)this.clock.enqueueWork('camera-ground-sample',()=>this.pump())
      })
  }
  cancel() {
    this.target=null;this.attempt=null;this.samples=[]
    this.clock.cancelWork('camera-ground-sample');this.job?.controller.abort()
  }
  pause() { this.paused=true;this.cancel() }
  resume() { this.paused=false }
  async destroy() { this.closed=true;this.cancel();await this.pending }
  get sampling() { return !!(this.job||this.target) }
}
module.exports={ResidentGroundIndex,ResidentEyeGround}
