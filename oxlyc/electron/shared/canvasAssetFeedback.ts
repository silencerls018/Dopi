export type AssetFeedbackMode = 'directions' | 'prompt' | 'inspect'

export function isAssetFeedbackMode(mode: unknown): mode is AssetFeedbackMode {
  return mode === 'directions' || mode === 'prompt' || mode === 'inspect'
}

// Recognize conversational feedback before a model can mistake it for a paid generation task.
// Other phrasings are covered by the shared agent guidance and its asset-direction question tool.
export function assetFeedbackMode(text: string, hasAsset: boolean, answeringDirection = false): AssetFeedbackMode | undefined {
  const withoutPromptRequests = text.replace(/(?:生[成图]|出图|图片|视频)[的用]*提示词|generate (?:a |the )?prompt/gi, '提示词')
    .replace(/(?:生[成图]|画|重绘)(?:出来|过|好)?[的得]/g, '已有的')
  const noGeneration = /(?:别|不要|不用|无需|不必|暂不|先不|不想)(?:再|重新|直接|立即|给我|帮我)*\s*(?:生[成图]|出图|重画|重绘)|(?:先|只)(?:聊聊?|讨论|咨询|给.{0,6}方向|改.{0,4}提示词)|(?:don't|do not) (?:generate|render)/i.test(withoutPromptRequests)
  const explicitAction = /(?:重新|直接|立即|现在|确认|帮我|给我|再)(?:按.{1,14}?)?(?:生[成图]|出图|画一|重画|重绘)|(?:生成|画|重做)(?:一[张幅个版]|新[图版])|(?:^|[，。！\s])(?:出图|生图|重画|重绘)(?:吧|了|[！。\s]|$)|(?:写回|保存到|应用到|更新到).{0,12}(?:节点|画布|资产卡)|(?:generate|render|regenerate) (?:a |the |this |another )?(?:new )?(?:image|picture|version)/i.test(withoutPromptRequests)
  if (explicitAction && !noGeneration) return
  if (/(?:删除|排列|排版|移动|重命名|整理)(?:选中|这些|所有|这[个些张])*(?:的)?(?:节点|画布|分组)|(?:直接|请|帮我)(?:修改|更新)(?:这个|当前|选中)?节点的?提示词/.test(text) && !noGeneration) return
  if (!hasAsset && !answeringDirection) return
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
  if (mode === 'inspect') return '先读该资产现有提示词和该版出图用词，指出视觉风格、故事时代、作品类型各自的原文依据。区分确定、推测、未交代。仅回答用户的问题。'
  return mode === 'directions'
    ? '本轮为已有资产的审美咨询。核实目标和原设定后用 oxlyc_ask_user 提供具体方向，等待点选或自定义。此轮只读。'
    : '根据原词与用户选择或自定义描述，给出该资产的完整提示词修订稿。如果用户仅选定了目标版本，先核实原词并继续询问审美方向。此轮只读，不出图。'
}
