// Two scratch samples belong to one hint iterator. Keep the same
// projection and derivative arithmetic without allocating vectors, callbacks
// or sample objects for every terrain block in both views.
function sampleProjection(m,px,py,pz,du,dv,out) {
  const qx=m[0]*px+m[1]*py+m[2]*pz+m[3],qy=m[4]*px+m[5]*py+m[6]*pz+m[7]
  const qz=m[8]*px+m[9]*py+m[10]*pz+m[11],w=m[12]*px+m[13]*py+m[14]*pz+m[15]
  if(!(w>0) || !(w+qx>=0) || !(w-qx>=0) || !(w+qy>=0) || !(w-qy>=0) ||
      !(w+qz>=0) || !(w-qz>=0))return false
  const nx=qx/w,ny=qy/w
  const x0=(m[0]-nx*m[12])/w,x1=(m[1]-nx*m[13])/w,x2=(m[2]-nx*m[14])/w
  const y0=(m[4]-ny*m[12])/w,y1=(m[5]-ny*m[13])/w,y2=(m[6]-ny*m[14])/w
  const xu=x0*du[0]+x1*du[1]+x2*du[2],xv=x0*dv[0]+x1*dv[1]+x2*dv[2]
  const yu=y0*du[0]+y1*du[1]+y2*du[2],yv=y0*dv[0]+y1*dv[1]+y2*dv[2]
  const aa=xu*xu+xv*xv+0,bb=yu*yu+yv*yv+0,ab=xu*yu+xv*yv+0
  out.x=nx;out.y=ny
  out.density=Math.sqrt(Math.max(0,(aa+bb+Math.hypot(aa-bb,2*ab))/2))
  return true
}

// This is a scheduling hint, never an SSE acceptance test. Use actual terrain
// samples in both projections rather than orbit distance as a proxy for what
// changed near the horizon. Immutable geometry and all resident images survive
// a rebase; only camera-dependent work can become obsolete.
function* projectedViewChange(draws,modelFor,before,after) {
  if(!before || !after || !before.projectionView || !after.projectionView) return null
  const a={},b={}
  let motion=0,visible=0,entered=0,ratios=0,coarse=0,minimum=Infinity,maximum=0,unknown=false
  for(const draw of draws) {
    const model=modelFor(draw)
    if(model && model.blocks && model.positions && model.faces) {
      const blocks=model.blocks,origin=draw.origin
      for(let first=0;first<blocks.length;first+=16) {
        // A host turn may grow Wasm memory. Reacquire borrowed views for every
        // bounded chunk; no pre-yield typed view is read after resumption.
        {
          const positions=model.positions,faces=model.faces
          for(let index=first;index<Math.min(first+16,blocks.length);++index) {
            const block=blocks[index]
            if(!block.faces || !block.faces.length) continue
            const f=block.faces[0]
            let px=0,py=0,pz=0
            for(let j=0;j<3;j++) {
              const i=faces[f+j]*3
              px+=positions[i]/3;py+=positions[i+1]/3;pz+=positions[i+2]/3
            }
            px+=origin?origin[0]:0;py+=origin?origin[1]:0;pz+=origin?origin[2]:0
            const wasVisible=sampleProjection(before.projectionView,px,py,pz,block.du,block.dv,a)
            const isVisible=sampleProjection(after.projectionView,px,py,pz,block.du,block.dv,b)
            if(!isVisible) continue
            ++visible
            if(!wasVisible) {++entered;continue}
            motion=Math.max(motion,Math.hypot(b.x-a.x,b.y-a.y))
            if(a.density>0 && b.density>0) {
              const ratio=b.density/a.density
              if(Number.isNaN(ratio))unknown=true
              else {
                ++ratios;minimum=Math.min(minimum,ratio);maximum=Math.max(maximum,ratio)
                if(ratio<0.9)++coarse
              }
            }
          }
        }
        yield
      }
    }
    // Missing/empty sources must not form an unbounded non-yielding scan.
    yield
  }
  if(unknown || !ratios) return visible ? {rebase:true,coarsening:null} : null
  // The upper median is below .9 exactly when a strict majority is below it.
  // Counts preserve that decision without retaining/sorting an unbounded array.
  return {rebase:minimum<0.5 || maximum>2 || motion>0.5 || entered>visible/4,
    coarsening:coarse>Math.floor(ratios/2) && maximum<=1.1}
}

module.exports = {projectedViewChange}
