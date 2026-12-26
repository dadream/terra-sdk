// A plane's maximum over an axis-aligned box occurs at its support corner.
// Evaluate in world space without allocating/projecting eight corners. The
// scale-aware margin keeps cancellation at globe coordinates conservative.
const MARGIN=1e-12
function outsidePlane(minimum,maximum,origin,plane) {
  let bound=plane[3],magnitude=Math.abs(bound)+1
  for(let axis=0;axis<3;++axis) {
    const value=plane[axis]*((plane[axis]>=0?maximum[axis]:minimum[axis])+origin[axis])
    bound+=value;magnitude+=Math.abs(value)
  }
  return Number.isFinite(bound)&&bound < -magnitude*MARGIN
}
function outsideFrustumBox(minimum, maximum, origin, planes) {
  if (!planes) return false
  for (const plane of planes)if(outsidePlane(minimum,maximum,origin,plane))return true
  return false
}

// -1 means wholly outside. Other masks contain only planes crossing the box;
// its descendants need no tests against planes that enclose the whole source.
// Unknown/oversized plane sets keep the ordinary complete test.
function frustumBoxMask(minimum,maximum,origin,planes) {
  if(!planes||planes.length>31)return undefined
  let mask=0
  for(let i=0;i<planes.length;++i) {
    const plane=planes[i]
    let hi=plane[3],lo=hi,highMagnitude=Math.abs(hi)+1,lowMagnitude=highMagnitude
    for(let axis=0;axis<3;++axis) {
      const positive=plane[axis]>=0
      const high=plane[axis]*((positive?maximum[axis]:minimum[axis])+origin[axis])
      const low=plane[axis]*((positive?minimum[axis]:maximum[axis])+origin[axis])
      hi+=high;highMagnitude+=Math.abs(high)
      lo+=low;lowMagnitude+=Math.abs(low)
    }
    if(Number.isFinite(hi)&&hi < -highMagnitude*MARGIN)return -1
    if(!Number.isFinite(lo)||lo<=lowMagnitude*MARGIN)mask|=1<<i
  }
  return mask
}
function outsideFrustumMask(minimum,maximum,origin,planes,mask) {
  for(let i=0;i<planes.length;++i)
    if((mask&(1<<i))&&outsidePlane(minimum,maximum,origin,planes[i]))return true
  return false
}

module.exports = {outsideFrustumBox,frustumBoxMask,outsideFrustumMask}
