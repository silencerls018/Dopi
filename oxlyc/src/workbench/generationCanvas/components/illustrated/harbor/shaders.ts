const common = `
  uniform sampler2D uScene, uNoise;
  uniform float uTime;
  float noiseAt(vec2 p) { return texture2D(uNoise, (p + .5)/256.).r; }
  float glow(vec2 p, vec2 radius) {
    vec2 t = p / radius;
    return exp(-dot(t,t));
  }
  vec3 grade(vec3 c, vec2 uv) {
    float edge = smoothstep(.36,.72,length(uv-.5));
    return c * (1. - edge * .29);
  }`

export const cityVertex = `
    // Interpolate screen UVs linearly across the changing depth of the skyline.
    varying vec3 vProjected;
    void main() {
      vProjected = vec3(uv, 1.) * -position.z;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
    }
`

export const cityFragment =
  common +
  `
    varying vec3 vProjected;
    void main() {
      vec2 uv = vProjected.xy/vProjected.z;
      vec2 p = vec2(uv.x, 1.-uv.y);
      vec3 col = texture2D(uScene,uv).rgb;
      float time = uTime;
      float rose = smoothstep(.12,.36, col.r - col.g) * smoothstep(.54,.94,col.r);
      float teal = smoothstep(.18,.44, col.g - col.r) * smoothstep(.54,.95,col.b);
      vec2 ring = (p-vec2(.720,.268))*vec2(1.7768,1.);
      float phase = atan(ring.y, ring.x);
      float pulse = pow(max(0.,.5+.5*cos(3.*phase-time*.80)),8.);
      float ringArea = 1.-smoothstep(.152,.186,length(ring));
      float warm = smoothstep(.24,.50,col.r-col.b) * smoothstep(.62,.85,col.r);
      float windowId = noiseAt(floor(p*vec2(230.,146.)));
      float voltage = .93+.07*cos(time*.63)+.18*pulse*ringArea;
      col *= 1.+rose*(voltage-1.) + teal*(.02+.065*sin(time*.8+p.x*12.));
      col *= 1.+warm*.16*sin(windowId*160.+time*(.7+windowId));
      col += vec3(1.,.16,.3)*rose*ringArea*(.05+.16*pulse);
      col += vec3(.08,.013,.034) * ringArea * (.52+.48*sin(time*.78));

      // A cool moving light follows the elevated rail around its bend.
      float t = fract(time*.119+.76);
      float s=1.-t;
      vec2 track = s*s*s*vec2(.246,.502) + 3.*t*s*s*vec2(.226,.441)
                 + 3.*t*t*s*vec2(.098,.36) + t*t*t*vec2(-.02,.285);
      float wash = glow(p-track,vec2(.024,.031));
      col += vec3(.58,.90,1.) * wash * (.065+teal*.38) * smoothstep(.0,.14,t);

      // Two differently moving bands of harbour mist just above the water.
      float height = .691-p.y;
      float cloud = noiseAt(p*vec2(19.,60.)+vec2(time*.21,3.));
      float mist = noiseAt(p*vec2(35.,87.)+vec2(time*.36,cloud));
      vec3 haze = mix(vec3(.13,.61,.81),vec3(.86,.30,.58),smoothstep(.27,.85,p.x));
      col += haze * exp(-abs(height-.014)*33.)*(.02+.13*mist*cloud);
      gl_FragColor=vec4(grade(col,uv),1.);
    }
`

export const bayVertex = `
    varying vec3 vWorld;
    void main() {
      vWorld = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }
`

export const bayFragment =
  common +
  `
    varying vec3 vWorld;
    // One expanding, fading splash per randomly phased cell on the water.
    vec2 ripples(vec2 p, float t) {
      vec2 id = floor(p);
      float seed = noiseAt(id);
      vec2 q = fract(p) - vec2(.25+.5*seed,.25+.5*noiseAt(id+13.6));
      float age = fract(t*.92+seed*19.);
      float r = length(q);
      float d = r - .28*sqrt(age);
      float envelope = (1.-age)*(1.-smoothstep(.195,.25,r));
      return vec2(sin(d*120.) * exp(-abs(d)*27.) * envelope, exp(-abs(d)*62.)*envelope);
    }
    void main() {
      float depth = -vWorld.z;
      vec2 uv=vec2(.5+vWorld.x/(depth*1.776833),.33-6./depth);
      // Continue the reflection beyond the image edges as the camera drifts.
      uv.x = 1. - abs(1. - abs(uv.x));
      float front = smoothstep(0.,.31,.307-uv.y);
      vec2 p=vWorld.xz;
      float t = uTime;
      vec2 q=p*vec2(.75,2.4);
      float swell=noiseAt(q*.74+vec2(-t*.27,t*.64));
      float chop=noiseAt(q*2.24+vec2(t*.6,t*1.31)+swell);
      float wave=noiseAt(q*vec2(4.3,6.3)+vec2(t*.93,t*1.72)+chop);
      float height = swell*.48+chop*.33+wave*.19-.5;
      vec2 rain = ripples(p*.71, t) + ripples(p*1.23+31.5, t*1.31)*.66;
      vec2 shift=vec2(height*.011, height*.034 + (wave-.5)*.012 + rain.x*.042);
      shift *= (.17+.83*front)*smoothstep(.0,.025,.307-uv.y);
      vec3 c = texture2D(uScene,uv+shift).rgb;
      vec3 scatter = texture2D(uScene,uv+shift*1.7+vec2(.0,.006*front)).rgb;
      c=mix(c,scatter,.24);
      vec3 light = mix(vec3(.16,.78,1.),vec3(1.,.30,.57),smoothstep(.34,.80,uv.x));
      float edge = max(c.r,max(c.g,c.b));
      c += light * (.22+edge) * (front*rain.y*.44 + smoothstep(.77,.99,wave)*front*.065);
      c *= .98+height*.21+.048*cos(t*.67+uv.x*7.);
      gl_FragColor=vec4(grade(c,uv),1.);
    }
`

export const rainVertex = `
    attribute vec4 aSeed;
    uniform float uTime;
    varying vec2 vUV;
    varying vec4 vLight;
    void main() {
      float depth=4.+aSeed.z*73.;
      float speed=13.+6.*aSeed.w;
      float age=fract(aSeed.y + uTime*speed/(depth*1.44));
      float x=(aSeed.x-.5)*2.35;
      float fall=age*1.44;
      float drift=.096+.042*sin(.44*uTime+depth*.032);
      float length=.185+.25*aSeed.w;
      float thickness=.018+depth*.00098;
      vec3 p=vec3((x-drift*fall)*depth,6.+(.93-fall)*depth,-depth);
      p.xy+=vec2(position.x*thickness+position.y*length*drift, position.y*length);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      vUV=position.xy*2.;
      float near=1.-smoothstep(3.,29.,depth);
      float glint=.57+.43*sin(aSeed.x*123.+age*5.);
      float alpha=(.074+.088*near)*(.56+.64*aSeed.w)*glint;
      vec3 color=mix(vec3(.38,.77,1.),vec3(.99,.60,.81),smoothstep(-.2,.5,x));
      vLight=vec4(color,alpha);
    }
`

export const rainFragment = `
    varying vec2 vUV;
    varying vec4 vLight;
    void main(){
      float core=exp(-vUV.x*vUV.x*4.3);
      float tail=(1.-abs(vUV.y))*(.77-.36*vUV.y);
      gl_FragColor=vec4(vLight.rgb,core*tail*vLight.a);
    }
`
