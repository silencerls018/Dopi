export const AUDIO_SPECTRUM: readonly (readonly [number, string])[]
type ColorRamp = readonly [string, string, string, string, string]
export type TidePalette = { id: string; name: string; dark: ColorRamp; light: ColorRamp }
export const TIDE_PALETTES: readonly TidePalette[]
export function stripPeaks(samples: ArrayLike<number>, columns: number): Float32Array
export function drawStrands(ctx: CanvasRenderingContext2D, samples: ArrayLike<number>, width: number,
  height: number, ratio: number, editing: boolean): void
