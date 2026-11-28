import { sanitizeCanvasChatQuestion, sanitizeCanvasChatReferences, type CanvasChatActivity, type CanvasChatReference } from '../shared/canvasChat'
import { CANVAS_CREATIVE_SKILLS, CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { DRAMA_ANALYSIS_METHOD, DRAMA_ANALYSIS_TOOL, isDramaTaskId } from '../shared/dramaAnalysisTool'
import { VIDEO_ASSET_CATALOG_METHOD, VIDEO_ASSET_CATALOG_TOOL } from '../shared/videoAssetCatalogTool'

type Scope = { projectId: string; canvasId: string }
type Row = Record<string, unknown>
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : []
const values = (value: unknown): unknown[] => Array.isArray(value) ? value : []

const names: Record<string, [string, string]> = {
  [DRAMA_ANALYSIS_METHOD]: [DRAMA_ANALYSIS_TOOL, '全剧资产分析'],
  'models.list': ['oxlyc_list_models', '查询可用模型'],
  'canvas.read': ['oxlyc_read_canvas', '读取画布'],
  [VIDEO_ASSET_CATALOG_METHOD]: [VIDEO_ASSET_CATALOG_TOOL, '核对视频引用的项目资产'],
  'canvas.scene': ['oxlyc_scene_canvas', '整理场次画布'],
  'canvas.skill': [CANVAS_CREATIVE_SKILL_TOOL, '读取专业技能'],
  'canvas.attachment': [CANVAS_CHAT_ATTACHMENT_TOOL, '读取聊天附件'],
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
}

export function canvasChatOperation(method: string, params: Row): Pick<CanvasChatActivity, 'toolName' | 'label'> {
  const [toolName, fallback] = names[method] || [method, '操作画布']
  if (method === 'canvas.skill') {
    const skill = CANVAS_CREATIVE_SKILLS.find(entry => entry.name === params.name)
    return { toolName, label: skill ? `${fallback}：${skill.title}` : fallback }
  }
  const operations = rows(params.operations), kinds = new Set(operations.map(op => op.type))
  const label = method === 'canvas.edit' && kinds.size === 1
    ? ({ group: '整理画布分组', rename_group: '重命名分组', ungroup: '解除分组', layout: '排列画布节点', duplicate: '复制画布节点', update: '更新画布节点', disconnect: '断开节点连线' } as Record<string, string>)[String(operations[0].type)] || fallback
    : method === 'canvas.control'
      ? ({ undo: '撤销画布操作', redo: '重做画布操作', select: '选择画布节点' } as Record<string, string>)[String(params.action)] || fallback
      : fallback
  return { toolName, label }
}

/** Known application receipts only. Model prose, raw paths and read-only inventories never become outputs. */
export function canvasChatReceipt(scope: Scope, method: string, params: Row, value: unknown): Pick<CanvasChatActivity, 'status' | 'references' | 'message' | 'kind' | 'question' | 'dramaTaskId'> {
  const result = row(value)
  if (method === 'canvas.scene' && typeof result.scene === 'string' && Array.isArray(result.placed))
    return { status: 'done', message: '场次 ' + result.scene + ' · 已就位 ' + result.placed.length + ' 个节点' }
  if (method === 'canvas.installSkill') return result.ok === true && typeof row(result.skill).name === 'string'
    ? { status: 'done', message: `已安装 Skill：${String(row(result.skill).name)}；可在 Skill 菜单选择。` }
    : { status: 'error', message: 'Skill 未安装成功，请查看具体原因。' }
  if (method === 'canvas.ask') {
    const question = sanitizeCanvasChatQuestion(result.question)
    return question ? { status: 'done', kind: 'question', question } : { status: 'error', message: '选择问题未能显示，请用文字回答' }
  }
  if (method === 'generate' && result.status === 'delivery_pending') return { status: 'error', message: String(result.error || '素材已生成，画布交付待恢复；请勿重新生成') }
  if (result.cancelled === true || result.status === 'cancelled' || result.status === 'canceled') return { status: 'cancelled', message: '操作已取消' }
  if (result.isError === true || result.ok === false || result.status === 'failed' || result.status === 'error') return { status: 'error',
    message: method === 'generate' && typeof result.error === 'string' && result.error.trim() ? result.error.slice(0, 1000) : '操作未完成，请查看回复或画布中的说明' }
  if (method === 'generate' && result.status !== 'succeeded') return { status: 'error', message: '尚未取得已完成的生成结果，请先在画布确认任务状态，避免重复生成' }
  if (method === DRAMA_ANALYSIS_METHOD) {
    const target = row(result.openAction)
    if (target.type === 'openDramaAssets' && target.projectId === scope.projectId && isDramaTaskId(target.taskId)) {
      const message = typeof result.completed === 'number' && typeof result.total === 'number'
        ? `已交稿 ${result.completed} / ${result.total} 段` : undefined
      return { status: 'done', dramaTaskId: target.taskId, message }
    }
  }
  const references: CanvasChatReference[] = []
  const add = (kind: 'node' | 'group', id: unknown, label?: unknown) => {
    if (typeof id === 'string') references.push({ ...scope, kind, id, ...(typeof label === 'string' && label ? { label } : {}) })
  }
  if (method === 'canvas.addNodes') {
    const specs = rows(params.nodes), ids = values(result.ids)
    ids.forEach((id, index) => add('node', id, specs.length === ids.length ? specs[index].title : undefined))
  } else if (method === 'canvas.addAssetGroups') {
    for (const group of rows(result.groups)) {
      add('group', group.groupId, group.name)
      for (const id of values(group.nodeIds)) add('node', id)
    }
  } else if (method === 'canvas.setPrompt' && result.changed === true) {
    add('node', params.nodeId, params.title)
  } else if (method === 'canvas.edit') {
    const operations = rows(params.operations), receipts = rows(result.results)
    receipts.forEach((receipt, index) => {
      const op = operations.length === receipts.length ? operations[index] : {}
      add('node', receipt.nodeId, op.title)
      add('group', receipt.groupId, op.name)
      for (const id of Object.values(row(receipt.copies))) add('node', id)
      for (const id of values(receipt.arrangedNodeIds)) add('node', id)
    })
  } else if (method === 'generate') {
    for (const id of Array.isArray(result.nodeIds) && result.nodeIds.length ? result.nodeIds : [result.nodeId]) add('node', id, params.title)
  }
  const clean = sanitizeCanvasChatReferences(references)
  return { status: 'done', ...(clean.length ? { references: clean } : {}), ...(result.changed === false ? { message: '未产生修改' } : {}) }
}
