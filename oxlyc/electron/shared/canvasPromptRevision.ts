import { turnPurpose } from './canvasTurnPurpose'

export type PromptSource = 'library' | 'canvas' | 'chat'

export const isRevisionStatus = (text: string) => /^(?:你)?(?:已经)?(?:改(?:好|完|进去)?了[吗么没]?|(?:填进去|写进去|写回|保存|加进去)了(?:吗|么|没(?:有)?)|(?:为啥|为什么|怎么)(?:还)?(?:没|没有|不)(?:改|加|写回|填进去))[？?！!。 ]*$/u.test(text.trim())

/** The same named subject can occur on an asset card and in several shot prompts. */
export function revisionSubject(text: string) {
  const subject = /(?:^|[，,。！!：:「“])(?:按照|参考|根据|请|把|这个|这张|那个|我觉得|感觉)*([^，,。！!？?：:「」“”]{2,36}?)(?:」|”)?的(?:灯光|照明|光线|色温|色调|亮度|构图|背景|资产提示词|提示词)/u.exec(text)?.[1].trim()
  return subject && !/^(?:我|你|这|那|当前|现有|原来|已有|资产卡|画面|整体|选中|所选)/u.test(subject) ? subject : undefined
}

// Only classify affirmative instructions outside quotations, pasted content and reported speech.
// Keep the original text for title lookup, replacement strings and the request sent to the model.
export function revisionCommand(command: string) {
  return command.split('，')
    .map(part => part.trim().replace(/^(?:我说的(?:是)?|我(?:是)?(?:想|要)|请你?)/u, ''))
    .filter(part => !/^(?:我)?(?:不是|并非|不必|不(?:再|生成|生图|出图|画|重绘|渲染|许|准)|别|先[不别]|暂[不别]|don't|do not)/iu.test(part))
    .filter(part => !/(?:不是(?:让你|要)|并非(?:让你|要)|不要|别再|不需要|没有?让你|无需|不用)/u.test(part))
    .filter(part => !/^(?:当|每次|上次|刚才|之前)(?:我|你|助手|系统).*(?:的时候|时|过了|出错|失败|总是|都)/u.test(part))
    .filter(part => !/(?:提示词|原词)(?:这个|那个|的)?(?:按钮|选项|菜单|功能|入口)/u.test(part))
    .join('，')
}

export function promptSource(text: string): PromptSource | undefined {
  return sourceOf(revisionCommand(turnPurpose(text).command), text)
}

function sourceOf(request: string, text: string): PromptSource | undefined {
  if (/(?:我(?:贴|发|提供)的|下面|以下|这段|附件(?:里|中)?的?)(?:原文|原词|文字|提示词)|我来(?:粘?贴|提供)原词/u.test(request)
      || /[\x60]{3}[^\n]*\n[\s\S]*[\x60]{3}/u.test(text)) return 'chat'
  const library = /全剧资产|资产库|资产卡|(?:角色|人物|场景|道具)资产|资产(?:的)?(?:原词|提示词)/u.test(request)
  const canvas = /节点|选中|所选|(?:视频|镜头|图片|画布|选中)(?:节点|的?提示词)|(?:这个|该|选中的?|当前)节点|节点(?:里|上|的)?(?:原词|提示词)/u.test(request)
  if (library !== canvas) return library ? 'library' : 'canvas'
}

/** Saving a breakdown is a project action even when the user has an image selected. */
export function isAnalysisListSave(text: string) {
  if (!text.includes('保存')) return false
  return revisionCommand(turnPurpose(text).command).normalize('NFKC').split(/[,。!;]/u).some(clause => {
    const request = clause.replace(/\s+/gu, '')
    if (/提示词|原词|prompt|写回|文案/iu.test(request)) return false
    const list = /清单|分析草稿|拆解结果|(?:这批|这些|所有|全部|\d+[个项张件名]?)(?:角色|场景|人物|道具|资产)/u
    return list.test(request) && /保存(?:这份|这批)?(?:拆解|资产)?(?:清单|结果)?到(?:全剧)?资产库/u.test(request)
  })
}

/** Recognise revisions separately from creating nodes, running a breakdown or explicitly rendering media. */
export function canvasPromptRevision(text: string) {
  if (isAnalysisListSave(text)) return
  const purpose = turnPurpose(text)
  if (purpose.explanation || purpose.cancelled) return
  const request = revisionCommand(purpose.command)
  if (/(?:拆解?|提取)(?:一下|出)?(?:全剧|剧本|这场|本场)?(?:里|中)?的?资产/u.test(request)) return
  const media = request.replace(/(?:生图|出图|生成(?:图片?|视频)?|画图)(?:用的?|的)?提示词/gu, '提示词')
  if (/(?:出图|生图|重绘|重画|渲染|生成(?:一[张个段版幅]|新[图版]|图像|图片?|视频|成片))|(?:创建|新建|建立|添加|串联|分发).{0,12}节点|(?:generate|render|regenerate)\s+(?:an? |the )?(?:image|video|picture)/iu.test(media)) return
  const edit = /(?:重(?:新)?写|改写|改[下好]?|修改|调整|润色|优化|重做|更新|翻译|写回|保存|贴给我).{0,26}(?:提示词|原词|prompt)|(?:提示词|原词|prompt).{0,22}(?:重(?:新)?写|改写|改(?:下|一下|成|为)|修改|更新|翻译|调整|润色|优化|写回|贴给我)|(?:rewrite|revise|edit)\s+(?:(?:the|this|that|my)\s+)?prompt/iu.test(request)
  const lighting = /(?:灯光|光线|照明|曝光|亮度|画面).{0,12}(?:太亮|过亮|太暗|过暗|太平|压暗|调暗|提亮)|(?:压暗|调暗|提亮).{0,10}(?:画面|灯光|光线|背景|整体)/u.test(request)
  const source = sourceOf(request, text)
  if (!edit && !lighting && !(source && /(?:我说的是|我指的是).{0,18}(?:提示词|原词)/u.test(text))) return
  const draft = purpose.readOnly || /(?:贴给我|发给我|给我看|先看看|在聊天|只给.{0,5}(?:词|文字)|不(?:要|用|必)?(?:改动|写回|保存)|别(?:写回|保存))/u.test(text)
  const write = !draft && (/(?:写回|保存到|应用到|更新到|改到)/u.test(request)
    || source === 'library' && /全剧资产|资产库/u.test(request) && edit
    || source === 'canvas' && edit && /(?:修改|改动|更改|更新|替换|改写|改一下|改下).{0,22}(?:节点|选中|所选)|(?:节点|选中|所选).{0,25}(?:改成|改为|修改为|更新为|换成|替换|保存|写入)|(?:修改|更新|保存|写入).{0,8}(?:提示词|原词)/u.test(request))
  return { source, write }
}
