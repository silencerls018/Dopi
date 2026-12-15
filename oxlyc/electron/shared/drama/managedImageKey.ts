/** Project-relative key of an original image owned by the drama library. */
export function isDramaImageKey(value: unknown): value is string {
  return typeof value === 'string' && /^\.oxlyc\/drama-media\/[a-f0-9]{64}\.(?:png|jpg|webp|gif|avif|bmp)$/.test(value)
}
