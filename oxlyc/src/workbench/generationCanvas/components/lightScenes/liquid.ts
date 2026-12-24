import type { LightPointer, LightRenderer } from './types'
import { createLightResources, easeInteraction } from './webgl'

/** A small double-buffered displacement field carries pointer motion into the nebula. */
export function createLiquid(gl: WebGL2RenderingContext): LightRenderer {
  const { own, program, destroy } = createLightResources(gl)
  function texture(w: number, h: number, pixels: Uint8Array | null, type: number, repeat: boolean) {
    const tex = own(gl.createTexture(), gl.deleteTexture)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, type === gl.HALF_FLOAT ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, type, pixels)
    return tex
  }
  try {
    const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
    const header = `#version 300 es
      precision highp float;
      in vec2 uv;
      uniform highp sampler2D flow;
      uniform float aspect;
      uniform float strength;
      out vec4 frag;
      const float zero = ${half ? '0.0' : '128.0 / 255.0'};
      vec4 readField(vec2 p) {
        return (texture(flow, p) - zero) * strength;
      }
    `
    const update = program(
      header +
        `
      uniform float dt;
      uniform vec2 at, movement;
      uniform float pressure;
      void main() {
        vec2 metric = vec2(aspect, 1.);
        vec2 trace = uv - readField(uv).xy * dt / metric;
        vec4 field = readField(trace);
        vec2 v = field.xy * exp(-2.35 * dt);
        vec2 bend = (field.zw - dt * field.xy) * exp(-1.05 * dt);
        // A compact dipole puts a reverse wake on both sides of the stroke.
        vec2 d = (uv - at) * metric;
        float rad = 0.115 + 0.055 * pressure;
        vec2 q = d / rad;
        float d2 = dot(q, q);
        vec2 force = (movement * (1. - 2. * d2) + 2. * q * dot(q, movement)) * exp(-d2);
        v += force * (5.5 + 2. * pressure);
        bend -= force * 0.32;
        frag = vec4(clamp(v, -0.47, 0.47), clamp(bend, -0.25, 0.25)) + zero;
      }`,
    )
    const render = program(
      header +
        `
      uniform highp sampler2D grain;
      uniform float time, follow;
      uniform vec2 pointer;
      const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
      vec2 noise(vec2 p) {
        vec2 f = fract(p);
        return texture(grain, (floor(p) + f*f*(3.-2.*f) + 0.5) / 128.).xy - 0.5;
      }
      vec2 twist(vec2 p, vec2 axis, float falloff, float angle) {
        vec2 r = p - axis;
        float a = angle * exp(-falloff * dot(r,r));
        float s = sin(a), c = cos(a);
        return axis + mat2(c,s,-s,c) * r;
      }
      vec3 ribbon(float x, vec3 tint, vec3 rim) {
        float d = abs(x);
        float f = exp(-2.2*d);
        float footprint = fwidth(x);
        float filaments = mix(0.5 + 0.5*cos(28.*x+3.*sin(11.*x)), 0.5, smoothstep(0.025,0.08,footprint));
        float strand = mix(pow(max(0.,0.5 + 0.5*cos(73.*x + 5.*sin(17.*x))), 3.), 0.3125, smoothstep(0.008,0.042,footprint));
        float aa = max(1., 7.*footprint);
        float flare = exp(-16.*d/aa)/aa;
        return tint * (0.54*f + 0.5*exp(-5.*d) + f*(0.15*strand+0.23*filaments))
          + rim * (0.47*flare + 0.17*exp(-53.*abs(d-0.2))*(1.-smoothstep(0.01,0.07,footprint)));
      }
      void main() {
        vec4 field = readField(uv);
        vec2 p = (uv - 0.5) * vec2(aspect, 1.) + field.zw;
        // A slow swirl also makes motion visible over quiet, dark regions.
        vec2 d = (uv-pointer) * vec2(aspect, 1.);
        float pool = follow * exp(-24. * dot(d,d));
        p = twist(p, (pointer-0.5)*vec2(aspect,1.), 19., -1.1*follow);
        float t = time * 0.2;
        vec2 drift = vec2(sin(t), cos(0.73*t));
        vec2 v = p + 0.075*noise(2.9 * turn * p + 0.2 * drift + vec2(0.3,1.9));
        v = twist(v, vec2(-0.25, 0.16) + 0.10*drift, 52., -2.15+sin(t));
        v = twist(v, vec2(0.54, -0.16) - 0.12*drift, 28., 2.4+0.8*cos(1.5*t));
        v = twist(v, vec2(-0.5, -0.18) + 0.10*drift, 12., 5.4 + 1.8*sin(t));
        v += 0.09 * noise(3.6*v-vec2(0.76*t,1.));
        v = twist(v, vec2(0.38, 0.22) - 0.07*drift, 10., -5.35 + 1.6*sin(0.65*t));
        v = twist(v, vec2(-0.02,-0.25) + 0.09*drift.yx, 20., 4.1 - 1.1*cos(1.24*t));
        v += 0.3 * noise(2.45*v + vec2(0.18*t,2.4));
        v += 0.10 * noise(5.45*turn*v - vec2(0.23*t,1.1));
        v += 0.029 * noise(13.2*v + vec2(3.4,0.24*t));
        v += 0.009 * noise(31.*turn*v - vec2(0.16*t,5.8));
        float w = v.y - 0.34*v.x + 0.075*sin(6.*v.x + t);
        float x = 2.65*(w + 0.095);
        float y = 2.95*(w - 0.105 + 0.085*sin(v.x*6.-t));
        float temp = 0.5 + 0.5*sin(v.x*5.+v.y*1.5 + 0.4*t);
        vec3 color = vec3(0.017,0.026,0.078);
        color += ribbon(x, mix(vec3(0.015,0.28,1.),vec3(0.56,0.06,1.),temp), vec3(0.42,0.9,1.)) * (0.9 - 0.43*temp);
        color += ribbon(y, mix(vec3(0.15,0.055,1.), vec3(1.,0.13,0.5),temp), vec3(1.,0.85,0.92)) * (0.35 + 0.5*temp);
        color += vec3(0.19,0.2,0.41) * exp(-2.8*abs(x+0.4*v.x+0.6)) * (0.45+0.55*sin(v.y*15.+v.x*7.));
        color *= 1.0 + noise(2.5*v+vec2(1.,0.25*t)).y;
        color += 0.105 * vec3(0.18,0.6,1.) * (length(field.xy)*2.);
        color += pool * vec3(.11,.15,.39) * (1. + 0.56*sin(8.*v.x - 6.*v.y));
        color *= 1.0 - 0.45 * dot(uv-0.5,uv-0.5);
        color += 0.018 * (texture(grain, gl_FragCoord.xy/128.).x - 0.5);
        frag = vec4(color, 1.);
      }`,
    )
    let seed = 379
    const bytes = new Uint8Array(128 * 128 * 4)
    for (let i = 0; i < bytes.length; ++i) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      bytes[i] = seed >>> 24
    }
    gl.activeTexture(gl.TEXTURE0)
    const noise = texture(128, 128, bytes, gl.UNSIGNED_BYTE, true)
    const size = [256, 160] as const
    const layers = [0, 1].map(() => {
      const tex = texture(
        ...size,
        half ? null : new Uint8Array(size[0] * size[1] * 4).fill(128),
        half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        false,
      )
      const fbo = own(gl.createFramebuffer(), gl.deleteFramebuffer)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error('Liquid Ether texture target unavailable')
      return { tex, fbo }
    })
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    let pointer: Pick<LightPointer, 'x' | 'y'> | null = null
    let touches = 0
    let follow = 0
    return {
      draw(w, h, time, dt, p: LightPointer) {
        follow = easeInteraction(follow, p.active, dt)
        const aspect = w / h
        const x = p.x,
          y = 1 - p.y
        const dx = pointer ? (x - pointer.x) * aspect : 0
        const dy = pointer ? y - pointer.y : 0
        pointer = p.active ? { x, y } : null
        const length = Math.hypot(dx, dy)
        const stroke = pointer && dt > 0 && length > 0.0001 ? Math.min(0.065 / length, 1) : 0
        // Quantization on 8-bit fallback targets otherwise leaves faint pressure
        // marks after a stroke. Resume from exactly the last visible displacement.
        const strength = Math.min(1, Math.max(0, touches - 0.25))
        if (stroke) touches = 6

        if (touches > 0 && dt > 0) {
          touches -= dt
          gl.useProgram(update.prog)
          gl.bindTexture(gl.TEXTURE_2D, layers[0].tex)
          gl.bindFramebuffer(gl.FRAMEBUFFER, layers[1].fbo)
          gl.viewport(0, 0, ...size)
          gl.uniform1f(update.loc.dt, Math.min(dt, 0.06))
          gl.uniform1f(update.loc.strength, strength)
          gl.uniform1f(update.loc.aspect, aspect)
          gl.uniform2f(update.loc.at, x, y)
          gl.uniform2f(update.loc.movement, stroke * dx, stroke * dy)
          gl.uniform1f(update.loc.pressure, p.down ? 1 : 0)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          layers.reverse()
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.viewport(0, 0, w, h)
        gl.useProgram(render.prog)
        gl.bindTexture(gl.TEXTURE_2D, layers[0].tex)
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, noise)
        gl.uniform1i(render.loc.grain, 1)
        gl.uniform1f(render.loc.aspect, aspect)
        gl.uniform1f(render.loc.strength, Math.min(1, Math.max(0, touches - 0.25)))
        gl.uniform1f(render.loc.time, time)
        gl.uniform1f(render.loc.follow, follow)
        gl.uniform2f(render.loc.pointer, x, y)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.activeTexture(gl.TEXTURE0)
      },
      destroy,
    }
  } catch (error) {
    destroy()
    throw error
  }
}
