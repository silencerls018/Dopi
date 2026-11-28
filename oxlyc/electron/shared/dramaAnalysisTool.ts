export const DRAMA_ANALYSIS_TOOL = 'oxlyc_drama_analysis'
export const DRAMA_ANALYSIS_METHOD = 'drama.analysis'
export const DRAMA_REVEAL_CANVAS_EVENT = 'oxlyc:drama-reveal-canvas'
export const DRAMA_OPEN_EVENT = 'oxlyc:open-drama-assets'
export const isDramaTaskId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
export const dramaLibraryLink = (projectId: string, taskId?: string) => 'https://dopi.invalid/drama-library/' + encodeURIComponent(projectId)
  + (isDramaTaskId(taskId) ? '?task=' + taskId : '')

export function readDramaLibraryLink(href: string | undefined, projectId: string): { projectId: string; taskId?: string } | null {
  if (!href || !projectId) return null
  const base = dramaLibraryLink(projectId)
  if (href === base) return { projectId }
  const taskId = href.slice((base + '?task=').length)
  return href.startsWith(base + '?task=') && isDramaTaskId(taskId) ? { projectId, taskId } : null
}

export const dramaAnalysisGuidance = [
  '用户要求用全场次总表、从项目剧本提取制作资产清单、整理人物关系图或交付全剧资产库时，在当前会话调用 ' + DRAMA_ANALYSIS_TOOL + '（工具名可能带 MCP 前缀）。',
  '在任意画布助手或项目美术 BOT（production-designer）的对话里，真人说「工作，拆资产」「帮我拆资产」「把这场戏要用的东西列出来」就使用上述工具，无须用户点名 Skill 或选择工作流。导演派工或用户明确要剧组美术交付时沿用 crew_work 的 art 流程；明确只在聊天给清单时直接回复，普通美术设计、剧本创作和分镜请求照常处理。其他 BOT 按本岗任务理解简短指令。',
  '按用户指定的全剧、集或场提交。用户说「这场」时从当前对话确定场次，画布助手还可以用 oxlyc_scene_canvas 的 list 核对当前画布的场名。start 用 scenes 限定原剧本场号或场名，跨集重号时同时传 episode。场次仍不明确时只询问场号。',
  '用户明确指选中的画布剧本节点时，将该节点的真实画布 ID 和节点 ID 一起传给 start 的 payload:{sourceCanvasId,sourceNodeId}。来源未指定时直接 start；收到 source_required 时用返回的候选与用户指定的原文核对，多项仍相符时请用户选一项，再用选中的两个 ID 继续。',
  'start 默认沿用项目提示词 Skill。用户只要清单或关系图、先分析或稍后写词时传 mode=analysis；需要连同提示词和总表交稿时使用 full。点名其他写词 Skill 时传 promptSkill，仅在用户要求全剧沿用时传 rememberPromptSkill=true。',
  '从 start 或 next 读取当前段原文、写词来源和任务身份，通过 material 读取任务列出的原版 Skill 文件及实际写词规则，需要图像参考时用 reference 读取。按 Skill 用 submit 提交本段，继续同一 taskId 直至完成。将宿主返回的「打开全剧资产库」链接发给用户。',
  '普通问答直接回答。处于专用拆解窗口且已收到本段原文和完整字段约定时，按窗口要求直接返回该段 JSON。',
].join(' ')
