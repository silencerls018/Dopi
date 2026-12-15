import * as T from 'three'

type Project = (point: T.Vector3, x: number, y: number, depth: number) => void

// A radial light atlas shared by all position lamps without an auxiliary DOM canvas.
function beaconTexture() {
  const stops = [
    [0, 1],
    [0.075, 0.85],
    [0.21, 0.33],
    [0.48, 0.09],
    [1, 0],
  ]
  const pixels = new Uint8Array(128 * 128 * 4).fill(255)
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const r = Math.min(1, Math.hypot(x - 63.5, y - 63.5) / 64)
      const end = stops.findIndex(([at]) => at >= r)
      const [a, v] = stops[end - 1]
      const [b, w] = stops[end]
      pixels[(y * 128 + x) * 4 + 3] = 255 * T.MathUtils.lerp(v, w, (r - a) / (b - a))
    }
  }
  const texture = new T.DataTexture(pixels, 128, 128)
  texture.generateMipmaps = true
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.needsUpdate = true
  return texture
}

export function addTraffic(scene: T.Scene, worldAt: Project) {
  const key = new T.DirectionalLight(0x78e1ff, 2.8)
  const rim = new T.DirectionalLight(0xff4488, 4.5)
  key.position.set(-4, 8, 3)
  rim.position.set(5, 2, -1)
  scene.add(key, rim, new T.HemisphereLight(0x89bced, 0x34547b, 1.25))
  const shell = new T.MeshPhongMaterial({
    color: 0x24334a,
    specular: 0x657a9d,
    shininess: 28,
    flatShading: true,
    side: T.DoubleSide,
  })
  const belt = new T.MeshPhongMaterial({ color: 0x060f20, specular: 0x134f76, shininess: 54, side: T.DoubleSide })
  const chine = new T.MeshPhongMaterial({ color: 0x708399, specular: 0xbadcff, shininess: 35, side: T.DoubleSide })
  const amber = new T.MeshBasicMaterial({ color: 0xffb975 })
  const white = new T.MeshBasicMaterial({ color: 0xceffff })
  const red = new T.MeshBasicMaterial({ color: 0xff3159 })
  const box = new T.BoxGeometry()
  const glowMap = beaconTexture()
  const beamMesh = new T.PlaneGeometry(1, 1)
  function beacon(body: T.Group, x: number, y: number, z: number, color: number, scale: number) {
    const light = new T.Sprite(
      new T.SpriteMaterial({ map: glowMap, color, blending: T.AdditiveBlending, transparent: true, depthWrite: false }),
    )
    // Use our own quad so disposal never touches Three's global sprite geometry.
    light.geometry = beamMesh
    light.position.set(x, y, z)
    light.scale.set(scale, scale, 1)
    body.add(light)
    return light
  }
  // Cross sections of the shuttle hull in local coordinates.
  function loft(sections: [x: number, y: number, halfHeight: number, halfWidth: number][]) {
    const v: number[] = [],
      idx: number[] = []
    const ring = [
      [-1, -0.46],
      [-0.64, -1],
      [0.67, -1],
      [1, -0.35],
      [1, 0.37],
      [0.55, 1],
      [-0.58, 1],
      [-1, 0.43],
    ]
    sections.forEach(([x, y, h, w], j) => {
      ring.forEach(([z, dy], i) => {
        v.push(x, y + dy * h, w * z)
        if (j === 0) return
        const n = (j - 1) * 8 + i,
          next = (j - 1) * 8 + ((i + 1) % 8)
        idx.push(n, next, n + 8, next, next + 8, n + 8)
      })
    })
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(v, 3))
    geometry.setIndex(idx)
    geometry.computeVertexNormals()
    return geometry
  }
  const hull = loft([
    [-2.08, 0.08, 0.09, 0.48],
    [-1.67, 0.04, 0.31, 0.76],
    [0.42, 0, 0.32, 0.72],
    [1.71, -0.04, 0.22, 0.52],
    [2.27, -0.09, 0.047, 0.21],
  ])
  const cockpit = loft([
    [-1.48, 0.29, 0.03, 0.4],
    [-0.89, 0.35, 0.2, 0.54],
    [0.43, 0.36, 0.19, 0.52],
    [1.52, 0.18, 0.022, 0.41],
  ])
  const thruster = loft([
    [-0.84, 0.03, 0.12, 0.17],
    [-0.52, 0, 0.21, 0.23],
    [0.26, 0.0, 0.19, 0.22],
    [0.88, -0.03, 0.05, 0.11],
  ])
  function streak(
    body: T.Group,
    x: number,
    y: number,
    z: number,
    length: number,
    h: number,
    color: number,
    intensity: number,
  ) {
    const material = new T.ShaderMaterial({
      uniforms: { uTint: { value: new T.Color(color) }, uIntensity: { value: intensity } },
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      vertexShader: `
        varying vec2 vUv;
        void main(){
          vUv=uv;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        uniform vec3 uTint;
        uniform float uIntensity;
        void main(){
          float d=(vUv.y-.5)/(.018+.26*vUv.x);
          float a=exp(-d*d)*(1.-vUv.x)*(1.-vUv.x);
          gl_FragColor=vec4(uTint,a*uIntensity);
        }`,
    })
    const mesh = new T.Mesh(beamMesh, material)
    mesh.position.set(x + length * 0.5, y, z)
    mesh.scale.set(length, h, 1)
    body.add(mesh)
  }
  function shuttle(hero: boolean, direction: number) {
    const ship = new T.Group()
    const body = new T.Group()
    ship.add(body)
    body.rotation.y = direction > 0 ? 0.4 : Math.PI + 0.32
    body.add(new T.Mesh(hull, shell), new T.Mesh(cockpit, belt))
    const tail = beacon(body, -2.05, 0.07, 0, 0xff2449, 1.5)
    const nose = beacon(body, 2.21, -0.09, 0, 0x8cebff, 1.65)
    streak(body, -1.96, 0.05, 0, -5.8, 0.57, 0xff2344, 0.62)
    streak(body, 2.2, -0.08, 0, 4.75, 1.48, 0x6dd7ff, 0.29)
    if (hero) {
      // Batch the cabin windows, fins and lights by material.
      const details = new Map<T.Material, T.Matrix4[]>()
      function part(material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, rot = 0) {
        const matrix = new T.Matrix4()
          .makeRotationZ(rot)
          .scale(new T.Vector3(w, h, d))
          .setPosition(x, y, z)
        const instances = details.get(material)
        if (instances) instances.push(matrix)
        else details.set(material, [matrix])
      }
      part(chine, -0.32, 0.55, 0, 1.59, 0.08, 0.63)
      part(shell, -1.06, 0.65, 0, 0.08, 0.28, 0.055)
      part(belt, -0.42, -0.31, 0, 2.61, 0.16, 0.62)
      for (const side of [-1, 1]) {
        const z = side * 0.93
        const engine = new T.Mesh(thruster, shell)
        engine.position.set(-1.39, -0.084, z)
        body.add(engine)
        part(chine, -0.95, -0.064, side * 0.78, 1.08, 0.062, 0.76)
        part(shell, -1.84, 0.257, z, 0.53, 0.57, 0.08, 0.45)
        part(red, -2.24, -0.066, z, 0.064, 0.153, 0.31)
        part(red, -1.88, -0.067, side * 1.142, 0.52, 0.042, 0.035)
        part(white, 1.873, -0.063, side * 0.39, 0.46, 0.047, 0.073)
        part(white, 0.66, -0.16, side * 0.69, 0.84, 0.025, 0.05)
        for (let n = 0; n < 6; n++)
          part(n === 0 || n === 5 ? white : amber, -0.83 + 0.226 * n, 0.372, side * 0.54, 0.16, 0.108, 0.035)
        beacon(body, -2.24, -0.067, z, 0xff252c, 0.86)
        streak(body, -2.26, -0.067, z, -3.8, 0.24, 0xff3338, 0.63)
      }
      for (const [material, matrices] of details) {
        const mesh = new T.InstancedMesh(box, material, matrices.length)
        matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix))
        body.add(mesh)
      }
      const lamp = beacon(body, -1.06, 0.812, 0, 0xff2744, 0.35)
      lamp.material.opacity = 0.89
    }
    scene.add(ship)
    return { ship, tail, nose }
  }
  const routes = [
    {
      start: -0.23,
      end: 1.24,
      altitude: 0.285,
      slope: 0.092,
      near: 44,
      far: 78,
      duration: 24,
      at: 0.39,
      size: 1.11,
      hero: true,
    },
    {
      start: 0.94,
      end: 0.084,
      altitude: 0.428,
      slope: -0.063,
      near: 141,
      far: 102,
      duration: 31,
      at: 0.357,
      size: 0.63,
    },
    {
      start: 0.93,
      end: 0.11,
      altitude: 0.445,
      slope: -0.063,
      near: 141,
      far: 102,
      duration: 31,
      at: 0.305,
      size: 0.45,
    },
    { start: 0.16, end: 0.92, altitude: 0.515, slope: 0.026, near: 131, far: 107, duration: 36, at: 0.373, size: 0.47 },
    { start: 0.78, end: 0.18, altitude: 0.602, slope: -0.035, near: 185, far: 130, duration: 30, at: 0.49, size: 0.43 },
    { start: 1.15, end: -0.25, altitude: 0.18, slope: 0.087, near: 74, far: 93, duration: 38, at: 0.46, size: 0.39 },
  ].map((route) => ({ ...route, ...shuttle(!!route.hero, Math.sign(route.end - route.start)) }))
  function updateTraffic(time: number) {
    for (const route of routes) {
      const t = (route.at + time / route.duration) % 1
      const x = T.MathUtils.lerp(route.start, route.end, t)
      const y = route.altitude + route.slope * t + 0.004 * Math.sin(time * 0.78 + route.duration)
      const depth = T.MathUtils.lerp(route.near, route.far, t)
      worldAt(route.ship.position, x, y, depth)
      route.ship.rotation.z = -route.slope / (route.end - route.start) / 1.7768 + 0.01 * Math.cos(time * 0.7)
      route.ship.scale.setScalar(route.size)
      route.tail.material.opacity = 0.85 + 0.14 * Math.sin(time * 3.2 + route.at)
      route.nose.material.opacity = 0.93 + 0.07 * Math.cos(time * 2.3 + route.at)
    }
  }
  return { updateTraffic, hero: routes.find(route => route.hero)!.ship }
}
