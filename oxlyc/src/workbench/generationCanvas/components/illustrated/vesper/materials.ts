import * as T from 'three'

// These shaders work in display space. The silver print has a small, cool
// lift in the shadows, while the highlights on the stone tend towards ivory.
const film = `
  uniform float clock;
  uniform float reveal;
  uniform vec2 resolution;
  uniform vec2 focus;

  float hash(vec2 p) {
    vec3 v = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
    v += dot(v, v.yzx + 33.33);
    return fract((v.x + v.y) * v.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
               mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
  }
  vec3 printFilm(vec3 c) {
    vec2 uv = gl_FragCoord.xy / resolution;
    float gate = smoothstep(.004, .21, uv.y);
    c *= mix(.025, 1., gate);
    return c;
  }
`

export function makeUniforms() {
  return {
    clock: { value: 0 },
    reveal: { value: 0 },
    resolution: { value: new T.Vector2() },
    focus: { value: new T.Vector2() },
  }
}

type Uniforms = ReturnType<typeof makeUniforms>

export function darkness(uniforms: Uniforms) {
  const material = new T.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 1., 1.); }',
    fragmentShader: `
      ${film}
      void main() {
        vec2 p = (gl_FragCoord.xy - focus * resolution) / resolution.y;
        vec2 uv = gl_FragCoord.xy / resolution;
        vec2 w = p * vec2(1., .81) - vec2(.13, .15);
        vec2 q = mat2(.85, .52, -.52, .85) * w + vec2(24., 19.);
        float haze = noise(q * vec2(2.4, 5.8) + clock * .009);
        haze += .46 * noise(q * vec2(4., 13.) - clock * .014);
        haze += .24 * noise(q * 29. + clock * .026);
        float plume = exp(-6.5 * dot(w,w)) * (.58 + .40 * haze);
        float beam = exp(-8. * abs(p.x + p.y * .72 - .18)) * smoothstep(.2, 1., uv.y);
        float v = .003 + .008 * exp(-dot(w,w)) + .078 * plume + .009 * beam;
        gl_FragColor = vec4(printFilm(v * vec3(.76, 1., .99)), 1.);
      }
    `,
  })
  const plane = new T.Mesh(new T.PlaneGeometry(2, 2), material)
  plane.frustumCulled = false
  plane.renderOrder = -10
  return plane
}

export function marble(uniforms: Uniforms, source: T.Texture) {
  source.colorSpace = T.NoColorSpace
  return new T.ShaderMaterial({
    uniforms: { ...uniforms, engraving: { value: source } },
    vertexColors: true,
    vertexShader: `
      varying vec3 local, n;
      varying vec2 baked;
      void main() {
        local = position;
        n = normalMatrix * normal;
        baked = color.rg;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      ${film}
      varying vec3 local, n;
      varying vec2 baked;
      uniform sampler2D engraving;

      void main() {
        vec3 N = normalize(n);
        vec2 uv = vec2(local.x + .5, (.5 - local.y) * (1122./1402.));
        vec4 plate = texture2D(engraving, uv);
        float value = dot(plate.rgb, vec3(.30,.59,.11));
        float key = max(dot(N, normalize(vec3(-.61 + .18 * sin(clock * .37), .67, .43))), 0.);
        float rim = pow(max(dot(N, normalize(vec3(.83,.42,-.35))), 0.), 2.4);
        float fresnel = pow(1. - abs(N.z), 3.);
        float veins = noise(local.xy * 130. + local.z * 65.) - .5;
        float grain = noise(local.xy * 640. + local.z * 170.) - .5;
        float ao = baked.x;
        float surface = (.054 + .78 * key + .48 * rim + .14 * fresnel) * (.1 + .90 * ao);
        float ink = smoothstep(.19,.98,value);
        float soft = texture2D(engraving, uv, 2.8).g;
        float printLight = .025 + ink * (.65 + .18 * key) + rim * .078 + .175 * soft;
        // G contains the visibility from the projection camera. Keep the
        // carving on the far side of a fold free of the front fabric print.
        float amount = smoothstep(.52,.995,reveal) * smoothstep(.04,.68,plate.a)
          * mix(smoothstep(.1,.9,baked.y), 1., smoothstep(.94,1.,reveal));
        float l = mix(surface, printLight, amount);
        l *= (1. + .053 * veins + .11 * grain);
        float v = mix(.40, .885, reveal) * l;
        v *= .96 + .055 * sin(local.x * 5. - clock * .53 + 2.);
        v *= smoothstep(-.744, -.529, local.y);
        vec3 silver = mix(vec3(.77,.84,.84), vec3(1.,.985,.928), smoothstep(.13,.86,v));
        vec3 c = vec3(.012,.019,.022) + silver * v;
        gl_FragColor = vec4(printFilm(c), 1.);
      }
    `,
  })
}

export function silver(uniforms: Uniforms) {
  return new T.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec3 n, local;
      void main(){
        n = normalMatrix * normal;
        local = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      ${film}
      varying vec3 n, local;
      void main() {
        vec3 N = normalize(n);
        float h = max(dot(N, normalize(vec3(-.7,.47,.52))), 0.);
        float streak = .5 + .5 * cos(9. * local.x + 6. * local.y - clock * .48);
        float l = .11 + .38 * h + .43 * pow(h, 8.) + .22 * streak;
        vec3 c = vec3(.97,.98,.94) * l * (.38 + .59 * reveal);
        gl_FragColor = vec4(printFilm(c),1.);
      }
    `,
  })
}
