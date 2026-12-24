import type { CanvasChatReference } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { canvasReferenceKey, uniqueCanvasReferences, type CanvasChatScope } from './canvasChatReferences'

const ordinal = /第([零〇一二两三四五六七八九十百\d]+)(张|幅|个附件|个图片|个结果)(?!资产卡|卡片|卡牌|卡|纸|表)/gu
const author = /(?:你|助手)(?:刚才?|刚刚|之前|上次|最近)?(?:给我|帮我)?(?:画|做|出|生成|绘制|发|交付)|(?:刚刚?|上次|刚才|之前)(?:画|生成|出图)/u
const uploaded = /附件|我(?:刚才?|刚刚|之前|给你|刚给你|刚才给你|上次)?(?:传|发|上传|贴|拖|附)|我给你的|我提供的|上传的/u

function number(value: string) {
  if (/^\d+$/u.test(value)) return Number(value)
  const digit = (s: string) => '零一二三四五六七八九'.indexOf(s.replace('两', '二'))
  const parts = value.split('十')
  if (parts.length === 1) return digit(value)
  const tens = parts[0] ? digit(parts[0]) : 1, ones = parts[1] ? digit(parts[1]) : 0
  return parts.length === 2 && tens > 0 && ones >= 0 ? tens * 10 + ones : 0
}

/** Never interpret a standalone quote number, a picker index, a shot or a
 * count of requested new images as an index into past results. */
export function canvasImageOrdinal(value: string) {
  if (value.length > 500 || /^关于“|[\n\r]/u.test(value)) return
  const text = value.normalize('NFKC').replace(/\s+/gu, '')
  const matches = [...text.matchAll(ordinal)]
  if (!matches.length) return
  const [token, digits, unit] = matches[0]
  const before = text.slice(0, matches[0].index), after = text.slice(before.length + token.length)
  // “继续画第二张” and “新建第二张图片节点” request new work.
  if (/(?:画|生成|制作|出|新建|创建|添加|绘制|新做|补)(?:出|一个)?$/u.test(before) ||
      /^(?:是|为|要)?(?:新建|新画|新生成|现在画|继续画|开始画)/u.test(after)) return
  const result = author.test(text) || /生成的|出图结果|个结果/u.test(text)
  const attachment = uploaded.test(text)
  const index = number(digits)
  const conflict = matches.length !== 1 || result && attachment || index < 1 || index > 500 ||
    /第[一二三四五六七八九十\d]+(?:和|、|或|到|及)第?/u.test(text)
  const bare = /^(?:(?:我说的?是|我指的?是|就是|就要|就用|就选|选|用|定位|帮我定位|请定位)(?:一下)?)?(?:你|助手)?(?:刚才|刚刚|刚|上次|之前)?(?:给我|帮我)?(?:(?:画|做|出|生成|交付)(?:好|了)?的)?(?:这|那)?$/u.test(before)
    && /^(?:图片|图|成图)?[啊呀吧了。!]*$/u.test(after)
  return { index, conflict, result, attachment, anyFile: unit === '个附件', bare, after }
}

/** Match CanvasAssistantMessage: completed cards keep first display position
 * even when tool calls started in a different order. Only actual generation
 * receipts can qualify a card as an output. Never count hidden node history. */
export function displayedCanvasImages(message: Message, scope: CanvasChatScope): CanvasChatReference[] | undefined {
  const events = message.canvasActivity ?? []
  const generation = events.filter(e => e.toolName === 'oxlyc_generate' ||
    e.toolName === 'oxlyc_generation_task' && e.references?.length)
  if (!generation.length) return
  if (message.role !== 'assistant' || message.status && message.status !== 'done' || message.truncated ||
      generation.some(e => e.status !== 'done' || e.targetCanvasId && e.targetCanvasId !== scope.canvasId)) return []
  const generated: CanvasChatReference[] = []
  for (const event of generation) {
    if (event.kind) continue
    if (!event.references?.length) return []
    const ids = event.resultIds && new Set(event.resultIds)
    for (const ref of event.references) {
      if (ids && (!ref.delivery || ref.delivery.type === 'unavailable' || !ids.has(ref.delivery.resultId))) return []
      generated.push(ref)
    }
  }
  if (!generated.length || generated.some(r => r.kind !== 'node' || r.projectId !== scope.projectId ||
      r.canvasId !== scope.canvasId || r.delivery?.type === 'unavailable')) return []
  const seen = new Map<string, CanvasChatReference>()
  for (const ref of generated) {
    const key = canvasReferenceKey(ref)
    const previous = seen.get(key)?.delivery
    if (previous && previous.type !== 'unavailable' &&
        (ref.delivery?.type !== previous.type || ref.delivery.resultId !== previous.resultId)) return []
    seen.set(key, ref)
  }
  const displayed = uniqueCanvasReferences([...(message.canvasReferences ?? []),
    ...events.flatMap(e => !e.kind && e.status === 'done' ? e.references ?? [] : [])])
  return displayed.flatMap(ref => {
    const generated = seen.get(canvasReferenceKey(ref))
    return generated && generated.delivery?.type !== 'other' ? [generated] : []
  })
}
