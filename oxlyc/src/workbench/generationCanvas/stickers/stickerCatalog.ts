// The keys and order are shared by saved projects and the four-column picker.
// Each cell is empty (.), the main colour (x) or an accent (+).
const thumb = [
  '.....xx....',
  '.....xx....',
  '....xxx....',
  '...xxx.....',
  'xx.xxxxxxxx',
  'xx.xxxxxxxx',
  'xx.xxxxxxx.',
  'xx.xxxxxxx.',
  'xx.xxxxxx..',
  'xx.xxxxxx..',
]

const STICKER_ART = {
  approved: {
    color: '#74d9b0',
    rows: [
      '...........',
      '.........xx',
      '........xxx',
      '.......xxx.',
      '.x....xxx..',
      'xxx..xxx...',
      '.xxxxxx....',
      '..xxxx.....',
      '...xx......',
    ],
  },
  rejected: {
    color: '#ffac76', accent: '#ffdc89',
    rows: [
      '........xx.',
      '.......xxxx',
      '......+.xxx',
      '.....xx+.x.',
      '....xxxx+..',
      '...xxxxx...',
      '..xxxxx....',
      '.xxxxx.....',
      '.++xx......',
      '.+.+.......',
      'xx.........',
    ],
  },
  like: {
    color: '#7ebefd',
    rows: thumb,
  },
  dislike: {
    color: '#b29be5',
    rows: [...thumb].reverse().map(row => [...row].reverse().join('')),
  },
  question: {
    color: '#92aaff',
    rows: [
      '...xxxxx...',
      '..xxxxxxx..',
      '.xxx...xxx.',
      '.xx....xxx.',
      '......xxx..',
      '.....xxx...',
      '....xxx....',
      '....xxx....',
      '...........',
      '....xxx....',
      '....xxx....',
    ],
  },
  heart: {
    color: '#ff8ba7',
    rows: [
      '.xxx...xxx.',
      'xxxxx.xxxxx',
      'xxxxxxxxxxx',
      'xxxxxxxxxxx',
      '.xxxxxxxxx.',
      '..xxxxxxx..',
      '...xxxxx...',
      '....xxx....',
      '.....x.....',
    ],
  },
  star: {
    color: '#f8cd6b',
    rows: [
      '.....x.....',
      '....xxx....',
      '....xxx....',
      'xxxxxxxxxxx',
      '.xxxxxxxxx.',
      '..xxxxxxx..',
      '..xxxxxxx..',
      '..xxxxxxx..',
      '.xxxx.xxxx.',
      '.xx.....xx.',
    ],
  },
  spark: {
    color: '#b19cff', accent: '#8be0c3',
    rows: [
      '...x.....+.',
      '...x....+++',
      '..xxx....+.',
      '..xxx......',
      'xxxxxxx....',
      '..xxx......',
      '..xxx...+..',
      '...x...+++.',
      '...x..+++++',
      '.......+++.',
      '........+..',
    ],
  },
  fire: {
    color: '#ff8e6b', accent: '#ffdb73',
    rows: [
      '.....x.....',
      '....xxx....',
      '....xxxx...',
      '..x.xxxx.x.',
      '.xxxxxxxxx.',
      '.xxxx+xxxx.',
      '.xxx+++xxx.',
      '.xx+++++xx.',
      '..x+++++x..',
      '...xx+xx...',
    ],
  },
  idea: {
    color: '#ffcf6c', accent: '#8be0c3',
    rows: [
      '.....+.....',
      '.+..xxx..+.',
      '...xxxxx...',
      '..xxxxxxx..',
      '+.xxxxxxx.+',
      '..xxxxxxx..',
      '...xxxxx...',
      '....xxx....',
      '...........',
      '....xxx....',
      '.....x.....',
    ],
  },
  flag: {
    color: '#83c9d3',
    rows: [
      '.xxxxx...xx',
      '.xxxxxxxxxx',
      '.xxxxxxxxxx',
      '.xxxxxxxxxx',
      '.xxxxxxxxxx',
      '.xx...xxxx.',
      '.xx........',
      '.xx........',
      '.xx........',
      '.xx........',
    ],
  },
  smile: {
    color: '#ffcf75',
    rows: [
      '...xxxxx...',
      '..xxxxxxx..',
      '.xxxxxxxxx.',
      'xxx.xxx.xxx',
      'xxx.xxx.xxx',
      'xxxxxxxxxxx',
      'xx.xxxxx.xx',
      'xxx.....xxx',
      '.xxxx.xxxx.',
      '..xxxxxxx..',
      '...xxxxx...',
    ],
  },
} as const

export type StickerKind = keyof typeof STICKER_ART
export const STICKER_KINDS = Object.keys(STICKER_ART) as StickerKind[]
export function isStickerKind(value: unknown): value is StickerKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STICKER_ART, value)
}

const sizes = { icon: 40, stamp: 52, cursor: 44 } as const
type StickerSurface = keyof typeof sizes
const images = new Map<string, string>()

// Keep the coloured dots transparent between cells in the picker. A shared
// dark disc keeps the cursor and actual stamp readable over arbitrary media.
export function stickerImage(kind: StickerKind, surface: StickerSurface = 'icon'): string {
  const key = `${surface}:${kind}`
  const cached = images.get(key)
  if (cached) return cached

  const art = STICKER_ART[kind]
  const size = sizes[surface]
  const extent = surface === 'icon' ? 13 : 18
  const origin = -extent / 2
  const disc = surface === 'icon' ? '' :
    '<circle r="8.83" fill="#1a1928" fill-opacity=".91" stroke="white" stroke-opacity=".25" stroke-width=".34"/>'
  const dots = art.rows.map((row, y) => [...row].map((cell, x) => {
    if (cell === '.') return ''
    const accent = cell === '+' && 'accent' in art ? ` fill="${art.accent}"` : ''
    return `<circle cx="${x - (row.length - 1) / 2}" cy="${y - (art.rows.length - 1) / 2}" r=".42"${accent}/>`
  }).join('')).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${origin} ${origin} ${extent} ${extent}">${disc}<g fill="${art.color}">${dots}</g></svg>`
  const url = `data:image/svg+xml,${encodeURIComponent(svg)}`
  images.set(key, url)
  return url
}

export function stickerCursor(kind: StickerKind): string {
  const center = sizes.cursor / 2
  return `url("${stickerImage(kind, 'cursor')}") ${center} ${center}, crosshair`
}
