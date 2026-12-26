export type CanvasWritingFilter = {
  categories: ('scene' | 'prop' | 'character')[]
  missing: 'image' | 'prompt'
}

// The renderer may append the host's writing-rule answer to the original
// request. Never use script contents or a supplier's proposed tool parameters.
const writerAnswer = /\r?\n关于“(?:原写词规则已不可用。)?本次全剧资产使用哪套写词规则？”：本次全剧资产写词使用 promptSkill="[a-zA-Z0-9:_-]{0,128}"。$/u
export const templateWritingAnswer = '本次全剧资产写词使用用户自定义模板。仅按原资产范围写词，缺少模板正文时先询问用户。不要出图，不要创建节点，不要删除。\n```json\n'

/** Resolve only an explicit, uniform batch criterion. Missing artwork and
 * missing text are independent, including on cards with multiple views. */
export function canvasWritingFilter(message: string): CanvasWritingFilter | undefined {
  let raw = message.trim().replace(writerAnswer, '')
  if (raw.startsWith(templateWritingAnswer) && raw.endsWith('\n```')) {
    try {
      const context: unknown = JSON.parse(raw.slice(templateWritingAnswer.length, -4))
      if (!context || typeof context !== 'object' || !('batchRequest' in context) || typeof context.batchRequest !== 'string') return
      raw = context.batchRequest
    } catch { return }
  }
  if (!raw || raw.length > 360 || /[\n\r]|[？?]|不要|不需要|不用|别写|先不|排除|除去|除了|而非|不是|仅供|比如|如果|举例|(?:只|单)改|单张|这张|这一个|这个|节点|分镜|脚本|剧本|删除|重画|重新生成|[「《“]/u.test(raw)) return
  const text = raw.replace(/\s+/gu, '')
  if (!/写词|写.{0,6}提示词|补.{0,6}提示词|提示词.{0,9}(?:写|补|完善|生成)|生成.{0,6}提示词/u.test(text)) return
  const categories: CanvasWritingFilter['categories'] = []
  if (/场景/u.test(text)) categories.push('scene')
  if (/道具/u.test(text)) categories.push('prop')
  if (/人物|角色/u.test(text)) categories.push('character')
  if (!categories.length) {
    if (!/资产(?:库|卡)|全剧资产|全部资产|所有资产/u.test(text)) return
    categories.push('scene', 'prop', 'character')
  }
  const prompt = /(?:没(?:有)?|未|尚未|缺少?|无)(?:写好?|补齐|完成|生成|填写)?(?:的)?(?:提示词|写词)|提示词(?:是|还|仍|依然|尚|都)*(?:空白|为空|没写|没填|未填|未写|未生成|还没生成|缺失)|(?:还没|尚未|未|没有)写(?:过|好)?词/u.test(text)
  const image = /(?:没(?:有)?|未|尚未|缺少?|无)(?:出图|生图|配图|成图|图(?:片)?|生成(?:过|好|出)?(?:图片?|成图|配图|结果|作品|的?(?:场景|道具|人物|角色|资产|卡片)|的[，,。]|$))|(?:图片?|成图|配图)(?:为?空|缺失|还没生成|未生成)/u.test(text)
  if (prompt === image) return
  return { categories, missing: image ? 'image' : 'prompt' }
}
