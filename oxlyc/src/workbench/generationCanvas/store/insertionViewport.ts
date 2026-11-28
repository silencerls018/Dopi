export type InsertionViewport = { x: number; y: number; width: number; height: number }

type ViewportReader = (categoryId: string) => InsertionViewport | undefined
let reader: ViewportReader | undefined

/** Read the mounted canvas at action time, without subscribing every node to camera motion. */
export function registerInsertionViewport(next: ViewportReader): () => void {
  reader = next
  return () => { if (reader === next) reader = undefined }
}

export function getInsertionViewport(categoryId = 'shots'): InsertionViewport | undefined {
  return reader?.(categoryId)
}
