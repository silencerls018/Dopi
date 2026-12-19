export type TideProfile = {
  lo: Float32Array
  mid: Float32Array
  high: Float32Array
  presence: Float32Array
  energy: Float32Array
}
export function analyzeTide(buffer: AudioBuffer): TideProfile
export type TideSize = {
  compact: boolean
  light: boolean
  pixelRatio: number
  overview?: boolean
  palette?: import('./strip.mjs').TidePalette
}
export type TideFrame = { still?: boolean; cursor?: boolean; bands?: [number, number, number]; hold?: boolean }
export function createTideRenderer(canvas: HTMLCanvasElement): {
  setData(peaks: ArrayLike<number>, profile?: TideProfile): void
  resize(width: number, height: number, options: TideSize): void
  draw(seconds: number, duration: number, options?: TideFrame): void
  destroy(): void
}
