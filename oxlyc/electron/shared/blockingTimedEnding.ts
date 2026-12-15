import { blockingExcerptPositions } from './blockingExcerptPositions'

const range = /^(?:[-*•]\s+)?(?:\[|【)?\s*(\d+(?:\.\d+)?)\s*(秒|seconds?|s)?\s*[-–—~至到]\s*(\d+(?:\.\d+)?)\s*(秒|seconds?|s)?\s*(?:\]|】)?\s*(?:[|:]|\s)\s*(.*)$/iu
const rangePrefix = /^(?:[-*•]\s+)?(?:\[|【)?\s*\d+(?:\.\d+)?\s*(?:秒|seconds?|s)?\s*[-–—~至到]/iu
const camera = /镜头|机位|俯拍|仰拍|全景|特写|硬切|跟拍|构图|画面切|摄影机|摄像机|\bcamera\b/iu

/** A last timed beat may supply a planned ending. Only use a beat whose time range
 * actually ends the node and whose own directions place people in that frame. */
export function blockingTimedEnding(actionText: string, nodeTitle = ''): string | undefined {
  let last: { end: number; text: string } | undefined
  let contiguous = true, count = 0
  for (const raw of actionText.split(/\r?\n/u)) {
    const line = raw.normalize('NFKC').trim().replace(/\*\*|__/gu, '')
    if (!rangePrefix.test(line)) continue
    const match = range.exec(line)
    if (!match || (!match[2] && !match[4])) return
    const start = Number(match[1]), end = Number(match[3])
    if (end <= start || (last && start < last.end)) return
    if (start !== (last?.end ?? 0)) contiguous = false
    last = { end, text: match[5] }
    count++
  }
  if (!last?.text) return
  const durations = [...nodeTitle.normalize('NFKC').matchAll(/(\d+(?:\.\d+)?)\s*(?:秒|seconds?\b|s\b)/giu)]
  if (durations.length ? durations.some(m => Number(m[1]) !== last.end) : (!contiguous || count < 2)) return
  const directions = last.text.replace(/[“「『][\s\S]*?[”」』]|"[^"]*"/gu, ' ')
  const blocking = directions.split(/(?<=[，,。；;])/u).filter(clause => !camera.test(clause)).join('')
  return blockingExcerptPositions(blocking)?.end
}
