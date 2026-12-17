export type Pen = CanvasRenderingContext2D
export type Ink = string | CanvasGradient

// All paths below are fixed vector masters, shared by the swatches, the
// moving strands and the small seals on the node frames.
const paths = new Map<string, Path2D>()
export function mark(c: Pen, d: string, fill: Ink | null, outline?: Ink, width = .7) {
  let path = paths.get(d)
  if (!path) {
    path = new Path2D(d)
    paths.set(d, path)
  }
  if (fill) {
    c.fillStyle = fill
    c.fill(path)
  }
  if (outline) {
    c.lineWidth = width
    c.strokeStyle = outline
    c.stroke(path)
  }
}

export function silk(c: Pen, y: number, end: number, light: string, mid: string, deep: string) {
  const ink = c.createLinearGradient(-2, y, 2, end)
  ink.addColorStop(0, light)
  ink.addColorStop(.48, mid)
  ink.addColorStop(1, deep)
  return ink
}

export function dot(c: Pen, x: number, y: number, radius: number, fill: Ink) {
  c.fillStyle = fill
  c.beginPath()
  c.arc(x, y, radius, 0, Math.PI * 2)
  c.fill()
}
