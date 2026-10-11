const PLANES = [p => p[3]+p[0], p => p[3]-p[0], p => p[3]+p[1],
  p => p[3]-p[1], p => p[3]+p[2], p => p[3]-p[2]]
function dot(a, b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
function spectral(a, b) {
  const aa=dot(a,a), bb=dot(b,b), ab=dot(a,b)
  return Math.sqrt(Math.max(0,(aa+bb+Math.hypot(aa-bb,2*ab))/2))
}
function transform(m,p) {
  return [0,4,8,12].map(i=>m[i]*p[0]+m[i+1]*p[1]+m[i+2]*p[2]+m[i+3])
}

module.exports = {PLANES, dot, spectral, transform}
