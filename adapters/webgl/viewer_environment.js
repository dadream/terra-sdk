'use strict'

function program(gl, vertex, fragment, uniforms) {
  const shaders = [], linked = gl.createProgram()
  if (!linked) throw Error('Environment program allocation failed')
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type)
      if (!shader) throw Error('Environment shader allocation failed')
      shaders.push(shader); gl.shaderSource(shader, source); gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(linked, shader)
    }
    gl.linkProgram(linked)
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(linked))
    const locations = {}
    for (const name of uniforms) locations[name] = gl.getUniformLocation(linked, 'u_' + name)
    return {id: linked, index: gl.getAttribLocation(linked, 'a_index'), ...locations}
  } catch (error) { gl.deleteProgram(linked); throw error }
  finally { for (const shader of shaders) gl.deleteShader(shader) }
}

// Azimuth runs clockwise from local north. Terrain normals and sky rays
// share the world-space direction at the view target, independent of yaw.
function sunDirection(options, center) {
  const rad = Math.PI / 180, {sin, cos} = Math
  const a = options.sunAzimuthDegrees * rad, z = options.sunZenithDegrees * rad
  const east = sin(z) * sin(a), north = sin(z) * cos(a), up = cos(z)
  if (!center) return [east, north, up]
  const lon = center.longitude * rad, lat = center.latitude * rad
  const horizontal = up * cos(lat) - north * sin(lat)
  return [east * cos(lon) + horizontal * sin(lon), north * cos(lat) + up * sin(lat),
    horizontal * cos(lon) - east * sin(lon)]
}

// One immutable 16-float index buffer covers the fullscreen triangle and all
// feature batches, including WebGL1. Route/point positions travel in uniforms.
class ViewerEnvironment {
  constructor(gl) { this.gl = gl; this.sky = this.features = this.indices = null }
  indicesFor(p) {
    const gl = this.gl
    if (!this.indices) {
      this.indices = gl.createBuffer()
      if (!this.indices) throw Error('Environment vertex buffer allocation failed')
      gl.bindBuffer(gl.ARRAY_BUFFER, this.indices)
      gl.bufferData(gl.ARRAY_BUFFER, Float32Array.from({length: 16}, (_, i) => i), gl.STATIC_DRAW)
    } else gl.bindBuffer(gl.ARRAY_BUFFER, this.indices)
    gl.enableVertexAttribArray(p.index); gl.vertexAttribPointer(p.index, 1, gl.FLOAT, false, 0, 0)
  }
  variants() {
    const v2 = typeof this.gl.fenceSync === 'function'
    return {head: (v2 ? '#version 300 es\n' : '') + 'precision highp float;\n',
      attribute: v2 ? 'in' : 'attribute', send: v2 ? 'out' : 'varying', read: v2 ? 'in' : 'varying',
      output: v2 ? 'out vec4 pixel;\n' : '', color: v2 ? 'pixel' : 'gl_FragColor'}
  }
  background(frame, sun) {
    const gl = this.gl, e = frame.environment
    if (!frame.radius || !e || !e.enabled) return
    if (!this.sky) {
      const v = this.variants()
      const vertex = v.head + v.attribute + ' float a_index;' + v.send + ' vec2 uv;\n' +
        'void main(){uv = vec2(a_index == 1. ? 3. : -1., a_index == 2. ? 3. : -1.); gl_Position=vec4(uv,1.,1.);}'
      // Sample the exponential density along the clipped shell segment.
      // One midpoint far above a low observer misses most of the air.
      // The default drawing buffer expects display-encoded sky radiance.
      const fragment = v.head + v.read + ' vec2 uv;\n' + v.output +
        'uniform mat3 u_basis; uniform vec2 u_scale; uniform vec3 u_eye,u_sun; uniform float u_exposure,u_turbidity,u_disk;\n' +
        'void main(){vec3 ray=normalize(u_basis*vec3(uv*u_scale,-1.)); float b=dot(u_eye,ray);' +
        'float det=b*b-dot(u_eye,u_eye)+1.025*1.025; vec3 cell=ray*850.;' +
        'float star=step(.9975,fract(sin(dot(floor(cell),vec3(13.1,97.3,43.7)))*43758.54))*(1.-smoothstep(.05,.52,length(fract(cell)-.5)));' +
        'vec3 light=vec3(.0001,.0002,.0005)+star;float mu=dot(ray,u_sun);' +
        'if(det>0.){float d=sqrt(det),a=max(0.,-b-d),z=max(a,-b+d);' +
        'float ground=b*b-dot(u_eye,u_eye)+1.; if(ground>=0. && -b-sqrt(ground)>a) z=min(z,-b-sqrt(ground));' +
        'float ds=(z-a)*.25,rho=0.;' +
        'for(int i=0;i<4;i++){vec3 p=u_eye+ray*(a+(float(i)+.5)*ds);rho+=exp(min(0.,1.-length(p))/.003);}' +
        'float day=smoothstep(-.11,.12,dot(normalize(u_eye+ray*((a+z)*.5)),u_sun));' +
        'vec3 trans=exp(-vec3(4.8,10.5,22.)*ds*rho);float rayleigh=.75*(1.+mu*mu);' +
        'float mie=.14*u_turbidity/pow(max(.06,1.49-1.4*mu),1.5);' +
        'light=light*trans*(1.-smoothstep(0.,.003,ds*rho*day))+(1.-trans)*(vec3(.47,.65,1.)*rayleigh+vec3(.16,.13,.1)*mie)*day;}' +
        'light+=vec3(6.,4.8,3.5)*u_disk*smoothstep(.99994,.999992,mu);' +
        v.color + '=vec4(pow(1.-exp(-light*u_exposure),vec3(1./2.2)),1.);}'
      this.sky = program(gl, vertex, fragment, ['basis','scale','eye','sun','exposure','turbidity','disk'])
    }
    const p = this.sky, snapshot = frame.snapshot, view = snapshot.viewMatrix
    gl.useProgram(p.id); this.indicesFor(p); gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.depthMask(false)
    gl.uniformMatrix3fv(p.basis, false, new Float32Array([view[0],view[1],view[2],view[4],view[5],view[6],view[8],view[9],view[10]]))
    gl.uniform2f(p.scale, 1 / frame.projectionScale[0], 1 / frame.projectionScale[1])
    gl.uniform3fv(p.eye, snapshot.cameraPosition.map(v => v / frame.radius)); gl.uniform3fv(p.sun, sun)
    gl.uniform1f(p.exposure, e.exposure); gl.uniform1f(p.turbidity, e.turbidity); gl.uniform1f(p.disk, e.sunEnabled ? 1 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true); gl.enable(gl.DEPTH_TEST)
  }
  overlays(frame) {
    const gl = this.gl, features = frame.overlays
    if (!features || !features.points.length && !features.route) return
    if (!this.features) {
      const v = this.variants()
      this.features = program(gl, v.head + v.attribute + ' float a_index; uniform vec3 u_points[16]; uniform mat4 u_projection; uniform float u_size,u_log;' +
        'void main(){gl_Position=u_projection*vec4(u_points[int(a_index)],1.); if(u_log>0.)gl_Position.z=(2.*clamp(log2(1.+max(0.,gl_Position.w))*u_log,0.,1.)-1.)*gl_Position.w;gl_PointSize=u_size;}',
      v.head+v.output+'uniform vec4 u_color;void main(){'+v.color+'=u_color;}', ['points[0]', 'projection','size','color','log'])
    }
    const p = this.features, points = new Float32Array(48)
    gl.useProgram(p.id); this.indicesFor(p); gl.uniformMatrix4fv(p.projection, false, frame.projection); gl.uniform1f(p.log,frame.logDepth || 0)
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    // The projected POIs have already passed the public front-facing test.
    // Keep terrain depth for conventional projection. Log depth overlays use
    // the same normalized depth written by the surface in the vertex below.
    const draw = (vertices, mode, size, color, opacity) => {
      const value = /^#[a-f\d]{6}$/i.test(color) ? parseInt(color.slice(1), 16) : 0x367ec5
      gl.uniform4f(p.color, (value>>16)/255, ((value>>8)&255)/255, (value&255)/255, opacity); gl.uniform1f(p.size, size)
      for (let first=0; first<vertices.length;) {
        const count=Math.min(16,vertices.length-first)
        for (let i=0;i<count;++i) for (let axis=0;axis<3;++axis) points[i*3+axis]=vertices[first+i][axis]-frame.eyeOrigin[axis]
        gl.uniform3fv(p['points[0]'],points); gl.drawArrays(mode,0,count)
        first+=count===16 && mode===gl.LINE_STRIP ? 15 : count
      }
    }
    if (features.route) { gl.lineWidth(features.route.widthPixels); draw(features.route.worlds, gl.LINE_STRIP, 1, features.route.color, features.route.opacity) }
    if (features.points.length) draw(features.points.map(p=>p.world),gl.POINTS,7,'#f7bb57',1)
    gl.disable(gl.BLEND)
  }
  destroy() {
    const gl = this.gl
    if (this.indices) gl.deleteBuffer(this.indices)
    for (const p of [this.sky, this.features]) if (p) gl.deleteProgram(p.id)
    this.sky = this.indices = this.features = null
  }
}
module.exports = {ViewerEnvironment, sunDirection}
