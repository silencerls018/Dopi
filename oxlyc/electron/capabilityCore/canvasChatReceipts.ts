import { analysisOnlyOption, sanitizeCanvasChatQuestion, sanitizeCanvasChatReferences, writingSkillReply, type CanvasChatActivity, type CanvasChatQuestion, type CanvasChatReference } from '../shared/canvasChat'
import { CANVAS_CREATIVE_SKILLS, CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { WORKSPACE_METHOD, WORKSPACE_TOOL } from '../shared/canvasWorkspace'
import { isCanvasArchiveName, CANVAS_PROCESS_VIDEO_METHOD, CANVAS_PROCESS_VIDEO_TOOL, isCanvasVideoFileName, CANVAS_DELIVER_FILE_METHOD, CANVAS_DELIVER_FILE_TOOL, CANVAS_FILE_PREFIX, isCanvasDeliveryFileName } from '../shared/assistantFiles'
import { DRAMA_ANALYSIS_METHOD, DRAMA_ANALYSIS_TOOL, dramaMissingPreviewLink, isDramaTaskId } from '../shared/dramaAnalysisTool'
import { analysisDeliveryStatus } from '../shared/drama/projectAnalysis'
import { ASSET_PROMPT_REWRITE_METHOD, ASSET_PROMPT_REWRITE_TOOL } from '../shared/assetPromptRewriteTool'
import { type CanvasOperationRejected, readCanvasOperationRejection } from '../shared/canvasOperationRejected'
import { PendingFileError, saveFailure } from './workspace/pendingFiles'
import { ORGANIZE_CANVAS_TOOL } from '../shared/organizeCanvasTool'
import { canvasMutationReceipt } from './canvasChatReceiptsMutation'
import { FIND_CANVAS_NODES_TOOL } from '../shared/findCanvasNodesTool'
import { VIDEO_ASSET_CATALOG_METHOD, VIDEO_ASSET_CATALOG_TOOL } from '../shared/videoAssetCatalogTool'
import { CANVAS_INTENT_METHOD, CANVAS_INTENT_TOOL } from '../shared/canvasRequestIntent'
import { isCanvasAttachmentResult } from './canvasAttachmentResult'
import { generationPointer } from '../shared/canvasGenerationFollowup'
import { readPromptReceipts } from '../shared/drama/promptReceipt'

type Scope = { projectId: string; canvasId: string }
type Row = Record<string, unknown>
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : []
const values = (value: unknown): unknown[] => Array.isArray(value) ? value : []

export function canvasWritingOptions(choices: Row[], breakdown: boolean, savedId?: unknown, textOnly = false) {
  const names = choices.map(choice => String(choice.displayName || choice.name).replace(/\s+/gu, ' ').trim().slice(0, 400))
  const reserved = new Set(names)
  if (breakdown) reserved.add(analysisOnlyOption.label)
  const duplicates = new Set<string>(), seen = new Set<string>()
  if (breakdown) seen.add(analysisOnlyOption.label)
  for (const name of names) {
    if (seen.has(name)) duplicates.add(name)
    seen.add(name)
  }
  const sequence = new Map<string, number>()
  const options: CanvasChatQuestion['options'] = choices.map((choice, index) => {
    const id = String(choice.id)
    const name = names[index]
    const fileName = typeof choice.fileName === 'string' ? choice.fileName.split(/[\\/]/u).at(-1) : undefined
    const source = !id ? '总表' : choice.source === '写词目录' || fileName ? '写词目录' : '画布技能库'
    let label = name
    if (duplicates.has(name)) {
      let number = sequence.get(name) ?? 0
      do { label = name + ' · ' + ++number } while (reserved.has(label))
      sequence.set(name, number)
      if (textOnly) label = (index + 1) + '. ' + name + ' · ' + (fileName || source)
    }
    if (textOnly && id === savedId) label += '（项目已选）'
    return { id: 'writer-' + index, label, value: writingSkillReply(id), source, ...(fileName && { fileName }),
      ...(typeof choice.description === 'string' && { description: choice.description }),
      ...(id === savedId && { projectDefault: true as const }) }
  })
  if (breakdown) options.push(analysisOnlyOption)
  return options
}

const names: Record<string, [string, string]> = {
  [CANVAS_INTENT_METHOD]: [CANVAS_INTENT_TOOL, '核对操作范围'],
  'scene.blocking': ['oxlyc_scene_blocking', '逐场人物站位'],
  [DRAMA_ANALYSIS_METHOD]: [DRAMA_ANALYSIS_TOOL, '全剧资产分析'],
  [ASSET_PROMPT_REWRITE_METHOD]: [ASSET_PROMPT_REWRITE_TOOL, '改写已有资产提示词'],
  'models.list': ['oxlyc_list_models', '查询可用模型'],
  'canvas.read': ['oxlyc_read_canvas', '读取画布'],
  [VIDEO_ASSET_CATALOG_METHOD]: [VIDEO_ASSET_CATALOG_TOOL, '核对视频引用的项目资产'],
  'canvas.scene': ['oxlyc_scene_canvas', '管理子项目画布'],
  'canvas.deleteSubprojects': ['oxlyc_delete_subprojects', '批量删除子项目'],
  'canvas.skill': [CANVAS_CREATIVE_SKILL_TOOL, '读取专业技能'],
  'canvas.attachment': [CANVAS_CHAT_ATTACHMENT_TOOL, '读取聊天附件'],
  [WORKSPACE_METHOD]: [WORKSPACE_TOOL, '处理工作区文件'],
  [CANVAS_PROCESS_VIDEO_METHOD]: [CANVAS_PROCESS_VIDEO_TOOL, '处理视频'],
  [CANVAS_DELIVER_FILE_METHOD]: [CANVAS_DELIVER_FILE_TOOL, '生成文件'],
  'canvas.installSkill': ['oxlyc_install_canvas_skill', '安装 Skill'],
  'canvas.ask': ['oxlyc_ask_user', '等待你的选择'],
  'canvas.addNodes': ['oxlyc_add_nodes', '创建画布节点'],
  'canvas.addAssetGroups': ['oxlyc_create_asset_groups', '整理资产分组'],
  'canvas.connect': ['oxlyc_connect_nodes', '连接画布节点'],
  'canvas.setPrompt': ['oxlyc_set_node_prompt', '更新节点内容'],
  'canvas.deleteNodes': ['oxlyc_delete_nodes', '删除画布节点'],
  'canvas.edit': ['oxlyc_edit_canvas', '编辑画布'],
  'canvas.control': ['oxlyc_canvas_control', '调整画布'],
  generate: ['oxlyc_generate', '生成素材'],
  'generation.task': ['oxlyc_generation_task', '查询原生成任务'],
}

export function canvasChatOperation(method: string, params: Row): Pick<CanvasChatActivity, 'toolName' | 'label'> {
  const [toolName, fallback] = names[method] || [method, '操作画布']
  if (params.dryRun === true && (method === 'canvas.edit' || method === 'canvas.deleteNodes'))
    return { toolName, label: method === 'canvas.edit' ? '预览画布修改' : '预览删除影响' }
  if (method === 'generation.task' && params.action === 'deliver') return { toolName, label: '补交已生成的结果' }
  if (method === 'generation.task' && params.action === 'check') return { toolName, label: '找回原任务结果' }
  const action = row(params.request).action
  if (method === WORKSPACE_METHOD) {
    const labels: Record<string, string> = {
      list: '查看临时草稿', import: '导入工作副本', write: '写入临时草稿', read: '读取临时草稿',
      run: '处理工作区数据', move: '移动临时草稿', remove: '移除临时草稿', export: '导出文件到项目',
    }
    if (typeof action === 'string' && Object.hasOwn(labels, action)) return { toolName, label: labels[action] }
  }
  if (method === 'canvas.control') {
    if (params.action === 'switch_category') return { toolName, label: '切换画布分类' }
    if (params.action === 'list_categories') return { toolName, label: '读取画布分类' }
    if (params.action === 'select') return { toolName, label: '选择画布节点' }
    if (params.action === 'get_view') return { toolName, label: '查看画布视野' }
    if (params.action === 'fit_view' || params.action === 'set_view') return { toolName, label: '调整画布视野' }
  }
  if (method === 'scene.blocking') {
    if (action === 'list') return { toolName, label: '查询站位场次' }
    if (action === 'read') return { toolName, label: '读取场次站位' }
    if (action === 'save') return { toolName, label: '保存场次站位' }
    if (action === 'place') return { toolName, label: '放置场次站位图节点' }
  }
  if (method === 'canvas.scene') {
    if (action === 'list') return { toolName, label: '查询子项目画布' }
    if (action === 'place' && rows(row(params.request).drafts).some(draft => draft.blockingForVideoNodeId)) return { toolName, label: '放置逐镜站位图节点' }
    if (action === 'place') return { toolName, label: '放置子项目画布节点' }
  }
  if (method === 'canvas.read' && params.titleSearch) return { toolName: FIND_CANVAS_NODES_TOOL, label: '按名称查找画布节点' }
  if (method === DRAMA_ANALYSIS_METHOD) {
    if (params.action === 'start') return { toolName, label: '启动剧本资产拆解' }
    if (params.action === 'publish') return { toolName, label: '将拆解清单加入全剧资产库' }
    if (params.action === 'missing_images') return { toolName, label: '核对全剧资产缺图' }
    if (params.action === 'status') return { toolName, label: '查询拆解进度' }
    if (params.action === 'next') return { toolName, label: '读取待拆分段' }
    if (params.action === 'material') {
      const repair = typeof params.path === 'string' && /^repair\/unit-\d+\/(draft\.json|source\.txt)$/u.exec(params.path)
      if (repair) return { toolName, label: repair[1] === 'draft.json' ? '读取已保存的分段稿' : '核对分段剧本原文' }
      return { toolName, label: '读取拆解规则与资料' }
    }
    if (params.action === 'submit') return { toolName, label: Object.hasOwn(row(params.payload), 'repairRevision')
      ? '提交分段修订稿' : '提交分段工作稿' }
  }
  if (method === ASSET_PROMPT_REWRITE_METHOD) {
    if (params.action === 'read_card' && params.promptView) return { toolName,
      label: params.promptView === 'candidate' ? '核对待审核候选原文' : '核对已保存的写词成品' }
    if (params.action === 'read_card') return { toolName, label: '核对指定资产卡的当前提示词' }
    if (params.action === 'update_card') return { toolName, label: '修改指定资产卡的提示词' }
    if (params.action === 'read') return { toolName, label: '读取待写词的资产' }
    if (params.action === 'material') return { toolName, label: '读取资产写词规则' }
    if (params.action === 'submit') return { toolName, label: '保存提示词候选' }
  }
  if (method === 'canvas.skill') {
    const skill = CANVAS_CREATIVE_SKILLS.find(entry => entry.name === params.name)
    return { toolName, label: skill ? `${fallback}：${skill.title}` : fallback }
  }
  const operations = rows(params.operations), kinds = new Set(operations.map(op => op.type))
  if (method === 'canvas.edit' && operations.length === 1 && operations[0].type === 'organize_by_category') {
    return { toolName: ORGANIZE_CANVAS_TOOL, label: operations[0].mode === 'flow' ? '按制作流程整理画布' : '按类型整理画布' }
  }
  const label = method === 'canvas.edit' && kinds.size === 1
    ? ({ group: '整理画布分组', rename_group: '重命名分组', ungroup: '解除分组', layout: '排列画布节点', duplicate: '复制画布节点', update: '更新画布节点', disconnect: '断开节点连线' } as Record<string, string>)[String(operations[0].type)] || fallback
    : method === 'canvas.control'
      ? ({ undo: '撤销画布操作', redo: '重做画布操作', select: '选择画布节点' } as Record<string, string>)[String(params.action)] || fallback
      : fallback
  return { toolName, label }
}

// The local reader embeds the failure in its first metadata block. Never display that block or file contents.
function attachmentReceiptError(result: Row): unknown {
  if (!isCanvasAttachmentResult(result)) return result.error
  const header = result.content[0]
  if (header?.type !== 'text') return
  try { return row(JSON.parse(header.text)).error } catch { return undefined }
}

function attachmentFailureMessage(reason: unknown): string {
  const { code } = row(reason)
  const message = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : ''
  if (code === 'ENOENT' || code === 'ENOTDIR') return '找不到附件文件，请重新附加。'
  if (code === 'EACCES' || code === 'EPERM') return '无法访问附件，请检查文件权限后重新附加。'
  if (message.startsWith('不支持旧版 .doc')) return '不支持旧版 DOC 文件，请另存为 DOCX 或 PDF 后重新附加。'
  if (message.startsWith('无法提取文本')) return '无法提取文字。请检查文档是否加密或损坏，或转换为 DOCX 或文本版 PDF。'
  if (message.includes('只支持文本，不能把图片') || message.includes('不支持传递图片或视频帧')) return '当前连接只支持文本，请切换到支持图片的连接后重试。'
  if (message.startsWith('图片格式无法解码')) return '无法读取图片，请转为 PNG、JPEG 或 WebP 后重新附加。'
  if (message === '文件未识别为可读取的视频' || message.startsWith('视频抽帧失败')) return '无法读取视频画面，请检查视频格式和文件是否完整。'
  if (message.startsWith('压缩包中没有这个文件')) return '压缩包内找不到目标文件，请从压缩包的文件列表中重新选择。'
  if (message.startsWith('压缩包已加密')) return '压缩包已加密，请解压后重新附加文件。'
  if (message.includes('超过') && /读取上限|大小上限|限制/u.test(message)) return '附件超出读取上限，请缩小或拆分文件后重新附加。'
  if (message.startsWith('附件读取超时')) return '附件读取超时，请减少读取范围或拆分文件后重试。'
  return '附件读取失败，请检查文件后重新附加。'
}

/** Keep protocol repair instructions in the tool result, out of the chat notice. */
export function canvasRejectionMessage({ reason, message }: CanvasOperationRejected): string {
  switch (reason) {
    case 'quote_required':
    case 'review_required':
      return '助手尚未核实操作范围，这次操作未执行。'
    case 'repeated_page':
      return '助手重复读取了同一段资料，Dopi 已停止重复读取。如需继续，请指出还要处理的段落。'
    case 'delivery_already_chosen':
      return '这次已经选定全剧资产库，无需再次选择。可以在资产库查看拆解进度。'
    case 'target_out_of_scope':
      if (/节点范围|节点 ID/u.test(message)) return '操作超出了本轮指定的节点范围。请确认画布和节点名称后再试。'
      if (/oxlyc_/u.test(message)) return '操作超出了本轮指定的范围。请确认画布和节点名称后再试。'
      break
    case 'action_not_requested':
      if (message.includes('oxlyc_generation_task')) return '本轮只查询原任务，未启动新任务。如需重新生成，请明确说明生成对象。'
      if (message.includes('oxlyc_ask_user')) return '本轮只讨论方案或修改草稿，未写入画布。要保存改稿，请说明目标画布和节点名称。'
  }
  return message
}

export function canvasFailedActivity(activity: CanvasChatActivity, method: string, error: unknown, waitingForModel: boolean): CanvasChatActivity {
  const finishedAt = Date.now()
  if (error instanceof PendingFileError)
    return { ...activity, status: 'error', finishedAt, pendingFile: error.file, message: error.notice }
  const cancelled = error instanceof Error && /用户已取消|已停止|操作已停止或过期/.test(error.message)
  const rejection = readCanvasOperationRejection(error)
  const waitingForChoice = rejection?.reason === 'awaiting_user'
  const reason = method === 'canvas.attachment' ? error
    : (method === DRAMA_ANALYSIS_METHOD || method === 'scene.blocking' || method === WORKSPACE_METHOD ||
      method === CANVAS_DELIVER_FILE_METHOD) && error instanceof Error ? error.message : undefined
  return { ...activity, status: waitingForModel || waitingForChoice ? 'done' : cancelled ? 'cancelled' : 'error', finishedAt,
    ...(rejection && !waitingForChoice && !waitingForModel && !cancelled && { blockedByDopi: true }),
    message: waitingForModel ? '等待选择站位图模型' : waitingForChoice ? '等待回答选择卡' : cancelled ? '操作已取消'
      : rejection ? canvasRejectionMessage(rejection) : canvasFailureMessage(method, reason) }
}

export function canvasFailureMessage(method: string, reason: unknown) {
  if (method === CANVAS_PROCESS_VIDEO_METHOD) return '视频处理未完成，原文件已保留。'
  if (method === CANVAS_DELIVER_FILE_METHOD || method === WORKSPACE_METHOD) {
    if (typeof reason === 'string') {
      const saveError = saveFailure(reason)
      if (saveError) return saveError
      if (reason === '本轮未确认导出需求，未保存文件。') return reason
      if (/^(?:交付时请传 fileName|请使用支持的文本文件名|请提供带扩展名的文件名)/u.test(reason)) return '文件名或格式不受支持，请使用普通文件名，多个文件可打包为 ZIP。'
      if (reason.startsWith('请用 list 确认工作区')) return '本轮找不到指定草稿，请核对文件名。'
      if (reason.startsWith('单个文件不能超过')) return '单个文本文件不能超过 1 MiB，请拆分或打包为 ZIP。'
      if (reason.startsWith('文件内容不能为空')) return '文件内容为空，未保存。'
      if (reason.startsWith('JSON 格式无效')) return 'JSON 格式无效，未保存。'
      if (/^(?:SRT 第 |字幕时间码与原文件不符)/u.test(reason)) return '字幕格式或时间码校验未通过，未保存。'
    }
    return method === WORKSPACE_METHOD ? '工作区操作未完成，请核对文件和操作要求。' : '文件未能保存，请查看助手回复中的原因。'
  }
  if (method === 'canvas.attachment') return attachmentFailureMessage(reason)
  if (method === 'generate' && typeof reason === 'string' && reason.trim()) return reason.slice(0, 1000)
  if (method === 'scene.blocking' && typeof reason === 'string'
    && reason.startsWith('无法在本场唯一定位镜头「') && reason.endsWith('请使用 shot-number:镜号。')) {
    return '镜头标识与本场记录不符，请重新读取本场镜头列表后保存。'
  }
  if (method === DRAMA_ANALYSIS_METHOD && typeof reason === 'string') {
    // Only the host's complete recovery suffix confirms persistence. A quote can itself contain “工作稿已保存”.
    const saved = / (本段工作稿已保存|已保留上次的分段工作稿)。 用同一 taskId、unitId 提交 payload:\{repairRevision:\d+,fields:\{出错的顶层字段:完整新值\}\}。需要草稿和原文时读取 status\.recovery。$/u.exec(reason)
    if (saved) {
      const progress = saved[1] === '本段工作稿已保存' ? '本段工作稿已保存' : '已保留上次的分段工作稿'
      if (reason.startsWith('本段原文中找不到第 ')) return progress + '，请从本段原文复制对应摘句后修订。'
      if (/^(?:本段 (?:rows|roles|scene_index|source_check)|assets\.(?:人物资产|场景资产|道具资产)(?:\[\d+\])?|source_check\["[\dA-Za-z－-]+"\]\[\d+\]\.(?:props|scenes)) 应为数组/u.test(reason)) {
        return progress + '，需修订字段的数组格式。'
      }
      return progress + '，分段校验未通过，需修订。'
    }
    if (reason === '修订版本已变化，请读取同一任务的 status.recovery') return '修订版本已更新，请读取当前进度后再提交。'
    if (reason === '当前任务或分段没有这份材料，请从 next 的 materialPaths 选择。') return '没有这份拆解资料，请从当前分段的资料清单选择。'
    const scene = /第 ([0-9]+(?:[-－][0-9]+)?[A-Za-z]?) 场原文标题找不到/u.exec(reason)
    if (scene) return `第 ${scene[1]} 场的标题与剧本原文不一致，本次交稿未通过校验。`
    if (reason.includes('原版总表校验失败')) return '总表校验未通过，请核对本轮回复中的具体原因。'
  }
  return '操作未完成，请查看回复或画布中的说明'
}

/** Known application receipts only. Model prose, raw paths and read-only inventories never become outputs. */
export function canvasChatReceipt(scope: Scope, method: string, params: Row, value: unknown): Pick<CanvasChatActivity, 'status' | 'mutation' | 'references' | 'resultIds' | 'pendingGeneration' | 'message' | 'kind' | 'question' | 'dramaTaskId' | 'dramaPublished' | 'dramaMissingProjectId' | 'promptPreview' | 'cardPromptSaved' | 'promptReceipts' | 'deliveredFile' | 'targetCanvasId' | 'blockingForVideoNodeId'> {
  const result = row(value)
  if (result.cancelled === true || result.status === 'cancelled' || result.status === 'canceled') return { status: 'cancelled', message: '操作已取消' }
  if (method === CANVAS_PROCESS_VIDEO_METHOD) {
    const { fileName, bytes } = result
    return result.ok === true && isCanvasVideoFileName(fileName) && result.path === CANVAS_FILE_PREFIX + fileName &&
        typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes > 0
      ? { status: 'done', deliveredFile: { projectId: scope.projectId, fileName, bytes },
        message: String(result.width) + ' × ' + String(result.height) + ' · ' + (bytes / 1e6).toFixed(2) + ' MB' }
      : { status: 'error', message: '未收到有效的视频保存回执。' }
  }
  if (method === WORKSPACE_METHOD && row(params.request).action !== 'export') return { status: 'done' }
  if (method === CANVAS_DELIVER_FILE_METHOD || method === WORKSPACE_METHOD) {
    const { fileName, bytes } = result
    return result.ok === true && (isCanvasDeliveryFileName(fileName, true) || method === WORKSPACE_METHOD && isCanvasArchiveName(fileName, true)) && result.path === CANVAS_FILE_PREFIX + fileName &&
      typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes > 0
      ? { status: 'done', deliveredFile: { projectId: scope.projectId, fileName, bytes } }
      : { status: 'error', message: '未收到有效的文件保存回执。' }
  }
  if (method === 'canvas.installSkill') return result.ok === true && typeof row(result.skill).name === 'string'
    ? { status: 'done', message: `已安装 Skill：${String(row(result.skill).name)}；可在 Skill 菜单选择。` }
    : { status: 'error', message: 'Skill 未安装成功，请查看具体原因。' }
  if (method === 'canvas.ask') {
    const question = sanitizeCanvasChatQuestion(result.question)
    return question ? { status: 'done', kind: 'question', question } : { status: 'error', message: '选择问题未能显示，请用文字回答' }
  }
  const recovered = method === 'generation.task' && params.action === 'deliver' && result.status === 'delivered'
  const pending = (method === 'generation.task' || method === 'generate') && result.targetCanvasId === scope.canvasId &&
    generationPointer({ ...scope, nodeId: result.nodeId, taskId: result.taskId })
  const followup = pending ? { pendingGeneration: pending } : {}
  if (method === 'generation.task' && !recovered) {
    return { status: params.action === 'deliver' || ['failed', 'blocked', 'unknown'].includes(String(result.status)) ? 'error' : 'done',
      ...(['accepted','running','delivery_pending','unknown'].includes(String(result.status)) && followup),
      message: String(result.message || '已查询原任务，未重新生成。') }
  }
  if (method === 'generate' && result.status === 'delivery_pending') return { ...followup, status: 'error', message: String(result.error || '素材已生成，画布交付待恢复；请勿重新生成') }
  if (method === 'generate' && result.taskId && result.instruction && row(result.delivery).status === 'generating')
    return { ...followup, status: 'done', message: '原订单已受理，可继续找回结果，请勿重复生成。' }
  if (method === 'canvas.scene' && result.status === 'blocked') {
    const references = sanitizeCanvasChatReferences([{ kind: 'node', id: result.nodeId, canvasId: result.canvasId, projectId: scope.projectId }])
    let message = '本次写入受阻，请核对目标节点状态。'
    if (result.reason === 'node_locked') message = '目标节点已锁定，本批未写入。可以继续处理其他镜头。'
    if (result.reason === 'generation_pending') message = '目标节点有未完成的生成任务，本批未写入。请先核对该任务的状态。'
    return { status: 'error', message, ...(references.length && { references }) }
  }
  if (result.isError === true || result.ok === false || result.status === 'failed' || result.status === 'error') return { status: 'error',
    message: canvasFailureMessage(method, method === 'canvas.attachment' ? attachmentReceiptError(result) : result.error) }
  if (method === 'canvas.edit' || method === 'canvas.deleteNodes') return canvasMutationReceipt(scope, method, params, result)
  if ((method === DRAMA_ANALYSIS_METHOD || method === ASSET_PROMPT_REWRITE_METHOD) && result.status === 'writing_skill_required') {
    if (result.alreadyAsked === true) return { status: 'done', message: '等待选择全剧资产写词规则' }
    const question = sanitizeCanvasChatQuestion(result.question)
    if (question) return { status: 'done', kind: 'question', question }
    const choices = rows(result.choices)
    const options = canvasWritingOptions(choices, false, result.hasWritingSelection === true ? result.projectDefault : undefined, true)
      .map(option => option.label).join('、')
    const alternative = method === DRAMA_ANALYSIS_METHOD ? '，也可以回复「只拆清单」' : ''
    const message = '全剧资产使用哪套写词规则？' + options + '。请回复名称' + alternative + '。'
    return { status: 'done', kind: 'notice', message: message.length <= 500 ? message :
      '本次全剧资产有 ' + choices.length + ' 个写词选项。请从聊天中的列表回复名称' + alternative + '。' }
  }
  if (method === 'generate' && result.status !== 'succeeded') return { status: 'error', message: '尚未取得已完成的生成结果，请先在画布确认任务状态，避免重复生成' }
  if (method === 'canvas.scene' && Array.isArray(result.placed) && result.placed.length && rows(result.deferredVideoSync).length) {
    const deferred = rows(result.deferredVideoSync)
    const references = sanitizeCanvasChatReferences(result.placed.map(id => ({ kind: 'node', id, canvasId: result.canvasId, projectId: scope.projectId })))
    return { status: 'done', message: `站位图节点已就位，${deferred.length} 个视频节点的站位信息待同步。`, ...(references.length && { references }) }
  }
  if (method === 'canvas.scene' && typeof result.scene === 'string' && Array.isArray(result.placed)) {
    const target = `${result.created ? '已创建' : '已复用'}子项目「${result.scene}」`
    return { status: 'done', message: result.placed.length ? `${target}，已就位 ${result.placed.length} 个节点` : target }
  }
  if (method === 'canvas.deleteSubprojects')
    return Array.isArray(result.deleted) && result.deleted.length && rows(result.deleted).every(scene => typeof scene.id === 'string' && scene.id)
      ? { status: 'done', message: `已删除 ${result.deleted.length} 个子项目，共 ${result.nodeCount} 个节点` }
      : { status: 'error', message: '未核实子项目删除结果，请先核对项目。' }
  if (method === ASSET_PROMPT_REWRITE_METHOD && result.status === 'version_conflict')
    return { status: 'error', message: '当前资产、写词规则或版本已变化，本次未写入。请重新读取同一资产。' }
  if (method === ASSET_PROMPT_REWRITE_METHOD && result.status === 'asset_selection_required')
    return { status: 'done', message: rows(result.choices).length ? '多张资产卡符合名称，等待确认目标。' : '没有找到符合条件的资产卡。' }
  if (method === ASSET_PROMPT_REWRITE_METHOD && result.status === 'prompt_unavailable')
    return { status: 'done', message: '没有找到可以核实的对应版本。' }
  if (method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'update_card') {
    if (result.status !== 'card_updated' || result.assetId !== params.assetId || typeof result.name !== 'string')
      return { status: 'error', message: '未取得指定资产卡的保存回执。' }
    return result.changed === true
      ? { status: 'done', cardPromptSaved: true, promptReceipts: readPromptReceipts(result.promptReceipts), message: '已保存「' + result.name + '」的资产卡提示词。' }
      : { status: 'done', message: '「' + result.name + '」的资产卡提示词已与提交内容一致。' }
  }
  if (method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'submit' && typeof result.candidateCount === 'number') {
    return { status: 'done', promptPreview: true, promptReceipts: readPromptReceipts(result.promptReceipts),
      message: `已暂存 ${result.candidateCount} 项候选提示词` }
  }
  if (method === 'canvas.read' && params.titleSearch) {
    return typeof result.total === 'number' && Array.isArray(result.nodes)
      ? { status: 'done', message: `找到 ${result.total} 个匹配节点` } : { status: 'error', message: '未收到节点查找结果' }
  }
  if (method === 'canvas.connect') {
    const count = Array.isArray(result.edgeIds) ? result.edgeIds.length : 0
    const skipped = rows(result.skipped)
    const reasons = [...new Set(skipped.map(entry => entry.reason).filter(reason => typeof reason === 'string'))]
    const details = skipped.length ? `，跳过 ${skipped.length} 条${reasons.length ? '（' + reasons.join('、') + '）' : ''}` : ''
    return { status: count && !skipped.length ? 'done' : 'error', message: `新增 ${count} 条连线${details}` }
  }
  if (method === DRAMA_ANALYSIS_METHOD) {
    const target = row(result.openAction)
    const publication = params.action === 'publish' || result.added !== undefined
    const count = result.missingCount
    const missing = typeof count === 'number' && Number.isSafeInteger(count) && count > 0 &&
      result.missingPreviewLink === '[预览缺图批次](' + dramaMissingPreviewLink(scope.projectId) + ')'
    if (params.action === 'missing_images') {
      if (!missing && count !== 0) return { status: 'error', message: '未收到当前项目的缺图清单，请在资产库核对。' }
      return { status: 'done', message: '需补图 ' + count + ' 项，尚未提交生成。',
        ...(missing && { dramaMissingProjectId: scope.projectId }) }
    }
    if (publication && (result.status !== 'published' || (params.action !== 'start' && result.taskId !== params.taskId)
      || target.type !== 'openDramaAssets' || target.projectId !== scope.projectId || target.taskId !== result.taskId
      || !isDramaTaskId(target.taskId) || typeof result.added !== 'number' || !Number.isSafeInteger(result.added) || result.added < 0
      || typeof result.totalAssets !== 'number' || !Number.isSafeInteger(result.totalAssets) || result.totalAssets < result.added
      || typeof result.alreadyPublished !== 'boolean')) {
      return { status: 'error', message: '未收到对应清单的完整入库回执，请先核对全剧资产库。' }
    }
    if (target.type === 'openDramaAssets' && target.projectId === scope.projectId && isDramaTaskId(target.taskId)) {
      const progress = typeof result.completed === 'number' && typeof result.total === 'number'
        ? `已交稿 ${result.completed} / ${result.total} 段` : undefined
      const review = typeof result.reviewCount === 'number' && result.reviewCount > 0 ? `其中 ${result.reviewCount} 项身份待核对。` : ''
      const replacement = result.publicationMode === 'replace' || result.publicationMode === 'replace-keep-images'
      const conflict = /^场号「([\dA-Za-z－-]+)」已有其他场景/u.exec(String(result.publicationError))
      const delivery = result.publicationError ? '清单已保存，尚未入库。' + (conflict
        ? '第 ' + conflict[1] + ' 场同号异名，请在资产库核对替换方式。' : '请在全剧资产库核对。')
        : !publication ? analysisDeliveryStatus(result.status)
        : result.alreadyPublished ? '这份清单已入库，未重复添加。'
          : replacement ? '已替换全剧资产，共 ' + result.totalAssets + ' 项。保留 ' + result.preservedImages + ' 张图。'
            + (result.unmatchedCards ? result.unmatchedCards + ' 项未匹配，图片保留在备份。' : '')
          : `已入库，新增 ${result.added} 项，全剧资产库共 ${result.totalAssets} 项。` + review
      const message = [progress, delivery].filter(Boolean).join(' · ') || undefined
      return { status: 'done', dramaTaskId: target.taskId, message,
        ...(publication && result.status === 'published' && { dramaPublished: true as const,
          ...(missing && { dramaMissingProjectId: scope.projectId }) }) }
    }
  }
  const references: CanvasChatReference[] = []
  const targetCanvasId = (method === 'generate' || recovered) && typeof result.targetCanvasId === 'string' ? result.targetCanvasId : undefined
  const add = (kind: 'node' | 'group', id: unknown, label?: unknown, canvasId = scope.canvasId) => {
    if (typeof id === 'string') references.push({ projectId: scope.projectId, canvasId, kind, id, ...(typeof label === 'string' && label ? { label } : {}) })
  }
  if (method === 'canvas.addNodes') {
    const specs = rows(params.nodes), ids = values(result.ids)
    if (specs.length && (specs.length !== ids.length || new Set(ids).size !== specs.length ||
        ids.some(id => typeof id !== 'string' || !id.trim())))
      return { status: 'error', message: '未收到全部新节点的回执，请先核对画布，避免重复创建。' }
    ids.forEach((id, index) => add('node', id, specs.length === ids.length ? specs[index].title : undefined))
  } else if (method === 'canvas.addAssetGroups') {
    for (const group of rows(result.groups)) {
      add('group', group.groupId, group.name)
      for (const id of values(group.nodeIds)) add('node', id)
    }
  } else if (method === 'canvas.setPrompt' && result.changed === true) {
    if (typeof result.targetCanvasId === 'string' && typeof params.nodeId === 'string')
      references.push({ ...scope, canvasId: result.targetCanvasId, kind: 'node', id: params.nodeId,
        ...(typeof params.title === 'string' && { label: params.title }) })
    else add('node', params.nodeId, params.title)
  } else if ((method === 'generate' || recovered) && (result.targetCanvasId === undefined || targetCanvasId !== undefined)) {
    for (const id of Array.isArray(result.nodeIds) && result.nodeIds.length ? result.nodeIds : [result.nodeId]) {
      add('node', id, params.title, targetCanvasId)
    }
  }
  const clean = sanitizeCanvasChatReferences(references)
  if (method === 'canvas.addNodes' || method === 'canvas.addAssetGroups' || method === 'canvas.setPrompt' ||
      method === 'generate' || recovered) {
    if (method === 'canvas.setPrompt' && result.changed === false) return { status: 'done', message: '未产生修改' }
    if (!clean.some(ref => ref.kind === 'node')) return { status: 'error', message: '未核实结果节点，请先查看画布，避免重复操作。' }
  }
  return { status: 'done', ...(clean.length ? { references: clean } : {}), ...(result.changed === false ? { message: '未产生修改' } : {}),
    ...(targetCanvasId && clean.length > 0 && { targetCanvasId }),
    ...((method === 'generate' || recovered) && clean.length > 0 && Array.isArray(result.resultIds)
      && { resultIds: result.resultIds.filter((id): id is string => typeof id === 'string') }),
    ...(targetCanvasId && typeof result.blockingForVideoNodeId === 'string'
      && { blockingForVideoNodeId: result.blockingForVideoNodeId }) }
}
