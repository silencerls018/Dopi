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
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, alpha: false, powerPreference: 'high-performance' });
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
  const camera = new THREE.PerspectiveCamera(42, 1, .1, 100);
  const world = new THREE.Group(); scene.add(world);
  world.rotation.z = -.075;

  const uniforms = {
    uTime: { value: 21 }, uProgress: { value: .15 }, uIntensity: { value: 1 },
    uHot: { value: new THREE.Color('#fff3dc') }, uWarm: { value: new THREE.Color('#e5a276') },
    uCool: { value: new THREE.Color('#8e789d') }, uActivity: { value: 0 },
    uAspect: { value: 1 }, uComposition: { value: .63 }, uPixelRatio: { value: renderer.getPixelRatio() },
    uPointer: { value: new THREE.Vector2() }, uFocus: { value: new THREE.Vector3(.63, .5, 0) }
  };
  const palettes = [
    ['#fff3dc', '#e5a276', '#8e789d'],
    ['#edffff', '#b0d8d7', '#557e9d'],
    ['#f9edff', '#c9a1d9', '#746b9c']
  ].map(p => p.map(c => new THREE.Color(c)));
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
  let azimuth = .28, elevation = .38, distance = END_TIME_DEFAULT_DISTANCE, manualDistance = END_TIME_DEFAULT_DISTANCE;
  let cameraGoal = { distance: END_TIME_DEFAULT_DISTANCE, panX: 0, panY: 0 };
  let azimuthVelocity = 0, elevationVelocity = 0, lastOrbit = 0;
  let composition = .59, lastNow = performance.now(), lastNotify = -1000;
  let focusStrength = 0;
  const noise = `
    float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
    float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(hash21(i),hash21(i+vec2(1.,0.)),f.x),mix(hash21(i+vec2(0.,1.)),hash21(i+vec2(1.)),f.x),f.y);}
    float fbm(vec2 p){float n=.5*noise2(p);p=mat2(1.6,-1.2,1.2,1.6)*p;
      n+=.25*noise2(p);p=mat2(1.6,-1.2,1.2,1.6)*p;n+=.125*noise2(p);return n;}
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
    varying vec2 vUv;uniform float uAspect,uTime,uComposition,uIntensity;uniform vec3 uWarm,uCool;
    ${noise}
    void main(){vec2 p=vUv-vec2(uComposition,.51);p.x*=uAspect;
      vec2 q=p*2.7+vec2(uTime*.0008,0.);
      float n=fbm(q+vec2(fbm(q+2.7),fbm(q-6.3)));
      float belt=exp(-pow((p.y+p.x*.12)*3.9,2.))*exp(-length(p)*.65);
      vec3 c=vec3(.0006,.0009,.0017);
      c+=uCool*pow(n,3.)*belt*.030*uIntensity;
      c+=uWarm*pow(fbm(q*1.7-4.),4.)*belt*.033*uIntensity;
      c+=uCool*exp(-length(p-vec2(.2,-.1))*3.5)*.0025;
      gl_FragColor=vec4(c,1.);
    }`, {}, { depthWrite: false, depthTest: false });
  const backdrop = addMesh(new THREE.PlaneGeometry(2, 2), backdropMaterial, scene);
  backdrop.frustumCulled = false; backdrop.renderOrder = -100;

  // A real depth-writing sphere: the entire orbital system remains coherent from either side.
  const coreMaterial = material(`
    varying vec3 vNormal,vWorld;void main(){vec4 w=modelMatrix*vec4(position,1.);
      vNormal=normalize(mat3(modelMatrix)*normal);vWorld=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}
  `, `
    varying vec3 vNormal,vWorld;uniform vec3 uWarm,uCool;uniform float uIntensity;
    void main(){vec3 v=normalize(cameraPosition-vWorld);float facing=max(0.,dot(normalize(vNormal),v));
      float rim=pow(1.-facing,15.);
      vec3 c=vec3(.00012,.00015,.00022)+uCool*.0003;
      c+=uWarm*rim*.028*uIntensity;gl_FragColor=vec4(c,1.);
    }
  `);
  addMesh(new THREE.SphereGeometry(1.74, mobile ? 48 : 80, mobile ? 32 : 56), coreMaterial);
  const atmosphereMaterial = material(`
    varying vec3 vNormal,vWorld;void main(){vec4 w=modelMatrix*vec4(position,1.);
      vNormal=normalize(mat3(modelMatrix)*normal);vWorld=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}
  `, `
    varying vec3 vNormal,vWorld;uniform vec3 uHot,uWarm,uCool;uniform float uIntensity;
    void main(){float f=1.-max(0.,dot(normalize(vNormal),normalize(cameraPosition-vWorld)));
      float rim=pow(f,7.)*.11+pow(f,24.)*.32;
      vec3 c=mix(uCool,uHot,.67);gl_FragColor=vec4(c,rim*uIntensity);}
  `, {}, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const atmosphere = addMesh(new THREE.SphereGeometry(1.79, 64, 40), atmosphereMaterial);
  atmosphere.renderOrder = 3;

  let seed = 6187;
  function random(){seed=seed*16807%2147483647;return(seed-1)/2147483646;}
  function annulus(inner: number, outer: number, radial: number, angular: number){
    const p: number[] = [], uv: number[] = [], ix: number[] = [];
    for(let j=0;j<=radial;j++){
      const t=j/radial,r=inner+(outer-inner)*t;
      for(let k=0;k<=angular;k++){
        const a=k/angular*Math.PI*2;
        p.push(Math.cos(a)*r,0,Math.sin(a)*r);uv.push(t,k/angular);
        if(j<radial&&k<angular){const n=j*(angular+1)+k;ix.push(n,n+angular+1,n+1,n+1,n+angular+1,n+angular+2);}
      }
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(ix);return g;
  }
  const diskGeometry = annulus(1.87, 6.85, mobile ? 22 : 36, mobile ? 192 : 320);
  const diskVertex = `
    varying vec3 vLocal;uniform float uTime,uLayer;
    void main(){vec3 p=position;float r=length(p.xz),a=atan(p.z,p.x);
      p.y+=sin(a*3.+r*2.5+uTime*.025)*.019+sin(a*7.-r*2.)*.009;
      p.y+=uLayer*(.035+.014*r);
      vLocal=p;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}
  `;
  const diskFragment = `
    varying vec3 vLocal;uniform vec3 uHot,uWarm,uCool;uniform float uTime,uLayer,uIntensity;
    ${noise}
    void main(){float r=length(vLocal.xz),a=atan(vLocal.z,vLocal.x);
      float q=(r-1.87)/4.98;
      vec2 orbit=vec2(cos(a-uTime*.018),sin(a-uTime*.018));
      float warp=noise2(orbit*3.2+vec2(r*.7,r*.3));
      float phase=r*143.+sin(a*5.+r*1.6-uTime*.06)*1.8+warp*7.;
      float filaments=pow(.5+.5*sin(phase),24.);
      float secondary=pow(.5+.5*sin(r*267.+sin(a*9.+r)*2.4+warp*10.),40.);
      float texture=fbm(orbit*vec2(7.,5.)+vec2(r*3.2,-r*1.7));
      float swirls=pow(max(0.,sin(a*3.+r*2.0-uTime*.045)*.5+.5),4.);
      float inner=smoothstep(1.87,2.08,r), outer=1.-smoothstep(4.1,6.85,r);
      float radial=exp(-(r-2.)*.43);
      float mass=(.024+filaments*.26+secondary*.12+texture*texture*.12);
      mass*=mix(.36,1.3,texture)*(.65+swirls*.5)*inner*outer*radial;
      if(abs(uLayer)>.1)mass*=.30;
      vec3 c=mix(uHot,uWarm,smoothstep(1.93,3.5,r));
      c=mix(c,uCool,smoothstep(3.4,6.8,r)*.70);
      float flare=pow(max(0.,cos(a-r*.85+uTime*.012)),22.)*.28;
      c*=1.+flare;
      gl_FragColor=vec4(c,mass*uIntensity);}
  `;
  for(let layer=-1;layer<=1;layer++){
    const mat=material(diskVertex,diskFragment,{uLayer:{value:layer}},{transparent:true,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,depthWrite:false});
    const disk=addMesh(diskGeometry,mat);disk.renderOrder=1;
  }

  // Narrow spatial ribbons float above and below the luminous sheet. Each has its own broken arc.
  const ribbonCount = mobile ? 150 : 260, ribbonSegments = mobile ? 180 : 300;
  const ribbonPositions: number[] = [], ribbonData: number[] = [], ribbonIndices: number[] = [];
  for(let ring=0;ring<ribbonCount;ring++){
    const t=(ring+random()*.8)/ribbonCount;
    const radius=1.94+Math.pow(t,1.23)*4.88;
    const start=random()*Math.PI*2, length=(.31+random()*.69)*Math.PI*2;
    const baseHeight=(random()-.5)*(.055+radius*.043);
    const id=random(), brightness=.28+Math.pow(random(),2)*1.15;
    const base=ribbonPositions.length/3;
    for(let j=0;j<=ribbonSegments;j++){
      const along=j/ribbonSegments, angle=start+along*length;
      for(let side=-1;side<=1;side+=2){
        ribbonPositions.push(angle,radius,baseHeight);
        ribbonData.push(id,side,along,brightness);
      }
      if(j<ribbonSegments){const n=base+j*2;ribbonIndices.push(n,n+1,n+2,n+1,n+3,n+2);}
    }
  }
  const ribbonGeometry=new THREE.BufferGeometry();
  ribbonGeometry.setAttribute('position',new THREE.Float32BufferAttribute(ribbonPositions,3));
  ribbonGeometry.setAttribute('aData',new THREE.Float32BufferAttribute(ribbonData,4));ribbonGeometry.setIndex(ribbonIndices);resources.add(ribbonGeometry);
  const ribbonMaterial=material(`
    attribute vec4 aData;varying vec4 vData;varying float vRadius;uniform float uTime;
    void main(){float r=position.y,seed=aData.x;
      float a=position.x+uTime*(.014+.045/pow(r,1.25));
      float warp=sin(a*3.+seed*41.+r)*.025+sin(a*7.-seed*29.)*.012+sin(a*13.+seed*13.)*.004;
      r+=warp*(.5+r*.23)+aData.y*(.0015+seed*.0030);
      vec3 p=vec3(cos(a)*r,position.z,sin(a)*r);
      p.y+=sin(a*2.+seed*60.+uTime*.015)*(.012+r*.007);
      p.x+=sin(seed*27.)*.018*r;p.z+=cos(seed*19.)*.012*r;
      vData=aData;vRadius=r;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}
  `,`
    varying vec4 vData;varying float vRadius;uniform vec3 uHot,uWarm,uCool;uniform float uIntensity,uTime;
    void main(){float ends=smoothstep(0.,.055,vData.z)*(1.-smoothstep(.92,1.,vData.z));
      float strands=.50+.50*pow(.5+.5*sin(vData.z*43.+vData.x*71.-uTime*.025),2.);
      float radial=exp(-(vRadius-2.)*.31)*(1.-smoothstep(5.1,6.85,vRadius));
      vec3 c=mix(uHot,uWarm,smoothstep(2.,3.5,vRadius));
      c=mix(c,uCool,smoothstep(3.5,6.6,vRadius)*.74);
      gl_FragColor=vec4(c,ends*strands*radial*vData.w*.57*uIntensity);}
  `,{}, {transparent:true,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,depthWrite:false});
  const ribbons=new THREE.Mesh(ribbonGeometry,ribbonMaterial);ribbons.frustumCulled=false;ribbons.renderOrder=2;world.add(ribbons);

  const particleCount = mobile ? 6500 : 14500;
  const dustPositions=new Float32Array(particleCount*3), dustData=new Float32Array(particleCount*3);
  for(let i=0;i<particleCount;i++){
    const r=1.95+Math.pow(random(),.72)*5.45, angle=random()*Math.PI*2;
    const h=(random()+random()+random()-1.5)*(.055+r*.045);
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
      gl_PointSize=clamp(aData.y*18./(-mv.z),.45,3.2)*uPixelRatio;
      if(aData.z>.5)gl_PointSize*=1.6;
      vRadius=r;vSpark=aData.z;vAlpha=.30+.70*pow(sin(aData.x*123.+uTime*.13),2.);
      vScreen=gl_Position.xy/gl_Position.w*.5+.5;}
  `,`
    varying float vRadius,vAlpha,vSpark;varying vec2 vScreen;
    uniform vec3 uHot,uWarm,uCool,uFocus;uniform float uIntensity,uActivity;
    void main(){float r=length(gl_PointCoord-.5);if(r>.5)discard;
      float soft=exp(-r*r*30.);
      vec3 c=mix(uHot,uWarm,smoothstep(2.,3.8,vRadius));c=mix(c,uCool,smoothstep(3.7,7.,vRadius)*.78);
      c=mix(c,uHot,vSpark*.75);
      float focus=exp(-length(vScreen-uFocus.xy)*9.)*uFocus.z;
      gl_FragColor=vec4(c,soft*vAlpha*(.30+vSpark*.30)*(1.+focus*.7+uActivity*.18)*uIntensity);}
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
  const fragmentCount=mobile?20:34;
  const fragments=new THREE.InstancedMesh(fragmentGeometry,fragmentMaterial,fragmentCount);
  const dummy=new THREE.Object3D();
  for(let i=0;i<fragmentCount;i++){
    const a=random()*Math.PI*2,r=3.3+random()*4.2;
    dummy.position.set(Math.cos(a)*r,(random()-.5)*(i%6===0?3.1:1.05),Math.sin(a)*r);
    let size=.045+Math.pow(random(),2)*.22;if(i%9===0)size=.28+random()*.10;
    dummy.scale.set(size*(.7+random()*.7),size*(.65+random()*1.2),size*(.75+random()*.8));
    dummy.rotation.set(random()*6,random()*6,random()*6);dummy.updateMatrix();fragments.setMatrixAt(i,dummy.matrix);
  }
  fragments.instanceMatrix.needsUpdate=true;world.add(fragments);

  const starCount=mobile?550:1100, starPositions=new Float32Array(starCount*3),starData=new Float32Array(starCount*2);
  for(let i=0;i<starCount;i++){
    const a=random()*Math.PI*2,z=random()*2-1,r=18+random()*25,s=Math.sqrt(1-z*z);
    starPositions.set([Math.cos(a)*s*r,z*r,Math.sin(a)*s*r],i*3);
    starData.set([random(),random()<.035?2.1:.35+random()*.9],i*2);
  }
  const starGeometry=new THREE.BufferGeometry();starGeometry.setAttribute('position',new THREE.BufferAttribute(starPositions,3));
  starGeometry.setAttribute('aData',new THREE.BufferAttribute(starData,2));resources.add(starGeometry);
  const starMaterial=material(`
    attribute vec2 aData;varying float vAlpha;uniform float uTime,uPixelRatio;
    void main(){vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;
      gl_PointSize=aData.y*uPixelRatio;vAlpha=(.3+.7*aData.x)*(.7+.3*sin(uTime*.08+aData.x*32.));}
  `,`
    varying float vAlpha;uniform vec3 uHot,uCool;uniform float uIntensity;
    void main(){float r=length(gl_PointCoord-.5);if(r>.5)discard;
      gl_FragColor=vec4(mix(uCool,uHot,.4),exp(-r*r*24.)*vAlpha*.25*uIntensity);}
  `,{}, {transparent:true,blending:THREE.AdditiveBlending,depthWrite:false});
  const stars=new THREE.Points(starGeometry,starMaterial);scene.add(stars);

  // A small four-pass compositor preserves thin strands while giving only hot light a broad halo.
  const targetType=renderer.extensions.has('EXT_color_buffer_float')?THREE.HalfFloatType:THREE.UnsignedByteType;
  const sceneTarget=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:true,stencilBuffer:false});
  const bloomA=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
  const bloomB=new THREE.WebGLRenderTarget(1,1,{type:targetType,depthBuffer:false});
  resources.add(sceneTarget);resources.add(bloomA);resources.add(bloomB);
  const postScene=new THREE.Scene(),postCamera=new THREE.Camera();
  const postGeometry=new THREE.PlaneGeometry(2,2);resources.add(postGeometry);
  const brightMaterial=material(fullscreenVertex,`
    varying vec2 vUv;uniform sampler2D uSource;
    void main(){vec3 c=texture2D(uSource,vUv).rgb;float peak=max(c.r,max(c.g,c.b));
      gl_FragColor=vec4(c*smoothstep(.13,.65,peak),1.);}
  `,{uSource:{value:sceneTarget.texture}},{depthWrite:false,depthTest:false});
  const blurMaterial=material(fullscreenVertex,`
    varying vec2 vUv;uniform sampler2D uSource;uniform vec2 uDirection;
    void main(){vec3 c=texture2D(uSource,vUv).rgb*.227027;
      c+=(texture2D(uSource,vUv+uDirection*1.384615).rgb+texture2D(uSource,vUv-uDirection*1.384615).rgb)*.316216;
      c+=(texture2D(uSource,vUv+uDirection*3.230769).rgb+texture2D(uSource,vUv-uDirection*3.230769).rgb)*.070270;
      gl_FragColor=vec4(c,1.);}
  `,{uSource:{value:bloomA.texture},uDirection:{value:new THREE.Vector2()}},{depthWrite:false,depthTest:false});
  const compositeMaterial=material(fullscreenVertex,`
    varying vec2 vUv;uniform sampler2D uSource,uBloom;uniform float uTime,uAspect;
    float grain(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
    void main(){vec3 c=texture2D(uSource,vUv).rgb+texture2D(uBloom,vUv).rgb*.64;
      c*=1.45;c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
      c=pow(max(c,0.),vec3(1./2.2));
      float vignette=1.-smoothstep(.42,.85,length((vUv-.5)*vec2(.86,1.)));
      c*=.80+.20*vignette;c+=(grain(gl_FragCoord.xy+floor(uTime*7.))-.5)*.0022;
      gl_FragColor=vec4(c,1.);}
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
    const desiredComposition=width<=720?.53:(mode==='canvas'?.59:.63);
    composition+=(desiredComposition-composition)*(1-Math.exp(-dt*8));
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
    camera.setViewOffset(width,height,-width*(composition-.5),height*(width<=720?-.045:.008),width,height);
    uniforms.uComposition.value=composition;
  }
  function renderFrame(now: number) {
    const elapsed = Math.max(0, (now - lastNow) / 1000);
    const dt = Math.min(.1, Math.max(.001, elapsed));
    lastNow = now;
    if (playing) progress = (progress + Math.min(1, elapsed) / 140) % 1;
    uniforms.uTime.value = progress * 140;
    uniforms.uProgress.value = progress;
    uniforms.uIntensity.value = intensity * (mode === 'canvas' ? .90 : 1);
    uniforms.uActivity.value += (activity - uniforms.uActivity.value) * (1 - Math.exp(-dt * 6));
    uniforms.uFocus.value.z += (focusStrength - uniforms.uFocus.value.z) * (1 - Math.exp(-dt * 8));
    applyPalette();
    updateCamera(dt, now);
    fragments.rotation.y = progress * .24;
    stars.rotation.y = progress * .008;
    renderer.setRenderTarget(sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);
    if (!isAlive()) return;
    postPass(brightMaterial, bloomA);
    blurMaterial.uniforms.uSource.value = bloomA.texture;
    blurMaterial.uniforms.uDirection.value.set(1.7 / bloomA.width, 0);
    postPass(blurMaterial, bloomB);
    blurMaterial.uniforms.uSource.value = bloomB.texture;
    blurMaterial.uniforms.uDirection.value.set(0, 1.7 / bloomA.height);
    postPass(blurMaterial, bloomA);
    postPass(compositeMaterial, null);
    if (!isAlive()) return;
    if (options.onTime && now - lastNotify >= 120) {
      lastNotify = now;
      options.onTime(progress);
    }
    const desiredComposition = width <= 720 ? .53 : mode === 'canvas' ? .59 : .63;
    const moving = Math.abs(azimuthVelocity) + Math.abs(elevationVelocity) > .000015
      || Math.abs(distance - cameraGoal.distance) > .002
      || Math.abs(cameraPan.x - cameraGoal.panX) > .0001
      || Math.abs(cameraPan.y - cameraGoal.panY) > .0001
      || pointer.distanceToSquared(pointerTarget) > .00001
      || Math.abs(uniforms.uFocus.value.z - focusStrength) > .002
      || Math.abs(uniforms.uActivity.value - activity) > .002
      || Math.abs(composition - desiredComposition) > .0005;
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
      azimuth = .28; elevation = .38; manualDistance = END_TIME_DEFAULT_DISTANCE;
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

