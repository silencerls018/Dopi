export type LightPointer = { x: number; y: number; active: boolean; down: boolean }

/** Coordinates are normalized from the upper-left corner. Times are seconds. */
export type LightRenderer = {
  draw(w: number, h: number, time: number, dt: number, pointer: LightPointer): void
  destroy(): void
}
