import * as THREE from 'three';

export type FoliageGlassScene = {
  setPointer: (x: number, y: number) => void;
  setView: (x: number, y: number) => void;
  setViewport: (view: { zoom: number; offset: { x: number; y: number } }) => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
};
type Callbacks = { onStatus?: (status: 'ready' | 'fallback') => void };

/** Instanced foliage behind a depth-aware pane. Only the leaves and camera move each frame. */
export function createFoliageGlassScene(host: HTMLElement, callbacks: Callbacks = {}): FoliageGlassScene {
  const resources: { dispose: () => void }[] = [];
  const cleanups: (() => void)[] = [];
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motion = { x: 0, y: 0, paused: media.matches };
  let renderer: THREE.WebGLRenderer | undefined;
  let disposed = false, requestedPause = false, raf = 0;
  let wake: () => void = () => {};
  let invalidate: () => void = () => {};
  let viewport = { zoom: 1, offset: { x: 0, y: 0 } };
  const viewAngle = { x: 0, y: 0 };
  const track = <T extends { dispose: () => void }>(resource: T): T => { resources.push(resource); return resource; };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    cleanups.splice(0).reverse().forEach(cleanup => cleanup());
    resources.splice(0).reverse().forEach(resource => resource.dispose());
    if (renderer) {
      renderer.dispose();
      if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
      renderer.domElement.remove();
    }
  };
  const controller: FoliageGlassScene = {
    setPointer: (x, y) => {
      motion.x = Number.isFinite(x) ? THREE.MathUtils.clamp(x, -1, 1) : 0;
      motion.y = Number.isFinite(y) ? THREE.MathUtils.clamp(y, -1, 1) : 0;
    },
    setView: (x, y) => {
      viewAngle.x = Number.isFinite(x) ? THREE.MathUtils.clamp(x, -1, 1) : 0;
      viewAngle.y = Number.isFinite(y) ? THREE.MathUtils.clamp(y, -1, 1) : 0;
      invalidate();
    },
    setViewport: next => {
      if (!Number.isFinite(next.zoom) || next.zoom <= 0 || !Number.isFinite(next.offset.x) || !Number.isFinite(next.offset.y)) return;
      viewport = next;
      invalidate();
    },
    setPaused: paused => {
      requestedPause = paused;
      motion.paused = paused || media.matches;
      wake();
    },
    dispose,
  };
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'low-power' });
    const engine = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(renderer.domElement);
  let seed = 9274;
  function random() { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483646; }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
  camera.position.set(0, 0, 8.8);

  // Bake the distant canopy and out-of-focus sunspots once, behind the moving branches.
  const backgroundCanvas = document.createElement('canvas');
  backgroundCanvas.width = 1024;
  backgroundCanvas.height = 768;
  const sky = backgroundCanvas.getContext('2d');
  if (!sky) throw new Error('Canvas 2D is unavailable');
  const base = sky.createLinearGradient(180, 0, 740, 768);
  base.addColorStop(0, '#679278');
  base.addColorStop(.38, '#23594b');
  base.addColorStop(.72, '#103f3b');
  base.addColorStop(1, '#062329');
  sky.fillStyle = base;
  sky.fillRect(0, 0, 1024, 768);

  const daylight = sky.createRadialGradient(148, 50, 4, 148, 50, 440);
  daylight.addColorStop(0, '#fff4c6ed');
  daylight.addColorStop(.38, '#d1ed9d85');
  daylight.addColorStop(1, '#afd79800');
  sky.fillStyle = daylight;
  sky.fillRect(0, 0, 1024, 768);
  for (let i = 0; i < 155; i++) {
    const x = random() * 1024;
    const y = random() * 768;
    const radius = 3 + Math.pow(random(), 2) * 54;
    const light = Math.exp(-Math.hypot(x - 148, y - 50) / 350);
    const disc = sky.createRadialGradient(x, y, 0, x, y, radius);
    disc.addColorStop(0, '#fff4bf');
    disc.addColorStop(.62, '#dcffc9ba');
    disc.addColorStop(1, '#efffda00');
    sky.fillStyle = disc;
    sky.globalAlpha = (.11 + .58 * random()) * light;
    sky.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const background = track(new THREE.CanvasTexture(backgroundCanvas));
  background.colorSpace = THREE.SRGBColorSpace;
  background.repeat.set(.94, .94);
  scene.background = background;

  const haze = new THREE.Fog('#427364', 9, 15);
  scene.fog = haze;
  scene.add(new THREE.HemisphereLight('#e6fce0', '#568b84', 1.3));
  const sun = new THREE.DirectionalLight('#ffefb2', 3.15);
  sun.position.set(-5, 6, 3);
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#8adcc8', .92);
  fill.position.set(3, -2, 2);
  scene.add(fill);

  // Asymmetric blades fold along their midrib and curl away at the tip.
  const segmentsAcross = 12, segmentsAlong = 22;
  const leafPositions = [], leafUVs = [], indices = [];
  for (let j = 0; j <= segmentsAlong; j++) {
    const v = j / segmentsAlong;
    const arch = Math.sin(Math.PI * v);
    const profile = Math.pow(arch, .88) * (.33 - .1 * v);
    for (let i = 0; i <= segmentsAcross; i++) {
      const u = i / segmentsAcross, cross = u * 2 - 1;
      const x = cross * profile + .055 * v * v;
      const fold = (.062 - .084 * Math.abs(cross) - .029 * cross * cross) * arch;
      const twist = cross * (.09 * v - .032) * arch;
      const curl = .105 * Math.sin(v * 3.9) - .055 * v * v;
      leafPositions.push(x, v, fold + twist + curl);
      leafUVs.push(u, v);
    }
  }
  for (let j = 0; j < segmentsAlong; j++) for (let i = 0; i < segmentsAcross; i++) {
    const a = j * (segmentsAcross + 1) + i, b = a + segmentsAcross + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const leafGeometry = track(new THREE.BufferGeometry());
  leafGeometry.setAttribute('position', new THREE.Float32BufferAttribute(leafPositions, 3));
  leafGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(leafUVs, 2));
  leafGeometry.setIndex(indices);
  leafGeometry.computeVertexNormals();

  const leafCanvas = document.createElement('canvas');
  leafCanvas.width = 256;
  leafCanvas.height = 512;
  const lc = leafCanvas.getContext('2d');
  if (!lc) throw new Error('Canvas 2D is unavailable');
  const blade = lc.createLinearGradient(0, 0, 256, 0);
  blade.addColorStop(0, '#d3df88');
  blade.addColorStop(.04, '#579568');
  blade.addColorStop(.38, '#63a86a');
  blade.addColorStop(.497, '#307651');
  blade.addColorStop(.51, '#256153');
  blade.addColorStop(.76, '#328567');
  blade.addColorStop(.97, '#316b5c');
  blade.addColorStop(1, '#97c47d');
  lc.fillStyle = blade;
  lc.fillRect(0, 0, 256, 512);
  const stemShade = lc.createLinearGradient(0, 0, 0, 512);
  stemShade.addColorStop(0, '#d6e88573');
  stemShade.addColorStop(.4, '#73964400');
  stemShade.addColorStop(1, '#032e2ac9');
  lc.fillStyle = stemShade;
  lc.fillRect(0, 0, 256, 512);
  const speckle = lc.getImageData(0, 0, 256, 512);
  for (let p = 0; p < speckle.data.length; p += 4) {
    const grain = (random() - .5) * 17;
    speckle.data[p] += grain;
    speckle.data[p + 1] += grain;
    speckle.data[p + 2] += grain * .6;
  }
  lc.putImageData(speckle, 0, 0);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 45; i++) {
      const y = 36 + i * 10.6 + random() * 5;
      const reach = Math.min(104, y * .8) * (.86 + .28 * random());
      lc.strokeStyle = i % 3 === 0 ? '#d5ef9a70' : '#cbf6ad29';
      lc.lineWidth = i % 3 === 0 ? 1.65 : .75;
      lc.beginPath();
      lc.moveTo(128, y);
      lc.bezierCurveTo(128 + side * 47, y - reach * .54, 128 + side * 99, y - reach * .48, 128 + side * 124, y - reach);
      lc.stroke();
    }
  }
  lc.fillStyle = '#d7e88eae';
  lc.beginPath();
  lc.moveTo(124, 512);
  lc.lineTo(128, 0);
  lc.lineTo(132, 512);
  lc.fill();
  const leafTexture = track(new THREE.CanvasTexture(leafCanvas));
  leafTexture.colorSpace = THREE.SRGBColorSpace;
  leafTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const leafMaterial = track(new THREE.MeshStandardMaterial({
    map: leafTexture, roughness: .58, side: THREE.DoubleSide,
  }));
  const stemMaterial = track(new THREE.MeshStandardMaterial({ color: '#658359', roughness: .84 }));

  const botanicals = new THREE.Group();
  scene.add(botanicals);
  const leafRecords: { position: THREE.Vector3; angle: number; size: number; turn: number; tilt: number; phase: number; color: THREE.Color }[] = [];

  const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const branchDefinitions = [
    // Silhouettes beyond the focal plane.
    { points: [point(-6, -3.5, -3.5), point(-4.2, -.6, -3.3), point(-3.8, 1.5, -3), point(-2.1, 3.6, -3.3)], leaves: 18, scale: 1.34 },
    { points: [point(4.8, 4.4, -3.8), point(2.8, 2.5, -3.6), point(1.6, 1.1, -3.2), point(1.2, -.2, -3.3)], leaves: 15, scale: 1.02 },
    { points: [point(5.9, -3.8, -2.5), point(4.3, -1.5, -2.4), point(3.9, .2, -2.6), point(2.4, 1.8, -2.5)], leaves: 14, scale: 1.28 },
    { points: [point(-3.4, -4, -2.3), point(-1.3, -2.6, -2.5), point(.6, -2, -2.6), point(2.5, -1.8, -2.4)], leaves: 14, scale: 1.03 },
    // Curves enter from the frame edges, leaving a quieter opening for editing.
    { points: [point(-5.5, 2.6, .1), point(-3.7, 2.1, .2), point(-2.5, 1.2, 0), point(-1.2, .96, -.3)], leaves: 12, scale: .81 },
    { points: [point(-4.2, -3.7, .1), point(-2.4, -2.1, .2), point(-2.25, -.7, .35), point(-1.54, .29, .18)], leaves: 12, scale: 1.06 },
    { points: [point(5.3, -3.6, .1), point(3.2, -2.2, -.2), point(2.4, -.8, .09), point(2.7, 1.15, .38)], leaves: 14, scale: 1.35 },
    { points: [point(4.8, 3.4, .45), point(3.6, 2.03, .07), point(1.94, 1.63, .12), point(.86, 1.12, .28)], leaves: 12, scale: .82 },
    { points: [point(.3, -3.8, .2), point(.64, -2.5, .13), point(1.5, -1.56, .11), point(1.56, -.65, .03)], leaves: 9, scale: .82 },
    // Near leaves fall softly out of focus.
    { points: [point(-4.7, -3.4, 2.4), point(-3.2, -1.51, 2.2), point(-3.13, -.3, 2.3), point(-2.62, .62, 2.1)], leaves: 9, scale: 1.48 },
    { points: [point(4.2, 2.9, 2.1), point(3.55, 1.43, 2), point(3.17, -.6, 2.3), point(2.38, -1.46, 2.2)], leaves: 10, scale: 1.31 },
  ];
  for (const definition of branchDefinitions) {
    const curve = new THREE.CatmullRomCurve3(definition.points);
    const stemGeometry = track(new THREE.TubeGeometry(curve, 40, .011 * definition.scale, 5, false));
    botanicals.add(new THREE.Mesh(stemGeometry, stemMaterial));
    for (let i = 0; i < definition.leaves; i++) {
      const t = (i + .4 + random() * .28) / definition.leaves;
      const position = curve.getPointAt(t), tangent = curve.getTangentAt(t);
      const side = i % 2 ? -1 : 1;
      const angle = -Math.atan2(tangent.x, tangent.y) + side * (.68 + random() * .8 - t * .22);
      const size = definition.scale * (.76 + random() * .54) * (1 - .35 * t);
      const shade = position.z > 1 ? .28 : .48;
      const color = new THREE.Color().setHSL(.18 + random() * .22, .21 + random() * .24, shade + random() * .32);
      leafRecords.push({
        position, angle, size, color,
        turn: (random() - .5) * 1.67,
        tilt: (random() - .5) * .93,
        phase: random() * Math.PI * 2,
      });
    }
  }
  const leaves = track(new THREE.InstancedMesh(leafGeometry, leafMaterial, leafRecords.length));
  leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  leaves.frustumCulled = false;
  botanicals.add(leaves);
  const dummy = new THREE.Object3D();
  function placeLeaves(time: number) {
    leafRecords.forEach((leaf, i) => {
      dummy.position.copy(leaf.position);
      const breeze = Math.sin(time * .58 + leaf.position.x * .95 + leaf.position.y * .48);
      const flutter = Math.sin(time * .84 + leaf.phase);
      dummy.rotation.set(leaf.tilt + .027 * flutter, leaf.turn + .046 * breeze, leaf.angle + .021 * breeze + .009 * flutter);
      dummy.scale.set(leaf.size * (.9 + Math.sin(leaf.phase) * .21), leaf.size, leaf.size);
      dummy.updateMatrix(); leaves.setMatrixAt(i, dummy.matrix);
      if (time === 0) leaves.setColorAt(i, leaf.color);
    });
    leaves.instanceMatrix.needsUpdate = true;
    if (time === 0 && leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  }
  placeLeaves(0);

  // A sparse layer of sunlit motes shares the camera and is occluded by the foliage.
  const moteCount = 150;
  const motePositions = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    motePositions.set([random() * 10 - 5, random() * 7 - 3.5, random() * 3.6 - 1.8], i * 3);
  }
  const moteGeometry = track(new THREE.BufferGeometry());
  moteGeometry.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMaterial = track(new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uScale: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float uTime, uScale;
      varying float vLight;
      void main() {
        float phase = position.x * 17. + position.z * 7.;
        vec3 p = position;
        p.xy += vec2(sin(uTime * .23 + phase), cos(uTime * .19 + position.y)) * .13;
        vec4 view = modelViewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp((5. + 2.6 * sin(phase)) * uScale * 9. / -view.z, 1., 12.);
        float shade = smoothstep(-3., 5., -position.x + position.y);
        vLight = (.15 + .85 * shade) * (.11 + .07 * sin(uTime * .49 + phase));
      }
    `,
    fragmentShader: `
      varying float vLight;
      void main() {
        vec2 p = gl_PointCoord - .5;
        float profile = exp(-dot(p, p) * 23.);
        gl_FragColor = vec4(1., .91, .55, profile * vLight);
      }
    `
  }));
  botanicals.add(new THREE.Points(moteGeometry, moteMaterial));

  const target = track(new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, samples: 2 }));
  target.depthTexture = new THREE.DepthTexture(1, 1);
  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const uniforms = {
    uScene: { value: target.texture },
    uDepth: { value: target.depthTexture },
    uClip: { value: new THREE.Vector2(camera.near, camera.far) },
    uFocusDistance: { value: camera.position.z },
    uSize: { value: new THREE.Vector2() },
    uMouse: { value: new THREE.Vector2() }
  };
  const glassMaterial = track(new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D uScene, uDepth;
      uniform vec2 uSize, uMouse, uClip;
      uniform float uFocusDistance;
      float defocus(vec2 uv) {
        float depth = texture2D(uDepth, uv).r;
        float distanceZ = (uClip.x * uClip.y) / (uClip.y - depth * (uClip.y - uClip.x));
        return smoothstep(.4, 3.4, abs(distanceZ - uFocusDistance));
      }
      float grain(vec2 p) {
        return fract(52.982 * fract(dot(p, vec2(.06711056, .00583715))));
      }
      void main() {
        vec2 pixel = vUv * uSize;
        vec2 frost = vec2(grain(pixel), grain(pixel.yx + 17.)) - .5;

        // Clear in the middle, fluted towards the sides. Refraction stays in CSS pixels.
        float edge = smoothstep(.21, .5, abs(vUv.x - .5));
        float ridge = (pixel.x + uMouse.x * 2. + sin(vUv.y * 4.) * .32) * .29;
        float bend = sin(ridge) * 3.4 * edge;
        vec2 uv = vUv + (vec2(bend, 0.) + frost * (.16 + edge * .37)) / uSize;
        float blur = defocus(uv);
        vec2 radius = (.82 + 4.5 * blur + 1.2 * edge) / uSize;
        vec3 color = texture2D(uScene, uv).rgb;
        float weight = 1.;
        for (int i = 1; i < 9; i++) {
          float angle = float(i) * 2.399963;
          vec2 offset = vec2(cos(angle), sin(angle)) * sqrt(float(i) / 8.);
          vec2 sampleUv = uv + offset * radius;
          // Reject sharp leaves from the distant blur to keep a clean silhouette.
          float coverage = 1. - smoothstep(.1, .6, blur - defocus(sampleUv));
          color += texture2D(uScene, sampleUv).rgb * coverage;
          weight += coverage;
        }
        color /= weight;

        // Light scattered through the pane, strongest beneath the upper-left canopy.
        vec2 lamp = vec2(.15, .95) + uMouse * vec2(.034, .024);
        vec2 delta = (vUv - lamp) * vec2(1.32, 1.);
        float light = exp(-dot(delta, delta) * 4.5);
        float shaft = delta.x + .63 * delta.y;
        float rays = .5 + .25 * sin(shaft * 31.) + .25 * sin(shaft * 58. + .7);
        color += vec3(1., .92, .56) * light * (.016 + .095 * rays * rays);
        color += vec3(1., .82, .48) * exp(-dot(delta, delta) * 24.) * .088;
        float glint = pow(.5 + .5 * cos(ridge), 18.);
        color += vec3(.77, 1., .88) * glint * edge * (.005 + .026 * light);
        color *= 1. - .36 * smoothstep(.25, .76, length(vUv - .5));
        color *= .76 + .24 * vUv.y;
        gl_FragColor = vec4(max(color, vec3(0.)), 1.);
        #include <colorspace_fragment>
        gl_FragColor.rgb += frost.x * .016;
      }
    `
  }));
  const paneGeometry = track(new THREE.PlaneGeometry(2, 2));
  postScene.add(new THREE.Mesh(paneGeometry, glassMaterial));


  const pointer = new THREE.Vector2(), desiredPointer = new THREE.Vector2();
  let width = 0, height = 0, time = 0, last = performance.now(), visible = true;
  function updateCamera() {
    const x = pointer.x + viewAngle.x * 2.2, y = pointer.y + viewAngle.y * 2.2;
    const panX = Math.tanh(viewport.offset.x / Math.max(width, 1)) * 0.85;
    const panY = Math.tanh(viewport.offset.y / Math.max(height, 1)) * 0.65;
    const distance = (width < 440 ? 11 : 8.8) / THREE.MathUtils.clamp(Math.pow(viewport.zoom, .22), .68, 1.65);
    camera.position.set(x * .72 - panX, -y * .42 + panY, distance);
    camera.lookAt(x * .12 - panX, -y * .08 + panY, -.75);
    haze.near = distance + .3;
    haze.far = distance + 6;
    background.offset.set(.03 - x * .004 + panX * .012, .03 + y * .004 - panY * .012);
    uniforms.uFocusDistance.value = distance;
    uniforms.uMouse.value.set(x, -y);
  }
  function draw() {
    if (disposed || !width || !height) return;
    moteMaterial.uniforms.uTime.value = time;
    engine.setRenderTarget(target);
    engine.render(scene, camera);
    engine.setRenderTarget(null);
    engine.render(postScene, postCamera);
  }
  function resize() {
    if (disposed) return;
    width = host.clientWidth; height = host.clientHeight;
    if (!width || !height) return;
    engine.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(1_600_000 / (width * height))));
    engine.setSize(width, height, false);
    const dpr = engine.getPixelRatio();
    moteMaterial.uniforms.uScale.value = dpr;
    target.setSize(Math.round(width * dpr), Math.round(height * dpr));
    uniforms.uSize.value.set(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    botanicals.scale.x = THREE.MathUtils.clamp(camera.aspect / 1.55, .46, 1.5);
    updateCamera();
    draw();
  }
  const canAnimate = () => !disposed && visible && !document.hidden && !motion.paused;
  function update(now: number) {
    raf = 0;
    if (!canAnimate()) return;
    if (now - last >= 1000 / 30) {
      const delta = Math.min((now - last) / 1000, 0.15); last = now;
      time += delta;
      desiredPointer.set(motion.x, motion.y);
      pointer.lerp(desiredPointer, 1 - Math.exp(-delta * 9));
      updateCamera();
      botanicals.rotation.z = Math.sin(time * 0.20) * 0.005;
      placeLeaves(time);
      draw();
    }
    raf = requestAnimationFrame(update);
  }
  wake = () => {
    invalidate();
    if (!canAnimate()) { cancelAnimationFrame(raf); raf = 0; return; }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(update); }
  };
  // Explicit pan/zoom and view controls still draw when ambient motion is paused.
  // Coalesce input bursts and never render a covered/hidden canvas.
  let dirtyFrame = 0;
  invalidate = () => {
    if (disposed || !visible || document.hidden || dirtyFrame) return;
    dirtyFrame = requestAnimationFrame(() => { dirtyFrame = 0; updateCamera(); draw(); });
  };
  cleanups.push(() => cancelAnimationFrame(dirtyFrame));
  const resizeObserver = new ResizeObserver(resize);
  cleanups.push(() => resizeObserver.disconnect());
  resizeObserver.observe(host);
  const intersectionObserver = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; wake(); });
  cleanups.push(() => intersectionObserver.disconnect());
  intersectionObserver.observe(host);
  document.addEventListener('visibilitychange', wake);
  cleanups.push(() => document.removeEventListener('visibilitychange', wake));
  const reducedMotionChanged = () => controller.setPaused(requestedPause);
  media.addEventListener('change', reducedMotionChanged);
  cleanups.push(() => media.removeEventListener('change', reducedMotionChanged));
  const contextLost = (event: Event) => {
    event.preventDefault();
    dispose();
    callbacks.onStatus?.('fallback');
  };
  engine.domElement.addEventListener('webglcontextlost', contextLost);
  cleanups.push(() => engine.domElement.removeEventListener('webglcontextlost', contextLost));
  resize();
  wake();
  callbacks.onStatus?.('ready');
  } catch {
    dispose();
    callbacks.onStatus?.('fallback');
  }
  return controller;
}
