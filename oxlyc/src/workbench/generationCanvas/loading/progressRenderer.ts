import { BASE, STYLES } from './progressPresets'
import { GLSL_FS, GLSL_VS } from './progressShaders'

export function createProgressRenderer(canvas: HTMLCanvasElement, style: number) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false })
  if (!gl) throw new Error('WebGL2 unavailable')
  const shaders: WebGLShader[] = []
  const program = gl.createProgram()!
  const vao = gl.createVertexArray()
  const dispose = () => {
    shaders.forEach(shader => gl.deleteShader(shader))
    gl.deleteProgram(program)
    gl.deleteVertexArray(vao)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, GLSL_VS], [gl.FRAGMENT_SHADER, GLSL_FS]] as const) {
      const shader = gl.createShader(type)!
      shaders.push(shader)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Progress shader failed')
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Progress program failed')
    gl.useProgram(program)
    gl.bindVertexArray(vao)
    const params = { ...BASE, ...STYLES[style].presets }
    const uniform = (name: string) => gl.getUniformLocation(program, name)
    for (const [key, value] of Object.entries(params)) {
      const location = uniform('u' + key[0].toUpperCase() + key.slice(1))
      if (typeof value === 'number') gl.uniform1f(location, value)
      else {
        const hex = value.replace('#', '')
        gl.uniform3f(location, ...[0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number])
      }
    }
    gl.uniform1f(uniform('uStyle'), style)
    gl.uniform1f(uniform('uAlive'), 1)
    const size = uniform('uSize'), progress = uniform('uProgress'), time = uniform('uWarp')
    return {
      draw(percent: number, seconds: number) {
        const ratio = Math.min(devicePixelRatio || 1, 1.5)
        const width = Math.max(1, Math.round(canvas.clientWidth * ratio))
        const height = Math.max(1, Math.round(canvas.clientHeight * ratio))
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
        gl.viewport(0, 0, width, height)
        gl.uniform2f(size, width, height)
        gl.uniform1f(progress, percent)
        gl.uniform1f(time, seconds)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      },
      dispose,
    }
  } catch (error) { dispose(); throw error }
}
