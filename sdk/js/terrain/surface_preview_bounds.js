// An optional whole-mesh box, prepared beside a geometry upload. Numeric data
// owns explicit disposable credit; no model or vertex loan outlives the asset.
const BYTES=6*Float64Array.BYTES_PER_ELEMENT

function releasePreviewBounds(geometry) {
  if(geometry&&geometry.previewBounds)geometry.previewBounds.release()
}

function preparePreviewBounds(geometry,ledger) {
  const model=geometry.model,blocks=model&&model.blocks,faces=model&&model.faces
  const previous=geometry.previewBounds
  if(previous&&previous.blocks===blocks&&previous.faces===faces)return previous
  releasePreviewBounds(geometry)
  if(!faces||!faces.length||!Array.isArray(blocks)||!blocks.length||blocks.length>16||
      blocks.some(b=>!b||!b.faces)||
      blocks.reduce((n,b)=>n+b.faces.length*3,0)!==faces.length)return null
  let owner=geometry
  const memo={minimum:null,maximum:null,blocks:null,faces:null,lease:null,
    release() {
      if(owner&&owner.previewBounds===memo)owner.previewBounds=null
      owner=null
      memo.minimum=memo.maximum=memo.blocks=memo.faces=null
      const lease=memo.lease;memo.lease=null
      if(lease)lease.release()
    }}
  memo.lease=ledger.reserveDisposable('surface-preview-bounds',BYTES,()=>memo.release())
  if(!memo.lease)return null
  try {
    const minimum=new Float64Array([Infinity,Infinity,Infinity])
    const maximum=new Float64Array([-Infinity,-Infinity,-Infinity])
    for(const block of blocks) {
      if(!block.minimum||!block.maximum){memo.release();return null}
      for(let axis=0;axis<3;++axis) {
        const lo=block.minimum[axis],hi=block.maximum[axis]
        if(!Number.isFinite(lo)||!Number.isFinite(hi)||lo>hi){memo.release();return null}
        minimum[axis]=Math.min(minimum[axis],lo)
        maximum[axis]=Math.max(maximum[axis],hi)
      }
    }
    memo.minimum=minimum;memo.maximum=maximum
    memo.blocks=blocks;memo.faces=faces
    geometry.previewBounds=memo
    return memo
  }catch(_){memo.release();return null}
}

module.exports={preparePreviewBounds,releasePreviewBounds}
