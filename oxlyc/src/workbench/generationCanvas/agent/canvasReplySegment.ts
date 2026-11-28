/** Final Hermes output is the last assistant message, not necessarily the whole stream. */
export function canvasReplySegment(text: string, previousPrefix: string): string {
  if (!previousPrefix || !text.startsWith(previousPrefix)) return text
  const remainder = text.slice(previousPrefix.length)
  // An immediate follow-up can land inside a fenced prompt. Preserve its formatting
  // across bubbles without changing the text copied from either block.
  let fence: { marker: string; length: number; opening: string } | undefined
  for (const line of previousPrefix.split('\n')) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (!match) continue
    if (!fence) fence = { marker: match[1][0], length: match[1].length, opening: line }
    else if (match[1][0] === fence.marker && match[1].length >= fence.length && !match[2].trim()) fence = undefined
  }
  return fence && remainder ? `${fence.opening}\n${remainder}` : remainder
}
