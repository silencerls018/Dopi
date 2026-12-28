import { shotBlockingScopeGuidance } from './shotBlockingPreparationGuidance'
import { assetPromptRewriteGuidance } from './assetPromptRewriteTool'

export const DRAMA_ANALYSIS_TOOL = 'oxlyc_drama_analysis'
export const DRAMA_ANALYSIS_METHOD = 'drama.analysis'
export const DRAMA_REVEAL_CANVAS_EVENT = 'oxlyc:drama-reveal-canvas'
export const DRAMA_OPEN_EVENT = 'oxlyc:open-drama-assets'
export const isDramaTaskId = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id)
export const dramaLibraryLink = (projectId: string, taskId?: string) => 'https://dopi.invalid/drama-library/' + encodeURIComponent(projectId)
  + (isDramaTaskId(taskId) ? '?task=' + taskId : '')

export const dramaPromptPreviewLink = (projectId: string) => dramaLibraryLink(projectId) + '?panel=rewrite'
export const dramaMissingPreviewLink = (projectId: string) => dramaLibraryLink(projectId) + '?panel=missing-images'
export type DramaLibraryRequest = { taskId?: string; openSkill?: boolean; openRewrite?: boolean; openMissing?: boolean; assetId?: string }

export function readDramaLibraryLink(href: string | undefined, projectId: string): ({ projectId: string } & DramaLibraryRequest) | null {
  if (!href || !projectId) return null
  const base = dramaLibraryLink(projectId)
  if (href === base) return { projectId }
  if (href === dramaPromptPreviewLink(projectId)) return { projectId, openRewrite: true }
  if (href === dramaMissingPreviewLink(projectId)) return { projectId, openMissing: true }
  const taskId = href.slice((base + '?task=').length)
  return href.startsWith(base + '?task=') && isDramaTaskId(taskId) ? { projectId, taskId } : null
}

export const canvasBreakdownShortcut = '请拆资产，将本轮剧本的角色、场景、道具及场次关联交付到当前项目全剧资产库。'
export const canvasMaterialGuidance = '复用同一任务已读的规则。只用 material 补读缺少的资料，按文件分页。complete=true、空页或偏移不再前进时立即停止读取该文件。仅在 complete=false 且 nextOffset 大于当前 offset 时续读。'

export const canvasBreakdownGuidance = [
  '明确要求拆解时一并写词，传 mode=full。用户直接给出模板或自定义规则，包括后续手动回复时，传 rules 原文，省略 promptSkill，不改项目默认，不要求另选 Skill。仅在模板正文无法取得时请用户补充。',
  '画布用户说「拆资产」「建资产库」「把这场的角色、场景、道具拆出来」时，查 drama，按原话核对 edit 范围，用 ' + DRAMA_ANALYSIS_TOOL + ' 的 start 开始。普通拆资产省略 mode、promptSkill 和 rules，新卡提示词留空，校验完成后自动入库。不问写词 Skill、交付位置或是否建卡，不另建节点或出图。',
  '剧本文档用本轮 attachmentId。用户在拆资产指令下一行直接粘贴带场号的剧本时，直接 start，核对返回的原文，不要转抄。仅在聊天看清单时直接回复。明确只分析或不要入库时保留草稿。已有清单要求入库时沿用原任务，查 drama。',
  '只按实际回执简短报告结果，只有 published 才能说已入库。遇到待核对项，告知数量及全剧资产库入口，不重做拆解。',
].join('')

const publicationGuidance = [
  '画布拆解以最后一次 submit 或复用任务的 start 返回值为准。普通拆解追加。用户要重新扫描时重新 start，不接续旧稿。按用户原话决定整剧替换或保图替换，由程序备份后一次切换。不先删卡，不手动改场号绕过冲突。',
  '用户明确要求采用已有清单，先查本轮原任务 status(taskId)，核对 edit 操作，再用同一 taskId 和 revision 调用 publish。普通已入库任务不重复发布。选择按钮必须写明替换范围及是否保留原图。不把查询、草稿或仅铺到画布当作入库授权。ready 由用户预览确认。项目 BOT 仅交稿。',
  '只想补缺图时用 missing_images。拆解后需补缺图时先确认已入库，再转达 missingPreviewLink 和数量。已有图、候选或正在制作的跳过。链接是核对入口，到资产库确认才提交，不在画布重复生图。未匹配图说明可从备份取回。',
].join('')

export const analysisContinuationGuidance = '用户要继续全剧资产分析、补交剩余场次，或接着本对话未完成的拆解说「继续」时，用 ' + DRAMA_ANALYSIS_TOOL + ' 的 status 查当前进度。优先用用户指定或本聊天回执确认的 taskId。没有 ID 时先列当前项目 status，按剧本、范围和进度匹配 collecting 任务，多项仍匹配就请用户选择。沿用任务保存的剧本、模式和写词 Skill。status.recovery 优先于 next，读它列出的 draftPath、sourcePath 和修订规则，只修正原任务的报错分段。按原 unitId 提交，每次依据 submit 回执继续，仍 collecting 且没有当前段时再取 next。' + canvasMaterialGuidance

export const dramaAnalysisGuidance = [
  canvasBreakdownGuidance,
  shotBlockingScopeGuidance,
  analysisContinuationGuidance,
  publicationGuidance,
  assetPromptRewriteGuidance,
  '用户要求用全场次总表、从项目剧本提取制作资产清单、整理人物关系图或交付全剧资产库时，在当前会话调用 ' + DRAMA_ANALYSIS_TOOL + '（工具名可能带 MCP 前缀）。',
  '项目美术 BOT（production-designer）接到真人要求「工作，拆资产」「帮我拆资产」「把这场戏要用的东西列出来」时用上述工具交稿。导演派工或用户明确要剧组美术交付时沿用 crew_work 的 art 流程。其他 BOT 按本岗任务理解简短指令。',
  '按用户指定的全剧、集或场提交。用户说「这场」时从当前对话确定场次，画布助手还可以用 oxlyc_scene_canvas 的 list 核对当前画布的场名。start 用 scenes 限定原剧本场号或场名，跨集重号时同时传 episode。场次仍不明确时只询问场号。',
  '用户明确指选中的画布剧本节点时，将该节点的真实画布 ID 和节点 ID 一起传给 start 的 payload:{sourceCanvasId,sourceNodeId}。来源未指定时直接 start；收到 source_required 时用返回的候选与用户指定的原文核对，多项仍相符时请用户选一项，再用选中的两个 ID 继续。',
  '用户指定本次或之前发送的文档时，在本轮文档清单中按文件名匹配，直接用对应 attachmentId 开始。仅在仍有多份可能的原件时请用户选一份，下一轮用该文件的新 attachmentId 继续。已有聊天清单而用户要求入库时，先查本项目 status。已有对应任务就接续，否则按原附件 start，沿用已确认内容逐段 submit。',
  '明确只要清单或关系图、先分析或稍后写词时传 mode=analysis。明确要求连同提示词交付时传 mode=full，用户点名资产写词 Skill 时传 promptSkill，仅在要求全剧沿用时传 rememberPromptSkill=true。',
  '明确要求写词且收到 writing_skill_required 后等待用户选择。已显示写词选择卡时结束本轮，不复述选项、内部参数或重试过程。仅在没有选择卡时逐行列出回执中的写词 Skill 名称和「只拆清单，暂不写词」，同名项用来源或文件名区分。收到选择后保留原来源、集和场次重试 start，选 Skill 时传其 ID 及 mode=full，选只拆清单时传 mode=analysis。',
  '从 start 或 next 读取当前段原文、任务身份和实际规则，需要图像参考时用 reference。核对现有角色编号、标准名与别名，造型变化沿用同一角色。用 submit 提交本段，继续同一 taskId 直至完成。身份冲突保留旧卡，不靠改名、重开任务或重交整份剧本消除冲突。按 deliveryStatus 用一句话说明实际结果，有待核对项时附数量，给出回执里的全剧资产库入口。analysis 是分析草稿，ready 是待审核工作稿，published 表示已入库。',
  '普通问答直接回答。处于专用拆解窗口且已收到本段原文和完整字段约定时，按窗口要求直接返回该段 JSON。',
].join(' ')

// This is also the original flat tool definition saved by older native chats.
export const botDramaAnalysisCatalog = {
  name: DRAMA_ANALYSIS_TOOL,
  description: '用原版全场次总表 Skill 分析当前项目剧本并交稿。start 创建或复用任务，status 查看进度，next 取待写段落，material 读取任务实际绑定的 Skill 正文或规则，reference 读取指定参考图，submit 校核并保存分段工作稿。全剧默认沿用项目写词设置；明确指定本次规则时可传 promptSkill 或 rules。按 taskId 和 unitId 接续。成稿后向用户转达 deliveryStatus：ready 待审核入库，published 已正式入库。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
    action: { type: 'string', enum: ['start', 'status', 'next', 'material', 'reference', 'submit'] },
    scenes: { type: 'array', items: { type: 'string' }, description: '可选的场次编号或完整场名' },
    episode: { type: 'string' }, mode: { type: 'string', enum: ['full', 'analysis'], description: '默认 full 连同资产提示词和 HTML 交稿；用户只要关系、先分析或稍后写词时选 analysis。' },
    promptSkill: { type: 'string', description: '本次提示词 Skill 名或已安装 ID，空字符串使用总表规则' },
    rememberPromptSkill: { type: 'boolean', description: '用户明确要求后续全剧沿用时设置' },
    rules: { type: 'string', description: '用户本次手填的写词规则' },
    taskId: { type: 'string' }, unitId: { type: 'string' },
    path: { type: 'string', description: 'material 使用任务返回的资源名' }, offset: { type: 'integer', minimum: 0 },
    attachmentId: { type: 'string' }, payload: { type: 'object', additionalProperties: true },
  } },
} as const

const draftSchema = botDramaAnalysisCatalog.inputSchema
export const dramaAnalysisTool = {
  name: DRAMA_ANALYSIS_TOOL,
  description: botDramaAnalysisCatalog.description + ' 重新扫描用 start，现有清单先查 status(taskId) 再 publish(taskId, revision)。替换及保图按用户原话执行。missing_images 只预览缺图与补图入口。',
  inputSchema: { ...draftSchema, properties: {
    ...draftSchema.properties,
    action: { type: 'string', enum: [...draftSchema.properties.action.enum, 'publish', 'missing_images'] },
    revision: { type: 'integer', minimum: 1, description: 'publish 必填，取本轮 status(taskId) 返回的该任务版本。' },
  } },
  method: DRAMA_ANALYSIS_METHOD,
  build: (args: Record<string, unknown>) => {
    if (args.action === 'publish') {
      if (!isDramaTaskId(args.taskId) || typeof args.revision !== 'number' || !Number.isSafeInteger(args.revision) || args.revision < 1)
        throw new Error('入库需要本轮 status 返回的 taskId 和正整数 revision。')
      if (Object.keys(args).some(key => !['action', 'taskId', 'revision', 'projectId'].includes(key)))
        throw new Error('入库只使用已保存的拆解清单，请仅提交 action、taskId 和 revision。')
      return args
    }
    if (args.action !== 'start' || args.payload === undefined) return args
    if (args.attachmentId !== undefined) throw new Error('请选择一种剧本来源：聊天附件或画布文字节点。')
    // Reuse the existing payload field so assistants can resume chats with their saved tool schema.
    const { payload, ...options } = args
    const source = payload as { sourceCanvasId?: unknown; sourceNodeId?: unknown } | null
    if (typeof source?.sourceCanvasId !== 'string' || !source.sourceCanvasId.trim()
      || typeof source?.sourceNodeId !== 'string' || !source.sourceNodeId.trim()) {
      throw new Error('选择画布剧本需要同时提供 sourceCanvasId 和 sourceNodeId')
    }
    return { ...options, sourceCanvasId: source.sourceCanvasId, sourceNodeId: source.sourceNodeId }
  },
} as const
