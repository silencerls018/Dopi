import { canvasPromptRevision, isAnalysisListSave, isRevisionStatus } from './canvasPromptRevision'

export type AssetFeedbackMode = 'directions' | 'prompt' | 'inspect' | 'cardDraft' | 'cardWrite' | 'status'

export function isAssetFeedbackMode(mode: unknown): mode is AssetFeedbackMode {
  return mode === 'directions' || mode === 'prompt' || mode === 'inspect' || mode === 'cardDraft' || mode === 'cardWrite' || mode === 'status'
}

const promptEdit = /(?:重新写|重写|改写|改下|修改|改动|调整|更改|优化|润色|改|重做).{0,16}(?:原词|提示词)|(?:原词|提示词).{0,8}(?:重新写|重写|改写|改下|修改|调整|更改|优化|润色)/u
const lightingFeedback = /(?:灯光|光线|光照|画面|反差|色调|色温|照明|整体).{0,10}(?:太亮|太暗|太冷|太暖|过曝|压暗|调暗|提亮|偏[冷暖亮暗]|非常暗|冷暖对比)|(?:压暗|调暗|提亮).{0,8}(?:光线|灯光|画面|整体)/u
const deliveryOnly = /(?:贴给我|贴出来|贴在(?:这里|聊天)|发在聊天|只发(?:给我)?(?:原文|文案|提示词|新版)|(?:别|不要|不用|暂不|先不)(?:写回|保存|修改资产卡)|(?:只|就)(?:给我|发我)(?:新版|文案|提示词|原文))/u
const cardTerms = /(?:资产(?:卡|库)?(?:里|中|上)?的?(?:图片)?提示词|(?:提示词|原词).{0,12}资产卡|(?:全剧)?资产(?:卡|库))/u
const persistCard = /(?:写回|保存(?:到|进)?|更新到|应用到|同步到|直接改|改掉).{0,18}资产(?:卡|库)|资产卡.{0,12}(?:保存|写回|更新)|(?:修改|更新|改写|重写|改下|改一下).{0,8}资产卡.{0,8}(?:原词|提示词)/u
const negativeInstruction = /(?:不是(?:让你|要你|要)|并非(?:让你|要)|不要|别再|不需要|没让你|无需|不用)(?:再|去|给我|帮我|擅自)*\s*/u
export const isLightingFeedback = (text: string) => lightingFeedback.test(text)
export const isAssetPromptReturnOnly = (text: string) => deliveryOnly.test(text)
/** Short restrictions are meaningful only once a prompt discussion has been established. */
export const isFeedbackFollowup = (text: string) => /^(?:先|只|就|暂时)?(?:不(?:要|用)?(?:再)?(?:生成|出图|生图|保存)|别(?:生成|出图|生图|保存)|贴给我|贴出来|发给我)(?:就行|即可|吧|了)?[。！!？?\s]*$/u.test(text.trim())

// Recognize conversational feedback before a model can mistake it for a paid generation task.
// Other phrasings are covered by the shared agent guidance and its asset-direction question tool.
export function assetFeedbackMode(text: string, hasAsset: boolean, answeringDirection = false): AssetFeedbackMode | undefined {
  if (isRevisionStatus(text)) return 'status'
  if (isAnalysisListSave(text)) return
  const clauses = text.split(/[。！？!?，,；;\n]/u)
  const positive = clauses.filter(part => !negativeInstruction.test(part) && !/^(?:先|暂时)?(?:别|不(?:生成|出图|生图))/u.test(part.trim())).join('，')
  const paste = deliveryOnly.test(text)
  const card = cardTerms.test(positive)
  const video = /(?:视频|镜头|分镜)(?:节点)?(?:里|上|中)?的?(?:文案|提示词)|(?:视频|镜头)节点/u.test(positive)
  if (paste && (promptEdit.test(text) || /提示词|原词|现有的词/u.test(text) || answeringDirection)) return card ? 'cardDraft' : 'prompt'
  if (video && !card && (promptEdit.test(positive) || /(?:写回|更新|保存)/u.test(positive))) return
  // Project breakdown and library-card writing have their own tools and writer selection,
  // even when an unrelated image happens to be selected in the current canvas.
  const projectRequest = text.split(/[。！？!?，,；;\n]/u).some(clause => {
    const request = clause.trim().replace(/^(?:(?:请|先|帮我|给我|麻烦你?)\s*)+/u, '')
    if (/^(?:不要|不用|别|无需|不想|暂不|不)/u.test(request)) return false
    if (/^(?:拆解?|提取)(?:一下|出)?(?:全剧|剧本|这场|本场)?(?:里|中)?的?资产/u.test(request)) return true
    return /(?:全剧资产|资产库(?:中|里|的)|已入库资产)/u.test(request)
      && /(?:补写|改写|重写|修改|调整|更新|优化|润色).{0,40}(?:提示词|原词)/u.test(request)
  })
  const bulk = /全剧资产库的(?:人物|角色|场景|道具)|(?:批量|全部|全库|所有).{0,18}(?:资产|提示词)|资产库里[的所有]*[角人]色提示词/u.test(positive)
  if (projectRequest && (!card || bulk || /(?:拆解?|提取).{0,10}资产/u.test(positive))) return
  if (card && !bulk && (promptEdit.test(positive) || /(?:资产(?:卡|库)?的?提示词|写回|保存到|更新到|应用到)/u.test(positive))) {
    if (/(?:直接|重新|确认|立即)(?:出图|生图|生成一[张幅])/u.test(positive)) return
    return persistCard.test(positive) ? 'cardWrite' : 'cardDraft'
  }
  const withoutPromptRequests = text.replace(/(?:生[成图]|出图|图片|视频)[的用]*提示词|generate (?:a |the )?prompt/gi, '提示词')
    .replace(/(?:生[成图]|画|重绘)(?:出来|过|好)?[的得]/g, '已有的')
  const noGeneration = /(?:别|不要|不用|无需|不必|暂不|先不|不想)(?:再|重新|直接|立即|给我|帮我)*\s*(?:生[成图]|出图|重画|重绘)|(?:先|只)(?:聊聊?|讨论|咨询|给.{0,6}方向|改.{0,4}提示词)|(?:don't|do not) (?:generate|render)/i.test(withoutPromptRequests)
  const explicitAction = /(?:重新|直接|立即|现在|确认|帮我|给我|再)(?:按.{1,14}?)?(?:生[成图]|出图|画一|重画|重绘)|(?:生成|画|重做)(?:一[张幅个版]|新[图版])|(?:^|[，。！\s])(?:出图|生图|重画|重绘)(?:吧|了|[！。\s]|$)|(?:写回|保存到|应用到|更新到).{0,12}(?:节点|画布|资产卡)|(?:generate|render|regenerate) (?:a |the |this |another )?(?:new )?(?:image|picture|version)/i
  const actionText = positive.replace(/(?:生成|生图|出图|图片|视频)(?:的|用)?提示词|(?:生成|画|重绘)(?:出来|过|好)?[的得]/gu, '')
  if (explicitAction.test(actionText) && !/(?:don't|do not) (?:generate|render)/i.test(actionText)) return
  if (lightingFeedback.test(text) && !/(?:出图|生图|重新生成|生成一[张幅]|重绘)/u.test(positive)) return 'prompt'
  if (promptEdit.test(text) && (/(?:不是(?:让你|要你|要)|没让你).{0,7}(?:生成|出图|生图)/u.test(text) || /提示词(?:重新写|重写)/u.test(text))) return 'prompt'
  if (/(?:删除|排列|排版|移动|重命名|整理)(?:选中|这些|所有|这[个些张])*(?:的)?(?:节点|画布|分组)|(?:直接|请|帮我)(?:修改|更新)(?:这个|当前|选中)?节点的?提示词/.test(text) && !noGeneration) return
  if (!hasAsset && !answeringDirection) {
    const revision = canvasPromptRevision(text)
    return revision && !revision.write ? 'prompt' : undefined
  }
  if (/(?:先|只)(?:咨询|问我|给我.{0,6}(?:方向|选项))|提供.{0,8}(?:审美方向|造型选项)/.test(text)) return 'directions'
  if (/(?:什么|哪种|哪个|什么样的)(?:风格|时代|年代|类型|题材)|(?:看|读|分析|了解).{0,8}(?:原词|原提示词|原来的提示词)/.test(text) && !/修[改订]|改写|润色|怎么改|给.{0,6}方向/.test(text)) return 'inspect'
  if (answeringDirection) return 'prompt'
  if (/(?:太|好|有点|很|真|这么)丑|丑(?:了|死了)|不(?:够)?(?:好看|漂亮|美观|自然|真实|满意)|(?:更|再|要|想让.{0,8}|想要.{0,8})(?:美|漂亮|好看|有气质|有电影感)|不像真人|太(?:假|网红|塑料|油腻|土|普通)|怎么个美法|给.{0,8}(?:审美|造型|美术|改进|修改)方向|too ugly|looks? (?:fake|wrong)|make .{0,24}(?:prettier|more beautiful)/i.test(text)) return 'directions'
  if (/(?:修[改订]|调整|改写|重写|优化|润色|改).{0,12}(?:原词|提示词)/.test(text)) return 'prompt'
  if (noGeneration && /(?:提示词|人物|角色|造型|这张|这版|画面|方向|风格)/.test(text)) return 'prompt'
}

export const assetFeedbackGuidance =
  '评价已有资产时先核对用户点名的版本、选区、该版实际出图用词及当前提示词。有多个可能版本就问哪张。读完原文，用一两句指出视觉风格、故事时代和作品类型的依据，引用关键短语；区分原设定、用户此次要求和你的建议，未写明的内容明确说未交代。保留角色身份、年龄范围、时代服饰和场次设定。真人电影感对应选角气质、真实皮肤、表演与摄影用光，不能据此改写年龄、职业或时代。若没有原词或剧本依据，先定位、索取原词。对“太丑”“想更美”等主观反馈，用 oxlyc_ask_user 一次问一个关键问题，给 2–4 个符合原设定且能看出差别的方向，按钮文字说明可见的变化，用户也可自定义。方向明确后给完整修订稿。只有用户要求写回才更新目标节点，明确要求出图才提交图片任务。'

export function feedbackTurnInstruction(mode: AssetFeedbackMode) {
  if (mode === 'status') return '用户在询问改动状态。只读核对目标和执行回执，分别说明已完成、未保存和仍需用户选择的部分。'
  if (mode === 'cardDraft') return '本轮只读取用户所指的正式资产卡。用 oxlyc_asset_prompt_rewrite 的 read_card 核实该卡的现有原词；按用户要求修改，在聊天中贴出新稿。禁止保存、暂存候选、修改画布节点或出图。'
  if (mode === 'cardWrite') return '用户明确要求保存到目标资产卡。先用 oxlyc_asset_prompt_rewrite 的 read_card 核对指定卡；用同一真实 assetId 和返回的 version 调用 update_card，仅修改用户指定的词。对象尚未确认时先问用户。不要修改图片或视频节点、出图或另存为批量候选。'
  if (mode === 'inspect') return '先读该资产现有提示词和该版出图用词，指出视觉风格、故事时代、作品类型各自的原文依据。区分确定、推测、未交代。仅回答用户的问题。'
  return mode === 'directions'
    ? '本轮为已有资产的审美咨询。核实目标和原设定后用 oxlyc_ask_user 提供具体方向，等待点选或自定义。此轮只读。'
    : '根据原词与用户选择或自定义描述，给出该资产的完整提示词修订稿。如果用户仅选定了目标版本，先核实原词并继续询问审美方向。此轮只读，不出图。'
}
