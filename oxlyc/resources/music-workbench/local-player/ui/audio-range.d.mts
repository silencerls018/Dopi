export type AudioMarkers = [null, null] | [number, null] | [number, number]
export function orderedAudioRange(a: number, b: number, minimum: number): [number, number] | null
export function nextAudioRange(start: number | null, end: number | null, time: number, minimum: number): AudioMarkers
export function isRangeDrag(originX: number, x: number): boolean
