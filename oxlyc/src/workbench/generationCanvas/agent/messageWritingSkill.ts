import type { NativeCanvasSkill } from '../../../../electron/shared/nativeCanvas'

type RecentMessage = { role: string; content: string; canvasActivity?: readonly { toolName: string }[] }

export function canvasSkillName(skill: Pick<NativeCanvasSkill, 'name' | 'displayName'>) {
  return skill.displayName || skill.name
}

// Only an imperative to author a prompt can authorize a package by its exact picker name.
// A follow-up about library cards is handled by the project's asset-writing tool instead.
const assetScope = /资产库|素材库|资产卡|库中资产|入库资产|已入库|全剧资产|全场次总表/u
const writingRequest = /^(?:(?:请|麻烦)(?:你)?\s*)?(?:帮我\s*)?(?:使用|调用|用|按照|按)\s*/u
const writingAction = /^\s*(?:这个\s*)?(?:(?:skill|技能)\s*)?(?:帮我\s*|给我\s*|为我\s*)?(?:编写|撰写|写|创作)\s*(?:(?:一个|一条|一段|一份)\s*)?(?:(?:图像|图片|视频|生图|画面|镜头|分镜)\s*)?提示词(?:[。！!]?|\s*(?:[：:]|[，,]\s*(?:主题|内容|描述|表现))\s*\S[\s\S]*)$/iu

export function messageWritingSkill(
  text: string, skills: readonly NativeCanvasSkill[], picked: string, history: readonly RecentMessage[],
) {
  if (picked) return skills.find(skill => skill.id === picked)
  const request = text.trim()
  const prefix = writingRequest.exec(request)
  if (!prefix || assetScope.test(request) || /[?？]|(?:吗|么|呢)[。！!]?$/u.test(request)) return
  if (history.slice(-2).some(message => assetScope.test(message.content) ||
    message.canvasActivity?.some(activity => ['oxlyc_asset_prompt_rewrite', 'oxlyc_drama_analysis'].includes(activity.toolName)))) return
  const rest = request.slice(prefix[0].length)
  const matches = skills.filter(skill => {
    if (skill.source !== 'user') return false
    return [skill.name, skill.displayName].some(label => label?.trim() &&
      [label, '“' + label + '”', '「' + label + '」', '`' + label + '`', '"' + label + '"']
        .some(name => rest.startsWith(name) && writingAction.test(rest.slice(name.length))))
  })
  return matches.length === 1 ? matches[0] : undefined
}
