export type SemanticDotKind = 'coffee' | 'rocket' | 'connect' | 'lightning' | 'download' | 'done' | 'loading'

const pixels = (rows: string[]) => rows.join('').split('').map((bit) => bit === '1')
const art = {
  coffee: ['0010100', '0101000', '0000000', '1111100', '1000111', '1000101', '0111110'],
  rocket: ['0001000', '0011100', '0010100', '0011100', '0111110', '0101010', '0001000'],
  connect: ['0000000', '0100010', '1010101', '1011101', '0100010', '0000000', '0000000'],
  lightning: ['0000110', '0001100', '0011000', '0111110', '0001100', '0011000', '0110000'],
  download: ['0001000', '0001000', '0101010', '0011100', '0001000', '1000001', '1111111'],
  done: ['0000000', '0000001', '0000010', '1000100', '0101000', '0010000', '0000000'],
} satisfies Record<Exclude<SemanticDotKind, 'loading'>, string[]>

export const semanticDotRest = (kind: Exclude<SemanticDotKind, 'loading'>): boolean[] => pixels(art[kind])

export function semanticDotFrames(kind: Exclude<SemanticDotKind, 'loading'>): boolean[][] {
  const rest = semanticDotRest(kind)
  return Array.from({ length: 12 }, (_, frame) => rest.map((on, index) => {
    const x = index % 7, y = Math.floor(index / 7)
    if (kind === 'coffee' && y < 2) return (x === 2 || x === 4) && (x + y + Math.floor(frame / 3)) % 3 !== 0
    if (kind === 'rocket' && y === 6) return x === 3 || ((x === 2 || x === 4) && Math.floor(frame / 2) % 2 === 1)
    if (kind === 'rocket' && frame >= 4 && frame < 8) return y < 5 && rest[(y + 1) * 7 + x]
    if (kind === 'connect' && y === 3 && x > 1 && x < 5) return x === 2 + Math.floor(frame / 2) % 3
    if (kind === 'lightning') return on && (frame < 7 || y !== (frame - 7) * 2 % 7)
    if (kind === 'download' && y < 5) return on && (y !== Math.floor(frame / 2) % 5)
    if (kind === 'done') {
      const order = [21, 29, 37, 31, 25, 19, 13]
      return on && (frame > 6 || order.indexOf(index) <= frame)
    }
    return on
  }))
}

export function semanticDotKeyframes(frames: boolean[][]): { sequences: string[]; css: string } {
  const sequences = Array.from({ length: 49 }, (_, i) => frames.map((frame) => frame[i] ? '1' : '0').join(''))
  const css = [...new Set(sequences)].map((sequence) =>
    `@keyframes semantic-dot-${sequence}{${[...sequence].map((bit, i) => `${i * 100 / sequence.length}%{opacity:${bit}}`).join('')}100%{opacity:${sequence[0]}}}`,
  ).join('')
  return { sequences, css }
}
