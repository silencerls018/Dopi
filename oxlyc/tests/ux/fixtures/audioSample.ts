export function audioSample(index: number): string {
  const rate = 8000, bytes = new Uint8Array(44 + rate * 8 * 2), view = new DataView(bytes.buffer)
  const word = (offset: number, value: string) => [...value].forEach((char, i) => { bytes[offset + i] = char.charCodeAt(0) })
  word(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); word(8, 'WAVEfmt '); view.setUint32(16, 16, true)
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); word(36, 'data'); view.setUint32(40, bytes.length - 44, true)
  for (let i = 0; i < rate * 8; i++) view.setInt16(44 + i * 2, Math.sin(i * (index + 1) * .17) * (4000 + 22000 * Math.abs(Math.sin(i / rate * 3))), true)
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}
