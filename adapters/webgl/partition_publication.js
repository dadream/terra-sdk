const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')

// Dependencies of one display cut, without mesh ownership or GL handles.
// Mesh keys include their immutable generation. The renderer reuses these
// groups when preparing each atomic mesh footprint.
class PartitionPublication {
  constructor(geometry, imageReady, groupFor) {
    this.geometry = geometry
    this.imageReady = imageReady
    this.groupFor = groupFor
    this.clear()
  }

  clear(keepHandoff = false) {
    this.meshes = new Map(); this.pending = new Map(); this.required = new Set()
    this.groupRows = new Map(); this.states = new Map()
    this.waitingMeshes = new Map(); this.waitingImages = new Map()
    if (!keepHandoff) this.handoff = new Set()
  }

  setHandoff(draws) {
    this.handoff = new Set(draws.filter(draw => draw.imageryClipCell && !draw.imageryDirectClip)
      .map(draw => draw.geometryKey + ':' + key(draw.texture)))
    return draws
  }

  wanted(mesh, cell) {
    const id = mesh + ':' + cell
    return this.required.has(id) || this.handoff.has(id)
  }

  prepare(draws) {
    for(const step of this.prepareWork(draws)) { /* immediate caller */ }
    return this.meshes
  }

  *prepareWork(draws) {
    this.clear(true)
    for (const draw of draws) {
      yield
      const id = draw.geometryKey
      if (!this.meshes.has(id)) this.meshes.set(id, [])
      this.meshes.get(id).push(draw)
      if (draw.imageryClipCell && !draw.imageryDirectClip) this.required.add(id + ':' + key(draw.texture))
      const group = draw.imageryTarget ? this.groupFor(draw) : id
      if (!this.pending.has(group)) {
        this.pending.set(group, new Set());this.groupRows.set(group,[])
        this.states.set(group,{ready:false})
      }
      this.pending.get(group).add(id)
      this.groupRows.get(group).push(draw)
    }
    yield* this.advanceWork()
    return this.meshes
  }

  adopt(publication) {
    this.meshes=publication.meshes;this.pending=publication.pending;this.required=publication.required
    this.groupRows=publication.groupRows;this.states=publication.states
    this.waitingMeshes=publication.waitingMeshes;this.waitingImages=publication.waitingImages
  }

  ready(group) { return !this.pending.has(group) }

  advance() {
    const work=this.advanceWork();let result
    do {result=work.next()}while(!result.done)
    return result.value
  }

  needsAdvance() {
    // Recheck actual blocked dependencies at the owner's complete task
    // boundary. Unrelated cache churn and removals cannot improve a pending
    // group and must not restart capacity-refused producers.
    for(const [id,wait]of this.waitingMeshes) {
      let active=false
      for(const group of wait.groups)if(this.pending.has(group)){active=true;break}
      if(!active)continue
      const geometry=this.geometry(id)
      if(geometry&&(wait.cell===null||geometry.partitions.has(wait.cell)))return true
    }
    for(const [group,id]of this.waitingImages)
      if(this.pending.has(group)&&this.imageReady(id))return true
    return false
  }

  *advanceWork() {
    this.waitingMeshes=new Map();this.waitingImages=new Map()
    if (!this.pending.size) return false
    const ready = new Set(),consumers=new Map()
    for(const [group,meshes]of this.pending)for(const id of meshes) {
      yield
      if(!consumers.has(id))consumers.set(id,new Set())
      consumers.get(id).add(group)
    }
    for (const [id, draws] of this.meshes) {
      yield
      if(!consumers.has(id))continue
      const geometry = this.geometry(id)
      // Replacing any world group needs the complete mesh UV footprint.
      if(!geometry){this.waitingMeshes.set(id,{groups:consumers.get(id),cell:null});continue}
      let complete=true
      for(const draw of draws) {
        yield
        const cell=draw.imageryIndexCell||key(draw.texture)
        if(draw.imageryClipCell&&!draw.imageryDirectClip&&!geometry.partitions.has(cell)) {
          this.waitingMeshes.set(id,{groups:consumers.get(id),cell});complete=false;break
        }
      }
      if(complete)ready.add(id)
    }
    let changed = false
    for (const [group, meshes] of this.pending) {
      yield
      let complete=true
      for(const id of meshes){yield;if(!ready.has(id)){complete=false;break}}
      // UV remains atomic per mesh. Images belong to their own world group:
      // an unrelated future image cannot block an already funded coarsening.
      if(complete)for(const draw of this.groupRows.get(group)) {
        yield
        if(draw.imageryTarget&&!this.imageReady(key(draw.imageryTarget))) {
          this.waitingImages.set(group,key(draw.imageryTarget));complete=false;break
        }
      }
      if(complete){this.pending.delete(group);this.states.get(group).ready=true;changed=true}
    }
    return changed
  }
}

module.exports = {PartitionPublication}
