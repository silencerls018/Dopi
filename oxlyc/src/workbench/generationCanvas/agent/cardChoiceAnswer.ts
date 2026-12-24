import type { CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import { turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import { getLibrarySession } from '../../dramaAssets/librarySession'
import { compactCardName } from './feedbackCardSubject'

type Option = CanvasChatQuestion['options'][number]
type Answer = { option?: Option; name: string }

const ordinal = /^(?:第)?([一二三四五六1-6])(?:个|张|项)?(?:卡片|资产卡|卡)?$/u
const prefix = /^(?:这个是|这张是|这就是|这是|我选的是|我要的是|我说的是|我指的是|指的是|我选|就选|就用|我要|用|选|是)/u

// A category is part of the choice only when the live card has that category.
export function cardNameMatches(name: string, label: string, category?: string) {
  const full = compactCardName(label)
  if (name === full) return true
  const words = category === 'prop' ? ['道具'] : category === 'scene' ? ['场景'] : category === 'character' ? ['角色', '人物']
    : ['道具', '场景', '角色', '人物'] // Displayed options contain no category.
  return words.some(word => name === word + full || name === full + word)
}

/** Consume an entire reply, never an incidental name extracted from a sentence.
 * Repeating the same name is allowed, e.g. “邀请函，我说的是邀请函”. */
export function cardChoiceAnswer(text: string, options: readonly Option[], projectId?: string, originalSubject?: string): Answer | undefined {
  if (!text.trim() || text.length > 140 || /[?？\n\r]/u.test(text)) return
  const purpose = turnPurpose(text)
  if (purpose.noMedia || purpose.readOnly || purpose.renders || purpose.creates) return
  const body = compactCardName(text).replace(/[。!]+$/u, '')
  const literal = options.filter(o => compactCardName(o.label) === body)
  if (literal.length) return { name: body, option: literal.length === 1 ? literal[0] : undefined }
  const parts = body.split(/[,。;!]/u)
  const names = parts.map(part => part.replace(prefix, '').replace(/吧$/u, '').replace(/^[「“《"]|[」”》"]$/gu, ''))
  const name = names[0]
  if (!name || names.length > 2 || names.some(item => item !== name)) return
  const index = ordinal.exec(name)?.[1]
  if (index) {
    const option = options[(Number(index) || '一二三四五六'.indexOf(index) + 1) - 1]
    return option && { option, name: option.label }
  }
  const exact = options.filter(o => compactCardName(o.label) === name)
  if (exact.length) return { name, option: exact.length === 1 ? exact[0] : undefined }
  const variant = name.replace(/(?:那个|那张|的)$/u, '')
  const normal = /^(?:原版|普通版|原图|单图|非(?:3|三)视图)$/u.test(variant)
  if (normal || /^(?:3|三)视图(?:版)?$/u.test(variant)) {
    const matches = options.filter(o => /(?:3|三)视图/u.test(compactCardName(o.label)) !== normal)
    if (matches.length === 1 && matches.length < options.length) return { option: matches[0], name: matches[0].label }
  }
  if (name.length < 2 || !/\p{L}/u.test(name) || /[，。:;!?、]|不画|不改|别|取消|停止|稍后|稍等|换个|算了|先不|暂不|再说|不要|再等|写|改成|改为|修改|换成|增加|加一|加点|加上|保留|删除|节点|出图|生成|保存|定稿|入库|画布|提示词|帮我|给我|然后|并且|接着|但是|不过|这次/u.test(name)) return
  const matches = options.filter(o => compactCardName(o.label).includes(name))
  if (matches.length > 1 || options.some(o => cardNameMatches(name, o.label))) return { name }
  // A long list has no buttons. An already-loaded project can identify a
  // candidate, never grant permission. Resolution rechecks the live library.
  const library = projectId && !options.length ? getLibrarySession(projectId).snapshot().document?.library : undefined
  if (library?.assets.some(c => !c.archived && cardNameMatches(name, c.name, c.category))) return { name }
  // A legacy session may only contain the previous request. Allow a repeated
  // subject and recheck the complete typed name against the current directory.
  if (originalSubject && (originalSubject === name || !options.length && name.includes(originalSubject))) return { name }
  if (!options.length && /^(?:我选的是|我说的是|我指的是|指的是|我选|就选|就用)/u.test(body)) return { name }
}
