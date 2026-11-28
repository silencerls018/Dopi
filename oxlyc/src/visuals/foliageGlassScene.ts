import * as THREE from 'three';

export type FoliageGlassScene = {
  setPointer: (x: number, y: number) => void;
  setView: (x: number, y: number) => void;
  setViewport: (view: { zoom: number; offset: { x: number; y: number } }) => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
};
type Callbacks = { onStatus?: (status: 'ready' | 'fallback') => void };

/** Reused from the author-contact scene: the same leaf geometry, veins, lighting and glass shader.
 * The canvas adapter adds viewport coupling and a bounded full-screen render budget. */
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

  const backgroundCanvas = document.createElement('canvas');
  backgroundCanvas.width = 768;
  backgroundCanvas.height = 640;
  const backgroundContext = backgroundCanvas.getContext('2d');
  if (!backgroundContext) throw new Error('Canvas 2D is unavailable');
  const base = backgroundContext.createLinearGradient(0, 0, 768, 120);
  base.addColorStop(0, '#d9dbc1');
  base.addColorStop(0.30, '#95a47c');
  base.addColorStop(0.64, '#355d34');
  base.addColorStop(1, '#11291d');
  backgroundContext.fillStyle = base;
  backgroundContext.fillRect(0, 0, 768, 640);
  const daylight = backgroundContext.createRadialGradient(160, 0, 10, 160, 0, 620);
  daylight.addColorStop(0, '#fffff1dd');
  daylight.addColorStop(0.50, '#dbe6ba40');
  daylight.addColorStop(1, '#dbe6ba00');
  backgroundContext.fillStyle = daylight;
  backgroundContext.fillRect(0, 0, 768, 640);
  const shade = backgroundContext.createLinearGradient(0, 80, 250, 640);
  shade.addColorStop(0, '#07180e00');
  shade.addColorStop(1, '#07180e70');
  backgroundContext.fillStyle = shade;
  backgroundContext.fillRect(0, 0, 768, 640);
  const background = track(new THREE.CanvasTexture(backgroundCanvas));
  background.colorSpace = THREE.SRGBColorSpace;
  scene.background = background;

  scene.add(new THREE.HemisphereLight('#f6ffe8', '#21371b', 1.7));
  const sun = new THREE.DirectionalLight('#fffbd8', 2.1);
  sun.position.set(-4, 5, 5);
  scene.add(sun);
  const fill = new THREE.DirectionalLight('#b8d6a1', 0.9);
  fill.position.set(4, -1, -1);
  scene.add(fill);

  // A gently cupped, round-pointed leaf, with UVs running from stem to tip.
  const segmentsAcross = 10, segmentsAlong = 18;
  const leafPositions = [], leafUVs = [], indices = [];
  for (let j = 0; j <= segmentsAlong; j++) {
    const v = j / segmentsAlong;
    const profile = Math.pow(Math.max(0.0001, Math.sin(Math.PI * v)), 0.72);
    for (let i = 0; i <= segmentsAcross; i++) {
      const u = i / segmentsAcross, cross = u * 2 - 1;
      leafPositions.push(cross * profile * 0.41, v, (0.08 - cross * cross * 0.13) * Math.sin(Math.PI * v));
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
  leafCanvas.width = 192; leafCanvas.height = 256;
  const lc = leafCanvas.getContext('2d');
  if (!lc) throw new Error('Canvas 2D is unavailable');
  const leafGradient = lc.createLinearGradient(15, 150, 190, 20);
  leafGradient.addColorStop(0, '#31562d');
  leafGradient.addColorStop(0.40, '#639344');
  leafGradient.addColorStop(0.52, '#8bb05d');
  leafGradient.addColorStop(0.62, '#63904c');
  leafGradient.addColorStop(1, '#99bb67');
  lc.fillStyle = leafGradient; lc.fillRect(0, 0, 192, 256);
  const speckle = lc.getImageData(0, 0, 192, 256);
  for (let p = 0; p < speckle.data.length; p += 4) {
    const grain = (random() - 0.5) * 10;
    speckle.data[p] += grain; speckle.data[p + 1] += grain; speckle.data[p + 2] += grain * 0.6;
  }
  lc.putImageData(speckle, 0, 0);
  lc.strokeStyle = '#e1edb448'; lc.lineWidth = 1.3;
  lc.beginPath(); lc.moveTo(96, 256); lc.bezierCurveTo(93, 170, 98, 80, 96, 0); lc.stroke();
  lc.lineWidth = 0.65; lc.strokeStyle = '#d9e6aa3c';
  for (let v = 35; v < 245; v += 25) {
    for (const side of [-1, 1]) {
      lc.beginPath(); lc.moveTo(96, v + 15);
      lc.quadraticCurveTo(96 + side * 20, v + 3, 96 + side * 84, v - 35);
      lc.stroke();
    }
  }
  const leafTexture = track(new THREE.CanvasTexture(leafCanvas));
  leafTexture.colorSpace = THREE.SRGBColorSpace;
  leafTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const leafMaterial = track(new THREE.MeshStandardMaterial({ map: leafTexture, roughness: 0.76, metalness: 0, side: THREE.DoubleSide }));
  const stemMaterial = track(new THREE.MeshStandardMaterial({ color: '#71834e', roughness: 0.88 }));

  const botanicals = new THREE.Group();
  scene.add(botanicals);
  const leafRecords: { position: THREE.Vector3; angle: number; size: number; turn: number; tilt: number; phase: number; color: THREE.Color }[] = [];

  const point = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const branchDefinitions = [
    { points: [point(-4.1, -3.2, -1.6), point(-3.3, -1.1, -1.4), point(-3.5, 1.0, -1.2), point(-2.2, 3.5, -1.8)], leaves: 23, scale: 0.58 },
    { points: [point(3.8, -3.2, 0.0), point(2.8, -1.1, 0.3), point(3.4, 1.1, 0.1), point(2.6, 3.4, 0.6)], leaves: 27, scale: 0.58 },
    { points: [point(1.8, -3.5, 1.2), point(1.1, -1.8, 1.3), point(1.9, -0.4, 0.9), point(3.0, 1.9, 0.9)], leaves: 21, scale: 0.53 },
    { points: [point(-2.4, -3.3, 0.6), point(-1.0, -2.3, 0.4), point(-0.8, -0.8, 0.1), point(0.2, 0.8, -0.2)], leaves: 20, scale: 0.56 },
    { points: [point(0.3, 3.8, -2.7), point(1.8, 2.0, -2.2), point(1.5, 0.8, -2.4), point(0.6, -1.4, -2.3)], leaves: 23, scale: 0.59 },
    { points: [point(-4.9, -0.6, -2.2), point(-3.3, 0.4, -2.0), point(-1.6, 0.7, -2.1), point(-0.7, 2.1, -2.4)], leaves: 20, scale: 0.51 },
    { points: [point(4.7, 3.8, -0.6), point(4.0, 1.9, -0.2), point(4.6, -0.2, -0.4), point(3.9, -2.8, -0.2)], leaves: 22, scale: 0.60 },
    { points: [point(-0.5, -3.9, -1.0), point(0.6, -2.7, -0.8), point(2.2, -2.3, -1.0), point(2.9, -0.9, -0.8)], leaves: 15, scale: 0.62 }
  ];
  for (let b = 0; b < branchDefinitions.length; b++) {
    const definition = branchDefinitions[b];
    const curve = new THREE.CatmullRomCurve3(definition.points);
    const stemGeometry = track(new THREE.TubeGeometry(curve, 48, 0.012, 5, false));

    botanicals.add(new THREE.Mesh(stemGeometry, stemMaterial));
    for (let i = 0; i < definition.leaves; i++) {
      const t = 0.035 + i / definition.leaves * 0.94;
      const position = curve.getPoint(t), tangent = curve.getTangent(t);
      const side = i % 2 ? -1 : 1;
      const angle = -Math.atan2(tangent.x, tangent.y) + side * (0.72 + random() * 0.49);
      const size = definition.scale * (0.64 + random() * 0.68) * (1 - 0.22 * t);
      leafRecords.push({ position, angle, size, turn: (random() - 0.5) * 0.85, tilt: (random() - 0.5) * 0.55, phase: random() * Math.PI * 2, color: new THREE.Color().setHSL(0.25 + random() * 0.06, 0.15 + random() * 0.19, 0.59 + random() * 0.24) });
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
      dummy.rotation.set(leaf.tilt + Math.sin(time * 0.43 + leaf.phase) * 0.025, leaf.turn, leaf.angle + Math.sin(time * 0.35 + leaf.phase) * 0.012);
      dummy.scale.set(leaf.size * (0.96 + Math.sin(leaf.phase) * 0.12), leaf.size, leaf.size);
      dummy.updateMatrix(); leaves.setMatrixAt(i, dummy.matrix);
      if (time === 0) leaves.setColorAt(i, leaf.color);
    });
    leaves.instanceMatrix.needsUpdate = true;
    if (time === 0 && leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  }
  placeLeaves(0);

  const target = track(new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, samples: 2 }));
  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const uniforms = {
    uScene: { value: target.texture },
    uSize: { value: new THREE.Vector2(670, 470) },
    uMouse: { value: new THREE.Vector2(0, 0) },
    uGrain: { value: 0.42 }
  };
  const glassMaterial = track(new THREE.ShaderMaterial({
    uniforms, depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D uScene;
      uniform vec2 uSize,uMouse;
      uniform float uGrain;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
      void main(){
        vec2 uv=vUv;
        vec2 glassPixel=uv*uSize;
        float pebble=noise(glassPixel*.43);
        float secondary=noise(glassPixel*.34+17.);
        float milk=(1.-smoothstep(.06,.78,uv.x))*.55+.30;
        float frost=uGrain*(.62+milk*.7);
        vec2 displacement=(vec2(pebble,secondary)-.5)*.0035*frost;
        displacement+=vec2(sin(uv.y*13.+uMouse.x*.25),cos(uv.x*12.+uMouse.y*.3))*.0008;
        vec3 color=vec3(0.);
        vec2 radius=(vec2(.55)+1.75*frost)/uSize;
        for(int i=0;i<9;i++){
          float angle=float(i)*2.399963;
          vec2 offset=vec2(cos(angle),sin(angle))*radius*sqrt(float(i)/8.);
          color+=texture2D(uScene,uv+displacement+offset).rgb/9.;
        }
        // Fine square embossing, anchored on the front surface of the glass.
        vec2 gridSpace=(glassPixel+uMouse*1.8)/10.;
        vec2 gridCell=abs(fract(gridSpace)-.5);
        float grid=smoothstep(.445,.497,max(gridCell.x,gridCell.y));
        float reverseGrid=smoothstep(.455,.50,max(abs(fract(gridSpace+vec2(.08))-.5).x,abs(fract(gridSpace+vec2(.08))-.5).y));
        color+=vec3(.20,.23,.17)*grid*.12;
        color-=vec3(.12,.15,.09)*reverseGrid*.07;
        // Broad warm reflected daylight moves across the pane with the view.
        vec2 lamp=vec2(.20+uMouse.x*.35,.94+uMouse.y*.11);
        vec2 lightDelta=(uv-lamp)/vec2(.39,.53);
        float reflection=exp(-dot(lightDelta,lightDelta)*1.4);
        float ridge=smoothstep(.35,.78,pebble)*(.55+secondary*.45);
        color+=vec3(.68,.67,.52)*reflection*(.17+ridge*.10)*(.5+uGrain*.6);
        color=mix(color,vec3(.68,.72,.56),milk*uGrain*.07);
        color+=(hash(floor(glassPixel))-.5)*.013*uGrain;
        gl_FragColor=vec4(max(color,vec3(0.)),1.);
        #include <colorspace_fragment>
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
    camera.position.set(x * 0.72 - panX, -y * 0.42 + panY,
      (width < 440 ? 11 : 8.8) / THREE.MathUtils.clamp(Math.pow(viewport.zoom, 0.22), 0.68, 1.65));
    camera.lookAt(x * 0.12 - panX, -y * 0.08 + panY, -0.75);
    uniforms.uMouse.value.set(x, -y);
  }
  function draw() {
    if (disposed || !width || !height) return;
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
    target.setSize(Math.round(width * dpr), Math.round(height * dpr));
    uniforms.uSize.value.set(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    botanicals.scale.x = width < 440 ? 0.57 : 1;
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
