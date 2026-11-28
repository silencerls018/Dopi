/** Read the document text stream while skipping RTF destinations such as pictures and font tables. */
export function extractRtfScript(bytes: Buffer) {
  const source = bytes.toString('latin1')
  if (!/^\s*\{\\rtf\d/.test(source)) throw new Error('RTF 文件头无效')
  const hidden = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
    'headerl', 'headerr', 'headerf', 'footerl', 'footerr', 'footerf', 'fldinst', 'filetbl', 'datastore', 'listtable'])
  const symbols: Record<string, string> = { par: '\n', line: '\n', row: '\n', cell: '\t', tab: '\t', emdash: '—', endash: '–',
    bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”' }
  let state = { hidden: false, uc: 1, charset: 'windows-1252' }
  const groups: typeof state[] = []
  const out: string[] = []
  let chars: number[] = []
  let decoder = new TextDecoder(state.charset)
  let fallback = 0
  const flush = () => {
    if (chars.length) { out.push(decoder.decode(Uint8Array.from(chars))); chars = [] }
  }
  const byte = (n: number) => {
    if (fallback > 0) fallback--
    else if (!state.hidden) chars.push(n)
  }
  const control = /\\([a-zA-Z]+)(-?\d+)? ?|\\'([0-9a-fA-F]{2})|\\([\s\S])/y
  for (let i = 0; i < source.length;) {
    const c = source[i++]
    if (c === '{' || c === '}') {
      flush()
      fallback = 0
      if (c === '{') {
        if (groups.length >= 512) throw new Error('RTF 文档嵌套层级过深')
        groups.push(state); state = { ...state }
      } else {
        const parent = groups.pop()
        if (!parent) throw new Error('RTF 文档结构不完整')
        if (parent.charset !== state.charset) decoder = new TextDecoder(parent.charset)
        state = parent
      }
      continue
    }
    if (c !== '\\') { if (c !== '\n' && c !== '\r') byte(c.charCodeAt(0)); continue }
    control.lastIndex = i - 1
    const m = control.exec(source)
    if (!m) throw new Error('RTF 控制符不完整')
    i = control.lastIndex
    if (m[3]) { byte(parseInt(m[3], 16)); continue }
    if (m[4] && '\\{}'.includes(m[4])) { byte(m[4].charCodeAt(0)); continue }
    flush()
    const name = m[1], n = Number(m[2])
    if (name === 'bin') {
      if (!Number.isSafeInteger(n) || n < 0 || n > source.length - i) throw new Error('RTF 附件损坏')
      i += n
    } else if (hidden.has(name) || m[4] === '*') state.hidden = true
    else if (name === 'v') state.hidden = n !== 0
    else if (name === 'uc') state.uc = Math.max(0, Math.min(32, n || 0))
    else if (name === 'ansicpg') {
      const charset: Record<number, string> = { 936: 'gb18030', 950: 'big5', 932: 'shift_jis', 949: 'euc-kr', 65001: 'utf-8' }
      state.charset = charset[n] || 'windows-' + n
      decoder = new TextDecoder(state.charset)
    } else if (!state.hidden && name === 'u') {
      out.push(String.fromCharCode(n & 0xffff)); fallback = state.uc
    } else if (fallback && m[4]) fallback--
    else if (!state.hidden && Object.hasOwn(symbols, name)) out.push(symbols[name])
    else if (!state.hidden && m[4] === '~') out.push(' ')
  }
  if (groups.length) throw new Error('RTF 文档结构不完整')
  flush()
  return out.join('').trim()
}
