import type { DramaAsset } from '../../dramaAssets/model'
import { revisionSubject } from '../../../../electron/shared/canvasPromptRevision'

export const compactCardName = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

export function cardRequestText(request: string) {
  return compactCardName(request.split(/[。！？!?，,；;\n]|而是/u)
    .filter(part => !/^(?:我)?(?:不是(?:要|让)?|不用|不要|不必|别)/u.test(part.trim())).join('，'))
    .replace(/^,+|,+$/gu, '')
}

// Never infer a target from a number of images, a single character, or the
// words used to ask for a card in general. A clicked card still has an ID.
export function distinctiveName(name: string) {
  return name.length >= 2 && /\p{L}/u.test(name) &&
    !/^(?:全剧|资产|资产库|资产卡|卡片|道具|场景|人物|角色|提示词|原词|原图|图片|底图|参考图|图生图|节点|三视图|\d+视图)$/u.test(name)
}

type Category = DramaAsset['category']
type Subject = { name: string; category?: Category }

function subject(raw: string): Subject | undefined {
  const phrase = raw
    .replace(/^请(?=帮|给|把|将|调整|修改|改|重写|优化|更新|用|选)/u, '')
    .replace(/^(?:帮我|给我|我想|我要|想(?=调整|改|修改)|把|将|给|调整|修改|改一下|改下|改写|重写|优化|更新|一下|[这那][个张件]|的|:)+/u, '')
    .replace(/(?:用|按|参照).{0,32}(?:底图|参考图|这张图|照片|模型|重新生成|生成一|图生图).*$/u, '')
    .split(/(?:的)?(?:原提示词|提示词|原词|资产卡|资产提示词|[这那]张卡|改成|改为|改一下|改下|换成|调整为|重新生成|重新画|生成一|图生图|写回|重写|修改|优化|改写)/u, 1)[0]
    .replace(/的(?:形状|造型|外观|风格|样式)$/u, '')
    .replace(/的$/u, '')
  const categoryWord = /^(道具|场景|人物|角色)/u.exec(phrase)?.[1] ?? /(道具|场景|人物|角色)$/u.exec(phrase)?.[1]
  const category = categoryWord === '道具' ? 'prop' : categoryWord === '场景' ? 'scene' : categoryWord ? 'character' : undefined
  const name = phrase.replace(/^(?:道具|场景|人物|角色)(?:资产)?[:的]?|的?(?:道具|场景|人物|角色)$/gu, '')
    .replace(/^[「“『"《]|[」”』"》]$/gu, '')
  if (!distinctiveName(name) || name.length > 80 || /[，。!?？！:]/u.test(name)) return
  if (/^(?:这[张个些]|那[张个些]|我|你|当前|之前|选中|所选|刚才|对应|现有|原来|已有|上面|下面|所有|全部|这批|整[个体]|正式|全剧|资产|其他|请用)/u.test(name)) return
  if (/资产库|提示词|原词|生成|贴给我|发给我|出图|保存|帮我|不要|只要|先别|只改|看看|重新|按照?刚才/u.test(name)) return
  return { name, category }
}

/** Use the named subject, not an incidental card name in the requested changes. */
export function feedbackCardSubject(text: string): Subject | undefined {
  const clauses = text.split(/[,，]/u).filter(Boolean)
  for (const clause of clauses) {
    const correction = /^(?:我说的是|我指的是|我选的是|我要的是|我选|就选|指的是|是)(.+)$/u.exec(clause)
    if (correction) return subject(correction[1])
    const library = /(?:资产库|资产卡)(?:里|中|内)?的?(.+)$/u.exec(clause)
    if (library) {
      const named = subject(library[1])
      if (named) return named
    }
  }
  const revision = revisionSubject(text)
  if (revision) return subject(revision)
  if (/(?:道具|场景|人物|角色)(?:改|换|重新|调整)/u.test(clauses[0])) return subject(clauses[0])
  // A short reply to a card picker can be a partial name on its own.
  if (clauses.length === 1 || clauses.length === 2 && clauses[0] === clauses[1]) return subject(clauses[0])
}

/** A terse answer can repeat an already scoped subject. Do not transfer
 * "道具" from one subject onto an unrelated asset in a later message. */
export function previousCardCategory(requests: readonly string[], name: string) {
  for (let index = requests.length - 1; index >= 0; index--) {
    const earlier = feedbackCardSubject(cardRequestText(requests[index]))
    if (earlier && earlier.name !== name) return
    if (earlier?.category) return earlier.category
  }
}

export function hasFeedbackCardSubject(requests: readonly string[]): boolean {
  return requests.some(request => /所指资产卡「[^」]+」\[[^\]\r\n]+\]/u.test(request) ||
    !!feedbackCardSubject(cardRequestText(request)))
}
