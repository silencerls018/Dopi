import * as T from 'three'
import { F, tau, type Random } from './drawing'
import { point } from './portrait'

const { sin, cos, PI, pow, exp, max, min } = Math
function curvedPetal() {
  const g = new T.PlaneGeometry(2, 2, 20, 20)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      v = 0.5 + 0.5 * y
    const w = pow(max(0.001, sin(v * PI)), 0.52) * (0.46 + 0.56 * v)
    const notch = 0.135 * exp(-x * x * w * w * 30) * pow(v, 6)
    const z = 0.57 * w * x * x + 0.2 * y * y + 0.19 * x * y + 0.077 * sin(5 * v + x * 3)
    p.setXYZ(i, x * w, y - notch, z)
  }
  g.computeVertexNormals()
  return g
}

function petalLayer(count: number) {
  const vertexShader = `
  attribute vec4 pigment;
  varying vec4 vPigment;
  varying vec2 st; varying float light;
  void main(){
    st=uv;vPigment=pigment;
    vec3 n=normalize(normalMatrix*mat3(instanceMatrix)*normal);
    vec3 key=normalize(vec3(-.9,.75,.35));
    light=.24+.64*abs(dot(n,key))+.16*n.x;
    gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
  }`
  const fragmentShader = `
    varying vec2 st;varying float light;
    varying vec4 vPigment;
    void main(){
      vec2 v=st*2.-1.;
      float spine=exp(-v.x*v.x*88.);
      float strands=cos(25.*v.x+1.5*sin(4.*v.y));
      float edge=smoothstep(.81,.99,abs(v.x));
      float blush=.16+.74*(1.-st.y)+.085*spine+.014*strands;
      vec3 color=mix(vec3(1.,.961,.985),vPigment.rgb,blush);
      color+=vec3(1.,.69,.52)*(light-.54)*.38;
      color+=vec3(1.,.89,.91)*.16*edge;
      float feather=1.-smoothstep(.84,1.,max(abs(v.x),abs(v.y)));
      gl_FragColor=vec4(color,vPigment.a*feather);
    }`

  const material = new T.ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
  material.forceSinglePass = true
  const geometry = curvedPetal()
  const pigment = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4)
  pigment.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('pigment', pigment)
  const mesh = new T.InstancedMesh(geometry, material, count)
  mesh.frustumCulled = false
  mesh.renderOrder = 1
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  return {
    mesh,
    pigment,
    dispose() {
      mesh.dispose()
      material.dispose()
      geometry.dispose()
    },
  }
}
export function createPetals(scene: T.Scene, camera: T.PerspectiveCamera, rand: Random) {
  const foreground = new T.Scene()
  const buffer = new T.WebGLRenderTarget(512, 288, { depthBuffer: false, stencilBuffer: false })
  // The near focus plane is resolved with a disk aperture, keeping the drawing sharp.
  const blur = new T.ShaderMaterial({
    uniforms: { pic: { value: buffer.texture }, texel: { value: new T.Vector2() } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    premultipliedAlpha: true,
    vertexShader: `varying vec2 st;
      void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader: `uniform sampler2D pic;
      varying vec2 st;
      uniform vec2 texel;
      void main(){
        vec4 base=texture2D(pic,st);
        if(base.a<.005 && texture2D(pic,st+texel).a+texture2D(pic,st-texel).a+texture2D(pic,st+texel*vec2(-1.,1.)).a+texture2D(pic,st+texel*vec2(1.,-1.)).a<.001)discard;
        vec4 c=base;
        vec2 z=vec2(1.,0.);
        for(int j=0;j<19;j++){
          z=mat2(-.73737,.67549,-.67549,-.73737)*z;
          c+=texture2D(pic,st+texel*z*sqrt((float(j)+.65)/19.));
        }
        gl_FragColor=c*.05;
      }`,
  })
  const screen = new T.Mesh(new T.PlaneGeometry(2, 2), blur)
  screen.frustumCulled = false
  screen.renderOrder = 6
  scene.add(screen)
  // Group the flowers by focus plane for two instanced draws, regardless of petal count.
  const closeCount = 4,
    count = 26
  const near = petalLayer(closeCount),
    far = petalLayer(count - closeCount)
  foreground.add(near.mesh)
  scene.add(far.mesh)
  const transform = new T.Object3D()
  const list: Array<(phase: number) => void> = []
  for (let i = 0; i < count; i++) {
    const close = i < closeCount
    const { mesh, pigment } = close ? near : far
    const slot = close ? i : i - closeCount
    const z = close ? 1580 + rand() * 430 : 520 + rand() * 807
    const tint = i % 4 === 1 ? [1, 0.743, 0.823] : i % 4 === 2 ? [0.91, 0.724, 0.902] : [1, 0.525, 0.68]
    pigment.setXYZ(slot, tint[0], tint[1], tint[2])
    let x = -520 + rand() * 3520,
      h = (i * 0.618 + rand() * 0.12) % 1
    if (close) {
      x = [-180, 2110, 2565, 1400][i]
      h = [0.46, 0.67, 0.27, 0.08][i]
    }
    const a = rand() * tau,
      b = rand() * tau,
      size = close ? 88 + rand() * 48 : 14 + rand() * 28
    list.push((phase) => {
      const f = (h + phase) % 1,
        r = phase * tau
      const dist = z + 64 * sin(r + b) + 120 * sin(2 * r + a)
      const px = x + 830 * f + 137 * sin(r * 2 + a) + 83 * sin(r + b)
      const py = -385 + 2460 * f + 57 * cos(r * 2 + a) + 54 * sin(3 * r + b)
      transform.position.set(...point(px, py, dist))
      transform.rotation.set(
        0.52 + cos(2 * r + a) * 0.9 + 0.24 * sin(4 * r + b),
        a + r + sin(3 * r + b) * 0.83,
        0.68 * sin(2 * r + b) + b + 0.47 * cos(3 * r + a),
      )
      transform.scale.setScalar(size * (1 - z / F))
      transform.updateMatrix()
      mesh.setMatrixAt(slot, transform.matrix)
      const opacity =
        (close ? 0.76 : 0.88) * T.MathUtils.smoothstep(f, 0, 0.1) * (1 - T.MathUtils.smoothstep(f, 0.9, 1))
      pigment.setW(slot, opacity)
    })
  }
  return {
    render(phase: number, gl: T.WebGLRenderer) {
      for (const update of list) update(phase)
      near.mesh.instanceMatrix.needsUpdate = far.mesh.instanceMatrix.needsUpdate = true
      near.pigment.needsUpdate = far.pigment.needsUpdate = true
      const w = gl.domElement.width,
        h = gl.domElement.height
      const scale = min(1, 600 / w, 500 / h)
      buffer.setSize(max(1, Math.floor(w * scale)), max(1, Math.floor(h * scale)))
      blur.uniforms.texel.value.set(0.006, (0.006 * w) / h)
      gl.setRenderTarget(buffer)
      gl.setClearColor(0, 0)
      try {
        gl.render(foreground, camera)
      } finally {
        gl.setRenderTarget(null)
        gl.setClearColor(0xf9f5fc, 1)
      }
    },
    dispose() {
      near.dispose()
      far.dispose()
      screen.geometry.dispose()
      blur.dispose()
      buffer.dispose()
      foreground.clear()
    },
  }
}
