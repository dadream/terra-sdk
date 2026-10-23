const assert=require('assert')
const {mergeImageryDemand}=require('../../sdk/js/imagery/imagery_demand')

module.exports=function(merge=mergeImageryDemand) {
  const tile=level=>({level,matrix:level+1,row:0,column:0}),root=tile(0)
  const targets=[1,2].map(resourceId=>({resourceId,geometryKey:'mesh:'+resourceId,texture:root}))
  const row=(i,level,fitted=false)=>({...targets[i],texture:tile(level),sourceTexture:root,
    ...(fitted?{imageryPixelError:1.2}:{})})
  const measurements=new Map(targets.map(draw=>[draw.resourceId,{resourceId:draw.resourceId,visible:true,pixelsPerUv:Infinity}]))
  const options={sameView:true,viewRevision:1,measurementsCurrent:true,scheduledImagery:true,tileSize:256,
    hidden:()=>false,rootDraw:draw=>draw}
  const fitted=draws=>({draws,quality:{planningComplete:false,spatialCut:true,coverageGuaranteed:true,
    demandReady:true,targetPixelError:1.25,cameraCurrent:true}})
  const preview=draws=>({draws,quality:{planningComplete:false,measurementPending:true,cameraCurrent:true,targetPixelError:1.25}})
  const step=(previous,plan,configuration=options)=>merge(targets,previous,plan,measurements,
    Array.from(measurements.values()),configuration).plan
  const initial=step(null,fitted([row(0,1,true),row(1,1,true)]))
  let current=initial
  for(let n=0;n<12;++n) {
    current=step(current,preview([row(n%2,2)]))
    assert(current.draws.every(draw=>draw.texture.level===1),
      'Measurement preview replaced current fitted demand')
    assert.deepStrictEqual(current.draws.map(draw=>draw.geometryKey),['mesh:1','mesh:2'],
      'Partial measurements reordered unchanged terrain goals')
    assert.strictEqual(current.quality.planningComplete,false)
  }
  const next=step(current,fitted([row(1,3,true),row(0,2,true)]))
  assert.deepStrictEqual(next.draws.map(draw=>draw.texture.level),[2,3],
    'A newer fitted core cut could not replace the retained goals')
  // The first preview of another camera may retain useful old detail. A later
  // preview in that camera must not mistake those old rows for its own proof.
  const changed={...options,sameView:false,viewRevision:2}
  const oldDetail=step(initial,preview([row(0,0),row(1,0)]),changed)
  assert(oldDetail.draws.every(draw=>draw.texture.level===1))
  const newPreview=step(oldDetail,preview([row(0,2),row(1,2)]),{...changed,sameView:true})
  assert(newPreview.draws.every(draw=>draw.texture.level===2),'Old-camera fitted rows blocked current coverage preview')
  const seeded=step(null,preview([row(0,1)]))
  const growing=step(seeded,preview([row(1,2)]))
  assert.strictEqual(growing.draws.find(draw=>draw.resourceId===2).texture.level,2,
    'Stable fitted demand prevented a previously unmeasured mesh from progressing')
  console.log('Imagery demand stability: current fitted goals survive repeated previews, new fitted cuts replace them, stale-camera detail and initial coverage keep progressing')
}
if(require.main===module)module.exports()
