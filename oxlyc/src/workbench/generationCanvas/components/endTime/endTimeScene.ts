import * as THREE from 'three'
import {
  createEndTimeViewportBinding,
  updateEndTimeViewportBinding,
  resolveEndTimeCameraTarget,
  END_TIME_DEFAULT_DISTANCE,
  END_TIME_MIN_DISTANCE,
  END_TIME_MAX_DISTANCE,
} from './endTimeCamera'
import type { EndTimeViewport } from './endTimeCamera'

export type { EndTimeViewport } from './endTimeCamera'

export type EndTimeMode = 'observe' | 'canvas'

export interface EndTimeSceneOptions {
  onTime?: (progress: number) => void
  /** Rendering failures are terminal for this instance; the owner can show its static fallback. */
  onError?: (error: Error) => void
  maxFps?: number
}

export interface EndTimeScene {
  resize(width: number, height: number): void
  setMode(mode: EndTimeMode): void
  orbit(dx: number, dy: number): void
  dolly(delta: number): void
  setPointer(x: number, y: number): void
  setTime(progress: number): void
  setPlaying(playing: boolean): void
  setViewport(viewport: Partial<EndTimeViewport>): void
  setFocus(focus: { x: number; y: number } | null): void
  setActivity(amount: number): void
  resetCamera(): void
  setIntensity(intensity: number): void
  dispose(): void
}

/** Import this module lazily. Creating a scene is the only operation that allocates WebGL resources. */
export function createEndTimeScene(canvas: HTMLCanvasElement, options: EndTimeSceneOptions = {}): EndTimeScene {
  const mobile = window.matchMedia('(max-width: 700px)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
  const resources = new Set<{ dispose(): void }>();
  let removeLifecycle: (() => void) | undefined;
  function releaseResources() {
    for (const resource of resources) resource.dispose();
    resources.clear();
    renderer.renderLists.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.width = 0;
    canvas.height = 0;
  }
  try {
  renderer.setDrawingBufferSize(1, 1, Math.min(window.devicePixelRatio || 1, 1.25));
  renderer.setClearColor(0x000000, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(39, 1, .1, 100);
  const world = new THREE.Group();
  scene.add(world);
  world.rotation.z = .24;

  let seed = 6187;
  function random() {
    seed = seed * 16807 % 2147483647;
    return (seed - 1) / 2147483646;
  }

  // One seamless, mipmapped noise field for both the distant clouds and the rotating gas.
  const noisePixels = new Uint8Array(256 * 256);
  for (let i = 0; i < noisePixels.length; i++) noisePixels[i] = random() * 256;
  const noiseMap = new THREE.DataTexture(noisePixels, 256, 256, THREE.RedFormat);
  noiseMap.wrapS = noiseMap.wrapT = THREE.RepeatWrapping;
  noiseMap.magFilter = THREE.LinearFilter;
  noiseMap.minFilter = THREE.LinearMipmapLinearFilter;
  noiseMap.generateMipmaps = true;
  noiseMap.needsUpdate = true;
  resources.add(noiseMap);

  const palettes = [
    ['#fff1ce', '#ff9953', '#789cfc'],
    ['#eefff9', '#64dcf2', '#8375ea'],
    ['#fff1ee', '#f199c4', '#8585ff']
  ].map(palette => palette.map(color => new THREE.Color(color)));
  const uniforms = {
    uTime: { value: 21 }, uIntensity: { value: 1 }, uNoise: { value: noiseMap },
    uHot: { value: new THREE.Color() }, uWarm: { value: new THREE.Color() },
    uCool: { value: new THREE.Color() }, uActivity: { value: 0 },
    uAspect: { value: 1 }, uPixelRatio: { value: renderer.getPixelRatio() },
    uPointer: { value: new THREE.Vector2() }, uFocus: { value: new THREE.Vector3(.63, .5, 0) }
  };
  const pointer = new THREE.Vector2(), pointerTarget = new THREE.Vector2();
  let viewportBinding = createEndTimeViewportBinding();
  const cameraPan = new THREE.Vector2();
  const cameraRight = new THREE.Vector3(), cameraUp = new THREE.Vector3();
  const target = new THREE.Vector3(), bufferSize = new THREE.Vector2();
  let width = 0, height = 0, progress = .15, playing = !reducedMotion;
  let mode: EndTimeMode = 'canvas';
  let intensity = .82, activity = 0, visible = typeof IntersectionObserver !== 'function';
  let disposed = false, failed = false, hasSize = false, raf = 0;
  const requestedFps = options.maxFps ?? 30;
  const maxFps = Number.isFinite(requestedFps) ? Math.max(1, Math.min(60, requestedFps)) : 30;
  const frameInterval = 1000 / maxFps;
  let lastRenderedAt = -Infinity;
  const initialElevation = .255;
  let azimuth = .28, elevation = initialElevation, distance = END_TIME_DEFAULT_DISTANCE, manualDistance = END_TIME_DEFAULT_DISTANCE;
  let cameraGoal = { distance: END_TIME_DEFAULT_DISTANCE, panX: 0, panY: 0 };
  let azimuthVelocity = 0, elevationVelocity = 0, lastOrbit = 0;
  let lastNow = performance.now(), lastNotify = -1000;
  let focusStrength = 0;
  const noise = `
    uniform sampler2D uNoise;
    float noise2(vec2 p) { return texture2D(uNoise, (p + .5) / 256.).r; }
    float fbm(vec2 p) {
      const mat2 turn = mat2(1.62, -1.25, 1.25, 1.62);
      float value = .50 * noise2(p);
      p = turn * p;
      value += .26 * noise2(p);
      p = turn * p;
      value += .14 * noise2(p);
      return value + .10 * noise2(turn * p);
    }
  `;
  // Fade a filament into its mean radiance when its period is smaller than a pixel.
  const filaments = `
    float strand(float phase) {
      float detail = 1. - smoothstep(.65, 3.8, fwidth(phase));
      float wave = .5 + .5 * cos(phase);
      return mix(.2734, wave * wave * wave * wave, detail);
    }
  `;
  function material<TExtras extends Record<string, THREE.IUniform<unknown>>>(
    vertexShader: string,
    fragmentShader: string,
    extras: TExtras = {} as TExtras,
    properties: THREE.ShaderMaterialParameters = {},
  ) {
    const m = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...uniforms, ...extras }, toneMapped: false, ...properties });
    resources.add(m); return m as THREE.ShaderMaterial & { uniforms: typeof uniforms & TExtras };
  }
  function addMesh(geometry: THREE.BufferGeometry, mat: THREE.ShaderMaterial, parent: THREE.Object3D = world) {
    resources.add(geometry); const mesh = new THREE.Mesh(geometry, mat); parent.add(mesh); return mesh;
  }
  const fullscreenVertex = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
  const backdropMaterial = material(fullscreenVertex, `
    varying vec2 vUv;
    uniform float uAspect, uTime, uIntensity;
    uniform vec2 uPointer;
    uniform vec3 uWarm, uCool;
    ${noise}
    void main() {
      vec2 p = (vUv - .5) * vec2(uAspect, 1.) + uPointer * .006;
      vec2 sky = vec2(p.x, p.y - p.x * .28);
      vec2 q = sky * vec2(3.6, 6.4) + vec2(36.4 + uTime * .0018, 11.8);
      float drift = fbm(q);
      float clouds = fbm(q * 1.65 + vec2(drift * 2.7, drift * 1.8));
      float wisps = fbm(q * 6.4 + clouds * 4.2);
      float lane = sky.y + (drift - .5) * .32 + .035;
      float belt = exp(-abs(lane) * 6.7);
      float density = smoothstep(.22, .93, clouds * .62 + wisps * .38);
      float veil = density * density * (.19 + .81 * belt);
      vec3 color = vec3(.0013, .0024, .0061);
      color += uCool * (.002 + .092 * veil) * uIntensity;
      color += mix(uCool, uWarm, .65) * (.023 * belt * density * wisps) * uIntensity;
      gl_FragColor = vec4(color, 1.);
    }`, {}, { depthWrite: false, depthTest: false });
  const backdrop = addMesh(new THREE.PlaneGeometry(2, 2), backdropMaterial, scene);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -100;

  // The core occludes the far disk, while nearer gas and dust cross its silhouette.
  const coreRadius = 1.74;
  const coreMaterial = material(`
    varying vec3 vNormal, vWorld;
    void main() {
      vec4 world = modelMatrix * vec4(position, 1.);
      vNormal = mat3(modelMatrix) * normal;
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `, `
    varying vec3 vNormal, vWorld;
    uniform vec3 uWarm, uCool;
    uniform float uIntensity;
    void main() {
      float facing = max(0., dot(normalize(vNormal), normalize(cameraPosition - vWorld)));
      float rim = pow(1. - facing, 5.);
      vec3 shadow = vec3(.00018, .00029, .0008) + uCool * .001 * (1. - facing);
      gl_FragColor = vec4(shadow + uWarm * rim * .08 * uIntensity, 1.);
    }
  `);
  addMesh(new THREE.SphereGeometry(coreRadius, mobile ? 64 : 96, mobile ? 40 : 64), coreMaterial);

  // Project the lensed far side of the disk in its own sky plane. Its axis and
  // apparent radius follow the orbit, including off-centre pans and reverse views.
  const lensMaterial = material(`
    uniform float uRadius;
    varying vec2 vLens;
    varying float vTilt;
    void main() {
      vec3 center = modelViewMatrix[3].xyz;
      vec3 view = normalize(-center);
      vec3 axis = normalize(modelViewMatrix[1].xyz);
      vec3 right = cross(axis, view);
      right = dot(right, right) > .000001 ? normalize(right) : vec3(1., 0., 0.);
      vec3 up = cross(view, right);
      vTilt = dot(axis, view);
      vLens = position.xy;
      float radius = uRadius * inversesqrt(1. - uRadius * uRadius / dot(center, center));
      vec3 offset = (right * vLens.x + up * vLens.y) * radius;
      gl_Position = projectionMatrix * vec4(center + offset, 1.);
    }
  `, `
    varying vec2 vLens;
    varying float vTilt;
    uniform float uTime, uIntensity;
    uniform vec3 uHot, uWarm, uCool;
    ${noise}
    ${filaments}
    void main() {
      float radius = length(vLens);
      vec2 direction = vLens / max(radius, .001);
      float opening = sqrt(max(0., 1. - vTilt * vTilt));
      float side = direction.y * (2. * smoothstep(-.18, .18, vTilt) - 1.);
      float upper = .5 + .5 * side * opening;
      float width = .054 + (.065 + .15 * upper) * abs(direction.y) * opening;
      float d = max(0., radius - 1.);
      float t = d / width;
      vec2 stream = direction * 8. + vec2(t * 3., uTime * .055);
      float flow = noise2(stream);
      float eddies = noise2(stream * 2.2 + t * 13.);
      float bands = strand(t * 36. + flow * 3.5) + .48 * strand(t * 82. + eddies * 1.9);
      float halo = exp(-d * 3.8) * (.023 + upper * .052);
      float ring = exp(-abs(d - .021) * 105.) * .76 + exp(-abs(d - .092) * 48.) * .16;
      float gas = smoothstep(0., .24, t) * exp(-t * 1.95) * (.18 + bands) * (.38 + flow * eddies * 2.4);
      float beaming = 1. + direction.x * opening * .57;
      vec3 glow = mix(uWarm, uCool, .11) * halo;
      glow += mix(uHot, uWarm, smoothstep(.01, .19, d)) * ring * (.39 + .61 * upper);
      glow += mix(uWarm, uHot, exp(-t * 2.)) * gas * (.24 + 1.6 * upper);
      float edge = 1. - smoothstep(1.8, 2.5, radius);
      gl_FragColor = vec4(glow * beaming * edge * uIntensity, 1.);
    }
  `, { uRadius: { value: coreRadius } }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const lens = addMesh(new THREE.PlaneGeometry(5, 5), lensMaterial);
  lens.renderOrder = 1;

  // A single warped annulus replaces overlapping subpixel ribbon meshes.
  const diskGeometry = new THREE.RingGeometry(1.86, 8.1, mobile ? 144 : 224, mobile ? 24 : 36);
  diskGeometry.rotateX(-Math.PI / 2);
  const diskMaterial = material(`
    varying vec3 vLocal;
    varying float vApproach;
    uniform float uTime;
    void main() {
      vec3 p = position;
      float r = length(p.xz);
      float a = atan(p.z, p.x);
      p.y += .027 * sin(a * 3. + r * 1.9 - uTime * .035) + .012 * sin(a * 5. - r * 2.5);
      vLocal = p;
      vec3 tangent = normalize(mat3(modelMatrix) * vec3(-p.z, 0., p.x));
      vApproach = dot(tangent, normalize(cameraPosition - (modelMatrix * vec4(p, 1.)).xyz));
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    }
  `, `
    varying vec3 vLocal;
    varying float vApproach;
    uniform vec3 uHot, uWarm, uCool;
    uniform float uTime, uIntensity;
    ${noise}
    ${filaments}
    void main() {
      float r = length(vLocal.xz);
      vec2 direction = vLocal.xz / r;
      float turn = uTime * .14 / pow(r, 1.28);
      vec2 orbit = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * direction;
      float ripple = noise2(orbit * 4. + vec2(r, -r * .64));
      float radial = r + .048 * (ripple - .5);
      float flow = fbm(orbit * vec2(4., 6.) + vec2(radial * 2., -radial * 5.));
      float trails = noise2(orbit * 3. + vec2(radial * 10., radial * 22.));
      float strands = strand(radial * 46. + flow * 3.8) + .62 * strand(radial * 101. + ripple * 5.);
      float bands = .6 + .4 * cos(radial * 13. + ripple * 3. + orbit.x * 2.);
      float mass = (.033 + .26 * strands + .071 * bands) * (.26 + flow * 1.5) * (.21 + trails * 1.65);
      float falloff = smoothstep(1.86, 2.05, r) * (1. - smoothstep(4.8, 8.1, r)) * exp(-(r - 2.) * .61);
      float boost = .89 + .55 * vApproach + .48 * pow(max(0., vApproach), 5.);
      vec3 tint = mix(uHot, uWarm, smoothstep(1.94, 3.6, r));
      tint = mix(tint, uCool, smoothstep(3.8, 7.6, r) * .86);
      vec3 radiance = tint * mass * falloff * boost;
      radiance += uWarm * .046 * falloff * (1. + vApproach * .75);
      gl_FragColor = vec4(radiance * uIntensity, 1.);
    }
  `, {}, { transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, forceSinglePass: true });
  const disk = addMesh(diskGeometry, diskMaterial);
  disk.renderOrder = 2;

  const particleCount = mobile ? 3200 : 7200;
  const dustPositions=new Float32Array(particleCount*3), dustData=new Float32Array(particleCount*3);
  for(let i=0;i<particleCount;i++){
    const r = 1.95 + Math.pow(random(), .8) * 6.2, angle = random() * Math.PI * 2;
    const h = (random() + random() + random() - 1.5) * (.075 + r * .06);
    dustPositions.set([angle,r,h],i*3);
    dustData.set([random(),.45+random()*1.7,random()<.018?1:0],i*3);
  }
  const dustGeometry=new THREE.BufferGeometry();
  dustGeometry.setAttribute('position',new THREE.BufferAttribute(dustPositions,3));
  dustGeometry.setAttribute('aData',new THREE.BufferAttribute(dustData,3));resources.add(dustGeometry);
  const dustMaterial=material(`
    attribute vec3 aData;varying float vRadius,vAlpha,vSpark;varying vec2 vScreen;
    uniform float uTime,uPixelRatio,uActivity;
    void main(){float r=position.y,a=position.x+uTime*.22/pow(r,1.32);
      r+=sin(a*5.+aData.x*70.)*.025;
      vec3 p=vec3(cos(a)*r,position.z+sin(a*3.+aData.x*12.)*.045,sin(a)*r);
      vec4 mv=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;
      gl_PointSize = max(1., clamp(aData.y * 19. / (-mv.z), 1., 3.8) * uPixelRatio);
      if (aData.z > .5) gl_PointSize *= 1.8;
      vRadius = r;
      vSpark = aData.z;
      vAlpha = (.6 + .4 * sin(aData.x * 123. + uTime * .23)) * (1. - smoothstep(4., 8.1, r));
      vScreen=gl_Position.xy/gl_Position.w*.5+.5;}
  `,`
    varying float vRadius,vAlpha,vSpark;varying vec2 vScreen;
    uniform vec3 uHot,uWarm,uCool,uFocus;uniform float uIntensity,uActivity;
    void main(){float r=length(gl_PointCoord-.5);if(r>.5)discard;
      float soft=exp(-r*r*30.);
      vec3 c=mix(uHot,uWarm,smoothstep(2.,3.8,vRadius));c=mix(c,uCool,smoothstep(3.7,7.,vRadius)*.78);
      c=mix(c,uHot,vSpark*.75);
      float focus=exp(-length(vScreen-uFocus.xy)*9.)*uFocus.z;
      gl_FragColor=vec4(c,soft*vAlpha*(.13+vSpark*.40)*(1.+focus*.7+uActivity*.18)*uIntensity);}
  `,{}, {transparent:true,blending:THREE.AdditiveBlending,depthWrite:false});
  const dust=new THREE.Points(dustGeometry,dustMaterial);dust.frustumCulled=false;dust.renderOrder=4;world.add(dust);

  // Sparse, recognisably solid fragments interrupt the flow and reveal foreground/background depth.
  const fragmentGeometry=new THREE.IcosahedronGeometry(1,1);
  const fragmentPosition=fragmentGeometry.attributes.position;
  for(let i=0;i<fragmentPosition.count;i++){
    const x=fragmentPosition.getX(i),y=fragmentPosition.getY(i),z=fragmentPosition.getZ(i);
    const deform=.76+.19*Math.sin(x*13.+y*7.+z*11.)+.12*Math.cos(x*9.-z*15.);
    fragmentPosition.setXYZ(i,x*deform,y*deform*.73,z*deform);
  }
  fragmentGeometry.computeVertexNormals();resources.add(fragmentGeometry);
  const fragmentMaterial=material(`
    varying vec3 vWorld,vNormal;
    void main(){vec4 p=instanceMatrix*vec4(position,1.);vec4 w=modelMatrix*p;
      vWorld=w.xyz;vNormal=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal);
      gl_Position=projectionMatrix*viewMatrix*w;}
  `,`
    varying vec3 vWorld,vNormal;uniform vec3 uHot,uWarm,uCool;uniform float uIntensity;
    void main(){vec3 n=normalize(vNormal),v=normalize(cameraPosition-vWorld);
      vec3 l=normalize(-vWorld+vec3(0.,.8,0.));
      float lit=max(0.,dot(n,l)),rim=pow(1.-abs(dot(n,v)),4.);
      float spec=pow(max(0.,dot(reflect(-l,n),v)),18.);
      vec3 c=vec3(.004,.005,.007)+uCool*.014;
      c+=uWarm*(lit*.115+rim*.065)*uIntensity+uHot*spec*.13*uIntensity;
      gl_FragColor=vec4(c,1.);}
  `);
  const fragmentCount = mobile ? 10 : 22;
  const fragments=new THREE.InstancedMesh(fragmentGeometry,fragmentMaterial,fragmentCount);
  const dummy=new THREE.Object3D();
  for(let i=0;i<fragmentCount;i++){
    const a = random() * Math.PI * 2, r = 5.4 + random() * 2.8;
    dummy.position.set(Math.cos(a)*r,(random()-.5)*(i%6===0?3.1:1.05),Math.sin(a)*r);
    const size = .01 + Math.pow(random(), 3) * .066;
    dummy.scale.set(size*(.7+random()*.7),size*(.65+random()*1.2),size*(.75+random()*.8));
    dummy.rotation.set(random()*6,random()*6,random()*6);dummy.updateMatrix();fragments.setMatrixAt(i,dummy.matrix);
  }
  fragments.instanceMatrix.needsUpdate = true;
  resources.add(fragments);
  world.add(fragments);

  // Keep the star shell beyond the orbit camera even at its furthest dolly.
  const starCount = mobile ? 5000 : 12500;
  const starPositions = new Float32Array(starCount * 3);
  const starData = new Float32Array(starCount * 2);
  for (let i = 0; i < starCount; i++) {
    const angle = random() * Math.PI * 2;
    const z = random() * 2 - 1, radial = Math.sqrt(1 - z * z);
    const radius = 46 + random() * 10;
    starPositions.set([Math.cos(angle) * radial * radius, z * radius, Math.sin(angle) * radial * radius], i * 3);
    starData.set([random(), Math.pow(random(), 6)], i * 2);
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('aData', new THREE.BufferAttribute(starData, 2));
  resources.add(starGeometry);
  const starMaterial = material(`
    attribute vec2 aData;
    varying vec2 vStar;
    uniform float uPixelRatio;
    void main() {
      vStar = aData;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      gl_PointSize = max(1., (1.6 + 3. * aData.y + 9. * smoothstep(.87, 1., aData.y)) * uPixelRatio);
    }
  `, `
    varying vec2 vStar;
    uniform vec3 uHot, uCool;
    uniform float uTime, uIntensity;
    void main() {
      vec2 p = gl_PointCoord - .5;
      float r2 = dot(p, p);
      float bright = smoothstep(.87, 1., vStar.y);
      float twinkle = .84 + .16 * sin(uTime * .56 + vStar.x * 83.);
      float core = exp(-r2 * (22. + 230. * bright));
      float glow = exp(-r2 * 14.) * .1 * bright;
      float rays = exp(-min(abs(p.x), abs(p.y)) * 65. - r2 * 16.) * .28 * bright;
      vec3 tint = mix(uCool, uHot, vStar.x * vStar.x);
      float light = (core + glow + rays) * (.045 + vStar.y * .54) * twinkle;
      gl_FragColor = vec4(tint * light * uIntensity, 1.);
    }
  `, {}, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const stars = new THREE.Points(starGeometry, starMaterial);
  scene.add(stars);

  // A small four-pass compositor preserves thin strands while giving only hot light a broad halo.
  const targetType=renderer.extensions.has('EXT_color_buffer_float')?THREE.HalfFloatType:THREE.UnsignedByteType;
  const sceneTarget=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:true,stencilBuffer:false});
  const bloomA=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
  const bloomB=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
  resources.add(sceneTarget);resources.add(bloomA);resources.add(bloomB);
  const postScene=new THREE.Scene(),postCamera=new THREE.Camera();
  const postGeometry=new THREE.PlaneGeometry(2,2);resources.add(postGeometry);
  const brightMaterial = material(fullscreenVertex, `
    varying vec2 vUv;
    uniform sampler2D uSource;
    uniform vec2 uBufferSize;
    void main() {
      // Filter before reducing resolution so bright stars cannot flash into a grid of bloom taps.
      vec2 stepUv = .8 / uBufferSize;
      vec3 c = texture2D(uSource, vUv + stepUv).rgb + texture2D(uSource, vUv - stepUv).rgb;
      stepUv.x *= -1.;
      c += texture2D(uSource, vUv + stepUv).rgb + texture2D(uSource, vUv - stepUv).rgb;
      c *= .25;
      float peak = max(c.r, max(c.g, c.b));
      gl_FragColor = vec4(c * smoothstep(.045, .42, peak), 1.);
    }
  `, { uSource: { value: sceneTarget.texture }, uBufferSize: { value: bufferSize } }, { depthWrite: false, depthTest: false });
  const blurMaterial=material(fullscreenVertex,`
    varying vec2 vUv;uniform sampler2D uSource;uniform vec2 uDirection;
    void main(){vec3 c=texture2D(uSource,vUv).rgb*.227027;
      c+=(texture2D(uSource,vUv+uDirection*1.384615).rgb+texture2D(uSource,vUv-uDirection*1.384615).rgb)*.316216;
      c+=(texture2D(uSource,vUv+uDirection*3.230769).rgb+texture2D(uSource,vUv-uDirection*3.230769).rgb)*.070270;
      gl_FragColor=vec4(c,1.);}
  `,{uSource:{value:bloomA.texture},uDirection:{value:new THREE.Vector2()}},{depthWrite:false,depthTest:false});
  const compositeMaterial=material(fullscreenVertex,`
    varying vec2 vUv;
    uniform sampler2D uSource, uBloom;
    void main() {
      vec3 c = texture2D(uSource, vUv).rgb + texture2D(uBloom, vUv).rgb * .79;
      c *= 1.36;
      c = (c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14);
      c = pow(max(c, 0.), vec3(1. / 2.2));
      float edge = smoothstep(.24, .78, length(vUv - .5));
      float dither = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))));
      gl_FragColor = vec4(c * (1. - .34 * edge) + (dither - .5) / 255., 1.);
    }
  `,{uSource:{value:sceneTarget.texture},uBloom:{value:bloomA.texture}},{depthWrite:false,depthTest:false});
  const postQuad=new THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>(postGeometry,brightMaterial);postQuad.frustumCulled=false;postScene.add(postQuad);
  function postPass(mat: THREE.ShaderMaterial, targetBuffer: THREE.WebGLRenderTarget | null){postQuad.material=mat;renderer.setRenderTarget(targetBuffer);renderer.clear();renderer.render(postScene,postCamera);}

  function applyPalette(){
    let p=progress; let a: number, b: number, t: number;
    if(p>=.15&&p<.5){a=0;b=1;t=(p-.15)/.35;}
    else if(p>=.5&&p<.85){a=1;b=2;t=(p-.5)/.35;}
    else{if(p<.15)p+=1;a=2;b=0;t=(p-.85)/.30;}
    t=t*t*(3-2*t);
    uniforms.uHot.value.lerpColors(palettes[a][0],palettes[b][0],t);
    uniforms.uWarm.value.lerpColors(palettes[a][1],palettes[b][1],t);
    uniforms.uCool.value.lerpColors(palettes[a][2],palettes[b][2],t);
  }
  function isAlive() { return !disposed && !failed; }
  function cancelFrame() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  function fail(error: unknown) {
    if (!isAlive()) return;
    failed = true;
    cancelFrame();
    const reason = error instanceof Error ? error : new Error(String(error));
    queueMicrotask(() => { if (!disposed) options.onError?.(reason); });
  }
  function refreshCameraGoal() {
    cameraGoal = resolveEndTimeCameraTarget({ binding: viewportBinding, width, height, manualDistance, canvasMode: mode === 'canvas' });
  }
  function resize(w: number, h: number) {
    if (!isAlive()) return;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      hasSize = false;
      width = height = 0;
      cancelFrame();
      renderer.setDrawingBufferSize(1, 1, 1);
      sceneTarget.setSize(1, 1);
      bloomA.setSize(1, 1);
      bloomB.setSize(1, 1);
      return;
    }
    const nextWidth = Math.max(1, Math.round(w)), nextHeight = Math.max(1, Math.round(h));
    const pixelRatio = Math.min(
      window.devicePixelRatio || 1, 1.25,
      Math.sqrt(3_200_000 / (nextWidth * nextHeight)),
      renderer.capabilities.maxTextureSize / nextWidth,
      renderer.capabilities.maxTextureSize / nextHeight,
    );
    if (hasSize && nextWidth === width && nextHeight === height && renderer.getPixelRatio() === pixelRatio) return;
    width = nextWidth; height = nextHeight; hasSize = true;
    refreshCameraGoal();
    renderer.setDrawingBufferSize(width, height, pixelRatio);
    uniforms.uPixelRatio.value = pixelRatio;
    renderer.getDrawingBufferSize(bufferSize);
    sceneTarget.setSize(bufferSize.x, bufferSize.y);
    const divisor = mobile ? 4 : 3;
    bloomA.setSize(Math.max(1, Math.ceil(bufferSize.x / divisor)), Math.max(1, Math.ceil(bufferSize.y / divisor)));
    bloomB.setSize(bloomA.width, bloomA.height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    uniforms.uAspect.value = camera.aspect;
    lastNow = performance.now();
    requestRender();
  }
  function updateCamera(dt: number, now: number){
    if(now-lastOrbit>36){
      azimuth+=azimuthVelocity*dt*60;elevation+=elevationVelocity*dt*60;
      const damping=Math.exp(-dt*8);azimuthVelocity*=damping;elevationVelocity*=damping;
    }
    elevation=Math.max(-1.18,Math.min(1.48,elevation));
    const follow = 1-Math.exp(-dt*12);
    distance+=(cameraGoal.distance-distance)*follow;
    cameraPan.x+=(cameraGoal.panX-cameraPan.x)*follow;
    cameraPan.y+=(cameraGoal.panY-cameraPan.y)*follow;
    pointer.lerp(pointerTarget,1-Math.exp(-dt*5));uniforms.uPointer.value.copy(pointer);
    const wide = THREE.MathUtils.smoothstep(width / height, 1., 1.52);
    const composition = .52 + wide * (mode === 'canvas' ? .15 : .11);
    const d=distance;
    const a=azimuth+pointer.x*.008,e=elevation+pointer.y*.006;
    camera.position.set(Math.sin(a)*Math.cos(e)*d,Math.sin(e)*d,Math.cos(a)*Math.cos(e)*d);
    camera.lookAt(0,0,0);camera.rotateZ(-.035);
    cameraRight.set(1,0,0).applyQuaternion(camera.quaternion);
    cameraUp.set(0,1,0).applyQuaternion(camera.quaternion);
    const viewHeight=2*d*Math.tan(camera.fov*Math.PI/360);
    target.copy(cameraRight).multiplyScalar(-cameraPan.x*viewHeight*camera.aspect);
    target.addScaledVector(cameraUp,cameraPan.y*viewHeight);
    camera.position.add(target);
    camera.setViewOffset(width, height, -width * (composition - .5), height * (.14 * wide - .17), width, height);
  }
  function renderFrame(now: number) {
    const elapsed = Math.max(0, (now - lastNow) / 1000);
    const dt = Math.min(.1, Math.max(.001, elapsed));
    lastNow = now;
    if (playing) {
      // Only the palette loops. Gas, stars and fragments keep their orbital phase across the seam.
      uniforms.uTime.value += Math.min(1, elapsed);
      progress = (uniforms.uTime.value / 140) % 1;
    }
    uniforms.uIntensity.value = intensity * (mode === 'canvas' ? .90 : 1);
    uniforms.uActivity.value += (activity - uniforms.uActivity.value) * (1 - Math.exp(-dt * 6));
    uniforms.uFocus.value.z += (focusStrength - uniforms.uFocus.value.z) * (1 - Math.exp(-dt * 8));
    applyPalette();
    updateCamera(dt, now);
    fragments.rotation.y = uniforms.uTime.value * .003;
    stars.rotation.y = uniforms.uTime.value * .00018;
    renderer.setRenderTarget(sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);
    if (!isAlive()) return;
    postPass(brightMaterial, bloomA);
    blurMaterial.uniforms.uSource.value = bloomA.texture;
    blurMaterial.uniforms.uDirection.value.set(1 / bloomA.width, 0);
    postPass(blurMaterial, bloomB);
    blurMaterial.uniforms.uSource.value = bloomB.texture;
    blurMaterial.uniforms.uDirection.value.set(0, 1 / bloomA.height);
    postPass(blurMaterial, bloomA);
    postPass(compositeMaterial, null);
    if (!isAlive()) return;
    if (options.onTime && now - lastNotify >= 120) {
      lastNotify = now;
      options.onTime(progress);
    }
    const moving = Math.abs(azimuthVelocity) + Math.abs(elevationVelocity) > .000015
      || Math.abs(distance - cameraGoal.distance) > .002
      || Math.abs(cameraPan.x - cameraGoal.panX) > .0001
      || Math.abs(cameraPan.y - cameraGoal.panY) > .0001
      || pointer.distanceToSquared(pointerTarget) > .00001
      || Math.abs(uniforms.uFocus.value.z - focusStrength) > .002
      || Math.abs(uniforms.uActivity.value - activity) > .002;
    if (playing || moving) requestRender();
  }
  function render(now: number) {
    raf = 0;
    if (!isAlive() || !hasSize || !visible || document.hidden) return;
    if (now - lastRenderedAt < frameInterval - .5) {
      requestRender();
      return;
    }
    lastRenderedAt = now;
    try { renderFrame(now); } catch (error) { fail(error); }
  }
  function requestRender() {
    if (isAlive() && hasSize && visible && !document.hidden && !raf) raf = requestAnimationFrame(render);
  }
  function handleVisibility() {
    if (document.hidden) cancelFrame();
    else { lastNow = performance.now(); requestRender(); }
  }
  function handleContextLost(event: Event) {
    event.preventDefault();
    fail(new Error('The end-of-time background lost its WebGL context.'));
  }
  const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    if (!isAlive()) return;
    visible = entries[0]?.isIntersecting ?? false;
    if (visible) { lastNow = performance.now(); requestRender(); }
    else cancelFrame();
  }, { threshold: 0 }) : null;
  removeLifecycle = () => {
    disposed = true;
    cancelFrame();
    document.removeEventListener('visibilitychange', handleVisibility);
    canvas.removeEventListener('webglcontextlost', handleContextLost);
    intersection?.disconnect();
  };
  renderer.debug.onShaderError = () => fail(new Error('The end-of-time background could not compile its shaders.'));
  document.addEventListener('visibilitychange', handleVisibility);
  canvas.addEventListener('webglcontextlost', handleContextLost);
  intersection?.observe(canvas);
  resize(canvas.clientWidth, canvas.clientHeight);
  requestRender();
  return {
    resize,
    setMode(value) {
      if (!isAlive()) return;
      mode = value === 'observe' ? 'observe' : 'canvas';
      refreshCameraGoal();
      requestRender();
    },
    orbit(dx, dy) {
      if (!isAlive() || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      azimuth -= dx * .0039;
      elevation = Math.max(-1.18, Math.min(1.48, elevation + dy * .0039));
      azimuthVelocity = -dx * .00014;
      elevationVelocity = dy * .00014;
      lastOrbit = performance.now();
      requestRender();
    },
    dolly(delta) {
      if (!isAlive() || !Number.isFinite(delta)) return;
      manualDistance = Math.max(END_TIME_MIN_DISTANCE, Math.min(END_TIME_MAX_DISTANCE, manualDistance * Math.exp(delta * .0008)));
      refreshCameraGoal();
      requestRender();
    },
    setPointer(x, y) {
      if (!isAlive()) return;
      pointerTarget.set(Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0, Number.isFinite(y) ? Math.max(-1, Math.min(1, y)) : 0);
      requestRender();
    },
    setTime(value) {
      if (!isAlive() || !Number.isFinite(value)) return;
      progress = Math.max(0, Math.min(1, value));
      uniforms.uTime.value = progress * 140;
      requestRender();
    },
    setPlaying(value) {
      if (!isAlive()) return;
      playing = value;
      lastNow = performance.now();
      requestRender();
    },
    setViewport(value) {
      if (!isAlive()) return;
      viewportBinding = updateEndTimeViewportBinding(viewportBinding, value);
      refreshCameraGoal();
      requestRender();
    },
    setFocus(value) {
      if (!isAlive()) return;
      if (value && Number.isFinite(value.x) && Number.isFinite(value.y)) {
        uniforms.uFocus.value.x = Math.max(0, Math.min(1, value.x));
        uniforms.uFocus.value.y = 1 - Math.max(0, Math.min(1, value.y));
        focusStrength = 1;
      } else focusStrength = 0;
      requestRender();
    },
    setActivity(value) {
      if (!isAlive()) return;
      activity = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      requestRender();
    },
    resetCamera() {
      if (!isAlive()) return;
      azimuth = .28; elevation = initialElevation; manualDistance = END_TIME_DEFAULT_DISTANCE;
      refreshCameraGoal();
      azimuthVelocity = elevationVelocity = 0;
      pointerTarget.set(0, 0);
      requestRender();
    },
    setIntensity(value) {
      if (!isAlive() || !Number.isFinite(value)) return;
      intensity = Math.max(0, Math.min(2, value));
      requestRender();
    },
    dispose() {
      if (disposed) return;
      removeLifecycle?.();
      world.clear();
      scene.clear();
      postScene.clear();
      releaseResources();
    },
  };
  } catch (error) {
    removeLifecycle?.();
    releaseResources();
    throw error;
  }
}

