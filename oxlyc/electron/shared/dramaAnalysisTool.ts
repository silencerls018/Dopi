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
export type DramaLibraryRequest = { taskId?: string; openSkill?: boolean; openRewrite?: boolean; assetId?: string }

export function readDramaLibraryLink(href: string | undefined, projectId: string): ({ projectId: string } & DramaLibraryRequest) | null {
  if (!href || !projectId) return null
  const base = dramaLibraryLink(projectId)
  if (href === base) return { projectId }
  if (href === dramaPromptPreviewLink(projectId)) return { projectId, openRewrite: true }
  const taskId = href.slice((base + '?task=').length)
  return href.startsWith(base + '?task=') && isDramaTaskId(taskId) ? { projectId, taskId } : null
}

export const canvasBreakdownGuidance = '画布里说「拆资产」「把这场的角色、场景、道具拆出来」时，查 drama 并用 ' + DRAMA_ANALYSIS_TOOL + ' 的 start 在当前项目全剧资产库开始拆解。剧本来自聊天里的 Word 等文档时，直接在 start 传本轮附件清单里的 attachmentId。只说拆资产时省略 mode、promptSkill 和 rules。已显示写词选择卡时结束本轮等待用户回答，不复述选项、内部参数或重试过程。用户明确只想在聊天中看清单时直接回复。用户要求将拆解清单加入资产库时，查 drama，按原任务 status 的进度办理入库。保留用户已选的交付位置和留空提示词的要求，不重复提问，不用画布分组或改写提示词代替入库。'

const publicationGuidance = '画布用户明确要求把已拆好的清单正式加入全剧资产库（包括点选入库）时，沿用同一剧本的 taskId，本轮先查 status(taskId)。已收齐且为 analysis 时，核对原话和 edit 操作，直接调用 publish，顶层传同一 taskId 和 status 返回的 revision，保留空提示词和已有图片。用户已明确选择后不重复提问。只说拆解、查询进度、铺到画布或未明确入库时，不能 publish。ready 仍由用户预览确认，只有 published 才能报告已入库。项目 BOT 仅交稿。'

export const analysisContinuationGuidance = '用户要继续全剧资产分析、补交剩余场次，或接着本对话未完成的拆解说「继续」时，用 ' + DRAMA_ANALYSIS_TOOL + ' 的 status 查当前进度。优先用用户指定或本聊天回执确认的 taskId；已明确要续接资产分析但没有 ID，先列当前项目 status，按剧本、范围和进度匹配 collecting 任务，多项仍匹配就请用户选择。沿用任务保存的剧本、模式和写词 Skill。status.recovery 优先于 next；读它列出的 draftPath、sourcePath 和修订规则，在原 taskId 上修订报错分段。一般进度用 next 读取待交段与所列 material，再按原 unitId 提交。每次 submit 后核对状态，仍 collecting 就继续处理；处于 analysis、ready 或 published 时报告实际结果和资产库链接。'

export const dramaAnalysisGuidance = [
  shotBlockingScopeGuidance,
  analysisContinuationGuidance,
  publicationGuidance,
  assetPromptRewriteGuidance,
  '用户要求用全场次总表、从项目剧本提取制作资产清单、整理人物关系图或交付全剧资产库时，在当前会话调用 ' + DRAMA_ANALYSIS_TOOL + '（工具名可能带 MCP 前缀）。',
  '在任意画布助手或项目美术 BOT（production-designer）的对话里，真人说「工作，拆资产」「帮我拆资产」「把这场戏要用的东西列出来」就使用上述工具，直接从全剧资产库取得任务。向用户说明拆解结果会出现在全剧资产库。导演派工或用户明确要剧组美术交付时沿用 crew_work 的 art 流程；明确只在聊天给清单时直接回复，普通美术设计、剧本创作和分镜请求照常处理。其他 BOT 按本岗任务理解简短指令。',
  '按用户指定的全剧、集或场提交。用户说「这场」时从当前对话确定场次，画布助手还可以用 oxlyc_scene_canvas 的 list 核对当前画布的场名。start 用 scenes 限定原剧本场号或场名，跨集重号时同时传 episode。场次仍不明确时只询问场号。',
  '用户明确指选中的画布剧本节点时，将该节点的真实画布 ID 和节点 ID 一起传给 start 的 payload:{sourceCanvasId,sourceNodeId}。来源未指定时直接 start；收到 source_required 时用返回的候选与用户指定的原文核对，多项仍相符时请用户选一项，再用选中的两个 ID 继续。',
  '剧本在本次或之前发送的文档里时，start 的 attachmentId 取自本轮文档清单。收到含 attachmentId 的候选时按文件名确认，下一轮用该文件的新 attachmentId 继续。已有聊天清单、提示词而用户追问入库时，先用 status 查本项目的任务；已有对应任务就接续，否则按原附件 start，沿用已确认内容逐段 submit。在收到任务回执后给出全剧资产库核对入口，只有 published 才表示已入库。',
  '画布用户只说拆资产时，start 省略 mode、promptSkill 和 rules。明确只要清单或关系图、先分析或稍后写词时传 mode=analysis。明确要求连同提示词交付时传 mode=full，用户点名资产写词 Skill 时传 promptSkill，仅在要求全剧沿用时传 rememberPromptSkill=true。',
  '收到 writing_skill_required 后等待用户选择。已显示写词选择卡时结束本轮，不复述选项、内部参数或重试过程。仅在没有选择卡时逐行列出回执中的写词 Skill 名称和「只拆清单，暂不写词」，同名项用来源或文件名区分。收到选择后保留原来源、集和场次重试 start，选 Skill 时传其 ID 及 mode=full，选只拆清单时传 mode=analysis。',
  '从 start 或 next 读取当前段原文、写词来源和任务身份，通过 material 读取任务列出的原版 Skill 文件及实际写词规则，需要图像参考时用 reference 读取。按 Skill 用 submit 提交本段，继续同一 taskId 直至完成。向用户转达宿主的 deliveryStatus，并给出「打开全剧资产库」入口。analysis 是分析草稿，ready 是工作稿待审核入库，published 表示已正式入库。',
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
  description: botDramaAnalysisCatalog.description + ' 画布用户明确要求将分析清单入库时，先查 status(taskId)，对已收齐的 analysis 调用 publish(taskId, revision)，保留空提示词。',
  inputSchema: { ...draftSchema, properties: {
    ...draftSchema.properties,
    action: { type: 'string', enum: [...draftSchema.properties.action.enum, 'publish'] },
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
