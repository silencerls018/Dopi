import * as T from 'three'

export const CYCLE_SECONDS = 120

// Each pass crosses a different part of the pane. The gaps leave long
// stretches of still glass. Times are in seconds within the same camera loop.
const passes = [
  { start: 0, duration: 11, x: 0.63, y: 0.54, strength: 1 },
  { start: 25, duration: 13, x: 0.32, y: 0.61, strength: 0.78 },
  { start: 55, duration: 11, x: 0.71, y: 0.39, strength: 0.9 },
  { start: 90, duration: 14, x: 0.44, y: 0.57, strength: 0.85 },
]

function positionReflection(beam: T.Vector4, seconds: number) {
  for (const pass of passes) {
    const t = (seconds - pass.start) / pass.duration
    if (t < 0 || t >= 1) continue
    const travel = t - 0.5
    const gain = Math.sin(Math.PI * t) ** 2 * pass.strength
    return beam.set(pass.x + travel * 0.66, pass.y - travel * 0.21, gain, 0.48 + 0.12 * travel)
  }
  return beam.set(0, 0, 0, 0)
}

// The glass is fixed to the screen, between the sculpture and the editable
// board. The grid uses CSS pixels and stays independent of the camera.
export function createGlass() {
  const image = new T.WebGLRenderTarget(1, 1)
  const uniforms = {
    source: { value: image.texture },
    beam: { value: new T.Vector4() },
    texel: { value: new T.Vector2() },
    pixelRatio: { value: 1 },
    seconds: { value: 0 },
  }
  const pane = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 1., 1.); }',
      fragmentShader: `
      uniform sampler2D source;
      uniform vec4 beam;
      uniform vec2 texel;
      uniform float pixelRatio, seconds;
      const float period = ${CYCLE_SECONDS.toFixed(1)};

      float hash(vec2 p) {
        vec3 v = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
        v += dot(v, v.yzx + 33.33);
        return fract((v.x + v.y) * v.z);
      }

      // A soft reflection in the ground glass, followed by a weaker ghost
      // from the second surface. The edges catch the light a little earlier.
      vec2 reflection(vec2 uv) {
        if (beam.z == 0.) return vec2(0.);
        vec2 p = uv - beam.xy;
        p.x *= clamp(texel.y / texel.x, .75, 2.5);
        float x = p.x - p.y * beam.w;
        float y = p.y + p.x * beam.w;
        float falloff = beam.z * exp(-3.9 * y*y);
        float edge = smoothstep(-.139, .025, x) * (1. - smoothstep(.012, .068, x));
        float diffusion = .38 * exp(-26. * x*x) + .55 * edge;
        float ghost = .27 * exp(-1500. * (x + .128) * (x + .128));
        float leading = exp(-82. * (x - .18) * (x - .18));
        return falloff * vec2(diffusion + ghost, leading);
      }

      // Each square owns one continuous path, measured in sides from 0 to 4.
      // The trailing end follows the leading end after a short closed hold.
      float trim(vec2 cell, float path, float perEdge, vec2 delay, float chance) {
        float seed = hash(cell + delay * 19.);
        float stagger = dot(cell, delay) + .13 * sin(dot(cell, vec2(.51, .66))) + seed * .105;
        float phase = fract(seconds / period - stagger + .3725);
        float distance = mod(path + floor(seed * 4.), 4.);
        float elapsed = phase * period;
        float age = elapsed / perEdge - distance;
        float stroke = smoothstep(.0, .26, age) * (1. - smoothstep(5.05, 5.95, age));
        float silver = .63 + .37 * seed;

        // A short reflection travels along a section already traced, carrying
        // through corners. Its soft shoulders fade with the stroke itself.
        float rank = hash(cell + 91.7 * delay);
        if (stroke > 0. && rank < chance) {
          float center = 1. + 2. * hash(cell - 42.3 * delay);
          float t = elapsed - (center + 1.85) * perEdge;
          float fade = 1. - smoothstep(.18, 1.94, abs(t));
          float offset = abs((distance - center) * perEdge - 2.5 * t);
          float glint = .55 * exp(-.36 * offset * offset) + .45 * (1. - smoothstep(.2, 5.8, offset));
          silver += 4.6 * fade * glint * (1. - smoothstep(.78 * chance, chance, rank));
        }
        return stroke * silver;
      }

      float squares(vec2 p, float side, float perEdge, vec2 delay) {
        // Scale the selection rate by visible area to keep the reflections
        // sparse on wide displays and still noticeable on smaller screens.
        float chance = min(.55, 16. * side * side * texel.x * texel.y);
        vec2 q = p / side;
        vec2 corner = floor(q + .5);
        vec2 dist = abs(q - corner) * side;
        float width = max(.78, .94 * pixelRatio);
        vec2 coverage = clamp(.5 + .5 * width - dist, 0., min(1.,width));
        float edge = 0.;
        // Adjacent squares share an edge. Take the stronger stroke once,
        // including when their paths cross the same corner in opposite directions.
        if (coverage.y > 0.) {
          vec2 id = vec2(floor(q.x), corner.y);
          float u = fract(q.x);
          float bottom = trim(id, u, perEdge, delay, chance);
          float top = trim(id - vec2(0.,1.), 3. - u, perEdge, delay, chance);
          edge = coverage.y * max(top, bottom);
        }
        if (coverage.x > 0.) {
          vec2 id = vec2(corner.x, floor(q.y));
          float v = fract(q.y);
          float left = trim(id, 4. - v, perEdge, delay, chance);
          float right = trim(id - vec2(1.,0.), 1. + v, perEdge, delay, chance);
          edge = max(edge, coverage.x * max(left, right));
        }
        return edge;
      }

      void main() {
        vec2 px = gl_FragCoord.xy;
        vec2 uv = px * texel;
        // The etched grain stays still while the light behind the glass moves.
        vec2 grain = vec2(hash(px), hash(px + 231.5)) - .5;
        vec2 stepUV = texel * pixelRatio;
        vec2 center = uv + grain * stepUV * 1.16;
        vec2 a = stepUV * vec2(.54, 1.29);
        vec2 b = stepUV * vec2(1.29, -.54);
        vec3 light = texture2D(source, center).rgb * .46;
        light += .135 * (texture2D(source, center + a).rgb + texture2D(source, center - a).rgb
                       + texture2D(source, center + b).rgb + texture2D(source, center - b).rgb);
        float sheen = max(0., 1. - abs(uv.x + uv.y * .29 - .67) * 2.25);
        vec3 tint = vec3(.80,.93,.97);
        vec3 color = light * .452 + tint * (.011 + .011 * sheen * sheen);
        vec2 reflected = reflection(uv);
        float frost = reflected.x;
        color += vec3(.87, .95, 1.) * frost * .085;
        color += (grain.x + grain.y) * (.012 + .038 * color.g + .044 * frost);

        float pitch = 24. * pixelRatio;
        vec2 p = px - (floor(.5 * pitch) + .5);
        vec2 node = floor(p / pitch + .5);
        float radius = max(.62, .8 * pixelRatio);
        float point = 1. - smoothstep(radius - .54, radius + .54, length(p - node * pitch));
        // Both pitches advance at the same 11.52 CSS pixels per second.
        const float perDot = 24. / 11.52;
        float large = squares(p, pitch * 3., 3. * perDot, vec2(.086,-.059));
        float small = squares(p - pitch, pitch * 2., 2. * perDot, vec2(-.063,-.093));
        // A single brightness budget for an edge, even if its own glint
        // meets the moving reflection. Yield to the glass at its brightest.
        float line = max(large, .80 * small);
        float leading = max(line, min(line, .9) * 2.8);
        float etched = mix(line, leading, reflected.y) * (1. - .66 * frost);
        float ink = max(point * (.048 + .024 * hash(node)), .053 * etched);
        color += tint * ink * (1. - .92 * smoothstep(.019,.22,color.g));
        gl_FragColor = vec4(color, 1.);
      }
    `,
    }),
  )
  pane.frustumCulled = false
  return {
    render(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera, seconds: number) {
      const { width, height } = renderer.domElement
      image.setSize(width, height)
      uniforms.texel.value.set(1 / width, 1 / height)
      uniforms.pixelRatio.value = renderer.getPixelRatio()
      uniforms.seconds.value = seconds
      positionReflection(uniforms.beam.value, seconds)
      const target = renderer.getRenderTarget()
      renderer.setRenderTarget(image)
      try {
        renderer.render(scene, camera)
      } finally {
        renderer.setRenderTarget(target)
      }
      renderer.render(pane, camera)
    },
    dispose() {
      image.dispose()
      pane.geometry.dispose()
      pane.material.dispose()
    },
  }
}
