// Original vector artwork shared by the picker, node decorations and OS cursor.
// Coordinates and identifiers are stable so project files remain portable.
const seal = 'M32 5 39 9 47 9 51 16 58 21 56 30 58 38 51 43 47 51 39 51 32 56 25 51 17 51 13 43 6 38 8 30 6 21 13 16 17 9 25 9Z'
const thumb = 'M25 28 32 18 34 7Q44 7 43 18L41 25H52Q58 25 56 32L51 49Q50 53 44 53H26ZM11 27H22V54H11Z'
export const STICKER_ART = {
  approved: `<path fill="#58ba91" d="${seal}"/><path d="m20 30 8 8 16-17" fill="none" stroke="#fff" stroke-width="5"/>`,
  rejected: `<path fill="#f27e69" d="${seal}"/><path d="m23 22 18 18m0-18L23 40" fill="none" stroke="#fff" stroke-width="5"/>`,
  like: `<path fill="#73b9e7" d="${thumb}"/>`,
  dislike: `<g transform="rotate(180 32 32)"><path fill="#b19add" d="${thumb}"/></g>`,
  question: '<path fill="#f28b62" d="M17 20C16 1 51 1 52 21 53 32 38 34 38 42H26C25 26 39 29 39 21 39 14 29 14 29 21ZM25 49H39V62H25Z"/>',
  heart: '<path fill="#ec78a3" d="M32 57 9 34C-7 17 17-3 32 14 47-3 71 17 55 34Z"/>',
  star: '<path fill="#f2c95c" d="m32 3 9 18 20 3-14 15 3 21-18-10-18 10 3-21L3 24l20-3Z"/>',
  spark: '<path fill="#b6a0f0" d="m30 4 8 18 19 8-19 8-8 21-8-21L3 30l19-8Zm25-2 3 6 6 3-6 3-3 6-3-6-6-3 6-3Z"/>',
  fire: '<path fill="#f79c56" d="M34 3C44 19 29 21 46 31L50 19C75 55 40 69 22 58 2 46 15 28 23 22 20 40 35 31 34 3Z"/><path fill="#ffe09a" stroke="none" d="M31 32C49 47 40 59 30 55 22 52 27 42 31 32Z"/>',
  idea: '<path fill="#f6ce67" d="M22 44C22 36 11 31 13 20 15-1 49-1 51 20 53 31 42 36 42 44ZM23 51H41V57L36 62H28L23 57Z"/><path d="m25 23 7 7 7-7m-7 7v14" fill="none" stroke="#b78031" stroke-width="3"/>',
  flag: '<path fill="#80bbd4" d="M14 6V60H21V38C33 30 41 46 55 35V9C41 20 32 3 21 11V6Z"/>',
  smile: '<circle cx="32" cy="32" r="27" fill="#f3cc69"/><path d="M20 38Q32 53 44 38" fill="none" stroke="#705331" stroke-width="4"/><path d="M22 23v6m20-6v6" fill="none" stroke="#705331" stroke-width="4"/>',
} as const

export type StickerKind = keyof typeof STICKER_ART
export const STICKER_KINDS = Object.keys(STICKER_ART) as StickerKind[]
export function isStickerKind(value: unknown): value is StickerKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STICKER_ART, value)
}

export function stickerSvg(kind: StickerKind): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="-4 -4 72 72"><g stroke="#fffdf5" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke fill">${STICKER_ART[kind]}</g></svg>`
}

export function stickerCursor(kind: StickerKind): string {
  const svg = stickerSvg(kind).replace('width="64" height="64"', 'width="44" height="44"')
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 22 22, crosshair`
}
