function splitsSurrogatePair(text: string, index: number) {
  return /[\uD800-\uDBFF]/u.test(text.charAt(index - 1)) && /[\uDC00-\uDFFF]/u.test(text.charAt(index))
}

/** Offsets are UTF-16 indices. Only advertise a cursor when another nonempty page exists. */
export function materialPage(path: string, text: string, offset: unknown = 0, pageSize = 16_000) {
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > text.length ||
    splitsSurrogatePair(text, offset)) {
    throw new Error('材料读取位置无效。首次读取省略 offset，续读只用上页返回的 nextOffset。complete=true 时停止续读。')
  }
  // Older sessions may have received the length itself as the last nextOffset.
  if (offset === text.length) {
    return { path, offset, complete: true, text: '', guide: '已到资料末尾，停止续读此文件。' }
  }
  let end = Math.min(text.length, offset + pageSize)
  if (splitsSurrogatePair(text, end)) end--
  return {
    path, offset, complete: end === text.length,
    ...(end < text.length && { nextOffset: end }),
    text: text.slice(offset, end),
  }
}
