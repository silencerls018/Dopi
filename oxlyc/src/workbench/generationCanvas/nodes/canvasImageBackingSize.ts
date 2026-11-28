/** Keep backing pixels within both the current bitmap and the renderer budget.
 * CSS transforms scale the last frame while the sharper tier is pending. */
export function canvasImageBackingSize(width: number, height: number, zoom: number, dpr: number, bitmapWidth: number, bitmapHeight: number) {
  const wantWidth = Math.max(1, width * Math.min(2, dpr || 1) * zoom)
  const wantHeight = Math.max(1, height * Math.min(2, dpr || 1) * zoom)
  const scale = Math.min(1, 2048 / wantWidth, 4096 / wantHeight, bitmapWidth / wantWidth, bitmapHeight / wantHeight)
  return { width: Math.max(1, Math.round(wantWidth * scale)), height: Math.max(1, Math.round(wantHeight * scale)) }
}
