/** A full-screen triangle needs no geometry buffers. The host owns the GL context. */
const vertexSource = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(2.0 * uv - 1.0, 0.0, 1.0);
}`

/** Keep allocation and cleanup paired, including failed setup after a partial allocation. */
export function createLightResources(gl: WebGL2RenderingContext) {
  const releases: Array<() => void> = []
  let vertex: WebGLShader | undefined

  function own<T extends object>(resource: T | null, dispose: (resource: T) => void): T {
    if (!resource) throw new Error('Unable to allocate a light scene graphics resource')
    releases.push(() => dispose.call(gl, resource))
    return resource
  }

  function shader(type: number, source: string) {
    const result = own(gl.createShader(type), gl.deleteShader)
    gl.shaderSource(result, source)
    gl.compileShader(result)
    if (!gl.getShaderParameter(result, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(result) || 'Light scene shader compilation failed')
    return result
  }

  function program(source: string) {
    vertex ??= shader(gl.VERTEX_SHADER, vertexSource)
    const prog = own(gl.createProgram(), gl.deleteProgram)
    gl.attachShader(prog, vertex)
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, source))
    gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(prog) || 'Light scene shader linking failed')
    const loc: Record<string, WebGLUniformLocation> = {}
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < count; i++) {
      const uniform = gl.getActiveUniform(prog, i)
      if (!uniform) throw new Error('Light scene shader unavailable')
      const address = gl.getUniformLocation(prog, uniform.name)
      if (!address) throw new Error('Missing light scene uniform: ' + uniform.name)
      loc[uniform.name] = address
    }
    return { prog, loc }
  }

  function destroy() {
    gl.useProgram(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    while (releases.length) releases.pop()?.()
  }

  return { own, program, destroy }
}

/** Ease local distortion on entry/exit independently of the host's pointer smoothing. */
export function easeInteraction(current: number, active: boolean, dt: number) {
  const target = active ? 1 : 0
  return current + (target - current) * (dt > 0 ? 1 - Math.exp(-dt * 10) : 1)
}
