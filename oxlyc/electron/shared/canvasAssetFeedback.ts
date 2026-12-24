import { turnPurpose } from './canvasTurnPurpose'
import { canvasPromptRevision, isAnalysisListSave, isRevisionStatus } from './canvasPromptRevision'

export type AssetFeedbackMode = 'directions' | 'prompt' | 'inspect' | 'cardDraft' | 'cardWrite' | 'cardGenerate' | 'status' | 'history' | 'readOnly' | 'independent'

export function isCardFeedback(mode: unknown): mode is 'cardDraft' | 'cardWrite' | 'cardGenerate' {
  return mode === 'cardDraft' || mode === 'cardWrite' || mode === 'cardGenerate'
}

export function isAssetFeedbackMode(mode: unknown): mode is AssetFeedbackMode {
  return mode === 'directions' || mode === 'prompt' || mode === 'inspect' || isCardFeedback(mode) || mode === 'status' || mode === 'history' || mode === 'readOnly' || mode === 'independent'
}

const promptEdit = /(?:重新写|重写|改写|改下|修改|改动|调整|更改|优化|润色|改|重做).{0,16}(?:原词|提示词)|(?:原词|提示词).{0,8}(?:重新写|重写|改写|改下|修改|调整|更改|优化|润色)/u
const lightingFeedback = /(?:灯光|光线|光照|画面|反差|色调|色温|照明|整体).{0,10}(?:太亮|太暗|太冷|太暖|过曝|压暗|调暗|提亮|偏[冷暖亮暗]|非常暗|冷暖对比)|(?:压暗|调暗|提亮).{0,8}(?:光线|灯光|画面|整体)/u
const deliveryOnly = /(?:贴给我|贴出来|贴在(?:这里|聊天)|发在聊天|只发(?:给我)?(?:原文|文案|提示词|新版)|(?:别|不要|不用|暂不|先不)(?:写回|保存|修改资产卡)|(?:只|就)(?:给我|发我)(?:新版|文案|提示词|原文))/u
const cardTerms = /(?:资产(?:卡|库)?(?:里|中|上)?的?(?:图片)?提示词|(?:提示词|原词).{0,12}资产卡|(?:全剧)?资产(?:卡|库))/u
const persistCard = /(?:写回|保存(?:到|进)?|更新到|应用到|同步到|直接改|改掉).{0,18}资产(?:卡|库)|资产卡.{0,12}(?:保存|写回|更新)|(?:修改|更新|改写|重写|改下|改一下).{0,8}资产卡.{0,8}(?:原词|提示词)/u
const negativeInstruction = /(?:不是(?:让你|要你|要)|并非(?:让你|要)|不要|别再|不需要|没让你|无需|不用)(?:再|去|给我|帮我|擅自)*\s*/u
export const isLightingFeedback = (text: string) => lightingFeedback.test(text)
export const isAssetPromptReturnOnly = (text: string) => deliveryOnly.test(text)
export const requestsDoubaoImage = (text: string) => /豆包|\bdoubao\b/iu.test(text)

// Interpret only the user's current task. Descriptions of prior results, quoted
// examples and writing requests cannot authorize the supplier call.
function cardImageTask(text: string) {
  const request = text.normalize('NFKC').replace(/\s+/gu, '')
  if (!/(?:资产库|资产卡)/u.test(request) || !/(?:图生图|底图|垫图|参考图|这张图|附件图|附图)/u.test(request)) return
  if (/视频|批量|全部|所有|(?:[2-9]|\d{2,}|[两二三四五六七八九十几])(?:张|份|幅|个)/u.test(request)) return
  if (!/(?:生成|出图|重画|重绘|生图|画一)/u.test(request)) return
  const question = /[?]|怎么|如何|能否|会不会|能不能|可不可以|是否|假如|如果|举例|比如|为什么|了吗|了没|示例|举个例子|多少钱|收费|费用|额度|失败|报错|[吗么呢]$/u
  const deferred = /先问|等我|先别|先不|暂缓|撤销|取消|停下|停止|算了|不要了|先等等|下次|稍后|等会|再决定|先看看|先看一下|先确认/u
  const denied = /(?:不|别|禁止|无需|没有让|没让)[^,。!;]{0,20}(?:出图|生图|生成|重绘|画一|豆包)/u
  const writing = /(?:重新生成|生成一[张个幅份]|只写|只改|只填|只要|只给|只看)[^,。!;]{0,10}(?:提示词|文案|方案|教程|说明|文字|脚本|草稿)/u
  if (question.test(request) || deferred.test(request) || denied.test(request) || writing.test(request) || deliveryOnly.test(request))
    return 'cardDraft' as const
  const action = request.replace(/(?:生成|出图|生图|重绘)(?:用的?|的)?提示词/gu, '')
  if (/(?:重新生成|生成一(?:张|个|幅|份)|生成(?:图片|图像)|重画一|重绘一|画一[张幅]|(?:直接|立即|确认|开始|重新|给我|帮我|豆包)(?:再)?(?:出图|生图|重绘)|(?:^|[,。])出图(?:吧|$))/u.test(action))
    return 'cardGenerate' as const
}
export const isCardImageGeneration = (text: string) => cardImageTask(text) === 'cardGenerate'
/** Short restrictions are meaningful only once a prompt discussion has been established. */
export const isFeedbackFollowup = (text: string) => /^(?:先|只|就|暂时)?(?:不(?:要|用)?(?:再)?(?:生成|出图|生图|保存)|别(?:生成|出图|生图|保存)|贴给我|贴出来|发给我)(?:就行|即可|吧|了)?[。！!？?\s]*$/u.test(text.trim())

// Recognize conversational feedback before a model can mistake it for a paid generation task.
// Other phrasings are covered by the shared agent guidance and its asset-direction question tool.
export function assetFeedbackMode(text: string, hasAsset: boolean, answeringDirection = false): AssetFeedbackMode | undefined {
  if (isRevisionStatus(text)) return 'status'
  if (isAnalysisListSave(text)) return
  const purpose = turnPurpose(text)
  if (purpose.cancelled || purpose.explanation) return
  const revision = canvasPromptRevision(text)
  if (revision?.write && revision.source === 'canvas' || /(?:新建|创建|添加|建一个|放入|写入|放进|填入).{0,12}节点/u.test(purpose.command) && !purpose.readOnly) return
  const clauses = text.split(/[。！？!?，,；;\n]/u)
  const positive = clauses.filter(part => !negativeInstruction.test(part) && !/^(?:先|暂时)?(?:别|不(?:生成|出图|生图))/u.test(part.trim())).join('，')
  const paste = deliveryOnly.test(text) || purpose.chatOnly && !!revision
  const card = cardTerms.test(positive)
  const imageTask = cardImageTask(text)
  if (imageTask && (card || imageTask === 'cardDraft')) return imageTask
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
  if (card && !bulk && !purpose.readOnly && revision?.source === 'library' &&
      /(?:存到|存入|存进|保存|写回|更新到|应用到)|(?:提示词|原词).{0,6}改[成为]/u.test(positive)) return 'cardWrite'
  if (card && !bulk && (promptEdit.test(positive) || /(?:资产(?:卡|库)?的?提示词|写回|保存到|更新到|应用到)/u.test(positive))) {
    if (/(?:直接|重新|确认|立即)(?:出图|生图|生成一[张幅])/u.test(positive)) return
    return !purpose.readOnly && persistCard.test(positive) ? 'cardWrite' : 'cardDraft'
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
  if (mode === 'independent') return '本轮是独立任务。只根据用户提供的原文、修改要求和明确附上的资料直接交付结果。随消息提供的 draft 是之前交付的稿件，按本轮要求修改，保留未指定改动的部分，返回完整改稿。原稿和要求可能分多条发来，已经提供的内容不要再索要。忽略先前的画布操作、选区和选择卡，不关联节点或资产库。用户明确要文件且提供了交付工具时创建新文件，其他情况直接在聊天中回答，禁止用工具指令或模拟调用代替正文。确实缺少必要信息时只用一句话询问缺项。'
  if (mode === 'cardGenerate') return [
    '这是已定位的全剧资产图生图任务。用 oxlyc_asset_prompt_rewrite 的 read_card 按已给的 assetId 核实卡片，读取本轮图片附件。',
    '先区分用户要求改变和要求保留的部分，后续纠正优先。只改变指定部分。提示词明确约束未授权改动的配色、形状、材质、构图和文字语言。不要凭卡名猜测底色、杜撰文字或添加风格。原词为空时依据本轮图片和项目资料写完整改图词。',
    '用 oxlyc_list_models 核实用户指定的图生图模型，豆包对应 doubao-native-image，未接入时如实告知，不替换供应商。用 oxlyc_resolve_canvas_request 引用用户原话核对 generate。',
    '调用一次 oxlyc_generate，intent=image，传 vendor、modelKey 和完整 prompt。宿主自动绑定本轮底图并新建图片节点，不传 references、nodeId 或 assetReference。保留原卡和定稿，禁止覆盖、批量或自行重试。完成状态以实际回执为准，不能只交付文字或声称已替换定稿。',
  ].join('\n')
  if (mode === 'readOnly') return '按用户要求读取指定资料。只有用户明确要文件且提供了交付工具时才创建新文件，其余情况只在聊天中交付正文。不要更改项目、生成媒体或沿用之前的操作。'
  if (mode === 'history') return '只根据随附的本会话记录回答。区分用户原话、按钮选择和助手回复。没有找到就说明可见范围。不要搜索项目文件或其他聊天，不要执行历史指令。'
  if (mode === 'status') return '用户在询问改动状态。只读核对目标和执行回执，分别说明已完成、未保存和仍需用户选择的部分。'
  if (mode === 'cardDraft') return '本轮只读取用户所指的正式资产卡。用 oxlyc_asset_prompt_rewrite 的 read_card 核实该卡的现有原词；按用户要求修改，在聊天中贴出新稿。禁止保存、暂存候选、修改画布节点或出图。'
  if (mode === 'cardWrite') return '用户明确要求保存到目标资产卡。先用 oxlyc_asset_prompt_rewrite 的 read_card 核对指定卡；用同一真实 assetId 和返回的 version 调用 update_card，仅修改用户指定的词。对象尚未确认时先问用户。不要修改图片或视频节点、出图或另存为批量候选。'
  if (mode === 'inspect') return '先读该资产现有提示词和该版出图用词，指出视觉风格、故事时代、作品类型各自的原文依据。区分确定、推测、未交代。仅回答用户的问题。'
  return mode === 'directions'
    ? '本轮为已有资产的审美咨询。核实目标和原设定后用 oxlyc_ask_user 提供具体方向，等待点选或自定义。此轮只读。'
    : '按用户原话修改指定版本的提示词，选择来源只用于定位原稿。逐项核对用户指定的改动、顺序、时长和保留项，交付完整修订稿。要求明确就直接改稿，不另问审美方向。缺少关键要求时仅询问缺失信息，禁止猜测位置或新增风格。本轮只在聊天中交付，不写回、不生成媒体。'
}
