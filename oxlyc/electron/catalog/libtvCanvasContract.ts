export type LibtvCanvas = { uuid: string; name: string }
export type LibtvCanvasState = { scope: string; current: LibtvCanvas | null; canvases: LibtvCanvas[]; missing: boolean }
export type LibtvCanvasMutation = { scope: string; uuid?: string; name?: string }
export type LibtvCanvasBridge = {
  list: () => Promise<LibtvCanvasState>
  create: (input: LibtvCanvasMutation) => Promise<LibtvCanvasState>
  select: (input: LibtvCanvasMutation) => Promise<LibtvCanvasState>
  rename: (input: LibtvCanvasMutation) => Promise<LibtvCanvasState>
  open: (input: LibtvCanvasMutation) => Promise<void>
}
