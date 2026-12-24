import { expect, it } from 'vitest'
import { canvasChatOperation, canvasChatReceipt } from './canvasChatReceipts'
import { canvasAttachmentResult } from './canvasAttachmentResult'
import { assetPromptRewriteTool } from '../shared/assetPromptRewriteTool'
import { organizeCanvasTool } from '../shared/organizeCanvasTool'
import { sanitizeCanvasChatActivities } from '../shared/canvasChat'
const scope = { projectId: 'p', canvasId: 'c' }

it('restores only the project, safe output name and byte count from a confirmed file delivery', () => {
  const fileName = '对白 (2).srt', bytes = 109
  const value = { ok: true, projectId: 'spoofed', fileName, path: './exports/画布助手/' + fileName, bytes, content: 'private' }
  const operation = canvasChatOperation('canvas.deliverFile', {})
  expect(operation).toEqual({ toolName: 'oxlyc_deliver_file', label: '生成文件' })
  const activity = { id: 'saved', ...operation, ...canvasChatReceipt(scope, 'canvas.deliverFile', {}, value) }
  const deliveredFile = { projectId: 'p', fileName, bytes }
  expect(activity).toEqual({ id: 'saved', ...operation, status: 'done', deliveredFile })
  const stored = { ...activity, deliveredFile: { ...deliveredFile, path: '/private', content: 'private' } }
  expect(sanitizeCanvasChatActivities(JSON.parse(JSON.stringify([stored])))).toEqual([activity])
  for (const change of [{ ok: false }, { path: './exports/其他/' + fileName }, { fileName: '另一份.srt' },
    { fileName: '../对白.srt', path: './exports/画布助手/../对白.srt' }, { bytes: 0 }, { bytes: 1.5 }]) {
    expect(canvasChatReceipt(scope, 'canvas.deliverFile', {}, { ...value, ...change })).toEqual({
      status: 'error', message: expect.any(String),
    })
  }
  for (const change of [{ kind: 'notice' }, { status: 'error' }, { status: 'running' }, { toolName: 'other' },
    { deliveredFile: { ...deliveredFile, fileName: 'unsafe.exe' } }, { deliveredFile: { ...deliveredFile, bytes: -1 } }]) {
    expect(sanitizeCanvasChatActivities([{ ...stored, ...change }])[0]?.deliveredFile).toBeUndefined()
  }
})

it.each([
  ['不支持旧版 .doc 二进制文档，请另存为 DOCX、PDF 或 UTF-8 文本后附加。', '旧版 DOC'],
  ['无法提取文本：格式不受支持、编码不是有效 UTF-8、文档损坏或加密。', '加密或损坏'],
  ['当前豆包桌面连接只支持文本，不能把图片传给模型查看；不能声称已看过这张图片。', '支持图片的连接'],
  ['当前豆包官方 CLI不支持传递图片或视频帧；不能声称已看过画面。', '支持图片的连接'],
  ['视频抽帧失败：private-path?token=private-token', '视频格式'],
  ['附件超过 30 MiB 读取上限', '拆分文件'],
  ['private-path?token=private-token', '附件读取失败'],
])('maps a local attachment failure to a safe hint (%s)', (error, hint) => {
  const file = { id: 'private-id', fileName: 'private-file' }
  const header = { type: 'text' as const, text: JSON.stringify({ ...file, text: 'private-content', error }) }
  const result = canvasAttachmentResult(file, [header], true)
  const receipt = canvasChatReceipt(scope, 'canvas.attachment', {}, result)
  expect(receipt).toEqual({ status: 'error', message: expect.stringContaining(hint) })
  expect(JSON.stringify(receipt)).not.toContain('private-')
  expect(canvasChatReceipt(scope, 'canvas.attachment', {}, { ok: false, error })).toEqual(receipt)
})

it('never interprets attachment text as a failure unless reported by the local reader', () => {
  const attachment = { id: 'private-id', fileName: 'private-file' }
  const content = [{ type: 'text' as const, text: JSON.stringify({ error: '不支持旧版 .doc 二进制文档' }) }]
  expect(canvasChatReceipt(scope, 'canvas.attachment', {}, canvasAttachmentResult(attachment, content))).toEqual({ status: 'done' })
  const failed = { status: 'error', message: '附件读取失败，请检查文件后重新附加。' }
  expect(canvasChatReceipt(scope, 'canvas.attachment', {}, { attachment, content, isError: true })).toEqual(failed)
  const malformed = canvasAttachmentResult(attachment, [{ type: 'text', text: '{private-content' }], true)
  expect(canvasChatReceipt(scope, 'canvas.attachment', {}, malformed)).toEqual(failed)
})

it('distinguishes stationing reads, rejected saves and blocked writes in the execution history', () => {
  expect(canvasChatOperation('scene.blocking', { request: { action: 'read' } }).label).toBe('读取场次站位')
  expect(canvasChatOperation('scene.blocking', { request: { action: 'save' } }).label).toBe('保存场次站位')
  const error = '无法在本场唯一定位镜头「private」，请用 read 返回的真实节点 ID；预留未建镜头请使用 shot-number:镜号。'
  expect(canvasChatReceipt(scope, 'scene.blocking', {}, { ok: false, error })).toEqual({
    status: 'error', message: '镜头标识与本场记录不符，请重新读取本场镜头列表后保存。',
  })
  const blocked = { status: 'blocked', scene: 'scene-1', placed: [], changed: false, nodeId: 'busy-shot', canvasId: 'target-scene' }
  for (const [reason, message] of [['node_locked', '已锁定'], ['generation_pending', '未完成的生成任务']]) {
    expect(canvasChatReceipt(scope, 'canvas.scene', {}, { ...blocked, reason })).toMatchObject({ status: 'error', message: expect.stringContaining(message) })
  }
  expect(canvasChatReceipt(scope, 'canvas.scene', {}, blocked).status).toBe('error')
  expect(canvasChatReceipt(scope, 'canvas.scene', {}, blocked).references).toEqual([
    { kind: 'node', id: 'busy-shot', projectId: scope.projectId, canvasId: 'target-scene' },
  ])
  expect(canvasChatReceipt(scope, 'canvas.scene', {}, { canvasId: 'target-scene', placed: ['image'],
    deferredVideoSync: [{ videoId: 'busy-shot', imageNodeId: 'image' }] })).toEqual({
    status: 'done', message: '站位图节点已就位，1 个视频节点的站位信息待同步。',
    references: [{ kind: 'node', id: 'image', canvasId: 'target-scene', projectId: scope.projectId }],
  })
})

it('labels breakdown, material reads and repairs without exposing paths', () => {
  const label = (params: Record<string, unknown>) => canvasChatOperation('drama.analysis', params).label
  expect(label({ action: 'start' })).toBe('启动剧本资产拆解')
  expect(label({ action: 'material', path: 'private-file-name.txt' })).toBe('读取拆解规则与资料')
  expect(label({ action: 'material', path: 'repair/unit-2/draft.json' })).toBe('读取已保存的分段稿')
  expect(label({ action: 'material', path: 'repair/unit-2/source.txt' })).toBe('核对分段剧本原文')
  expect(label({ action: 'submit' })).toBe('提交分段工作稿')
  expect(label({ action: 'submit', payload: { repairRevision: 2, fields: {} } })).toBe('提交分段修订稿')
})

it('separates completed segments, review and confirmed import in breakdown receipts', () => {
  const taskId = 'a'.repeat(64)
  const openAction = { type: 'openDramaAssets', projectId: scope.projectId, taskId }
  const receipt = (status: string, completed: number) => canvasChatReceipt(scope, 'drama.analysis', { action: 'submit' },
    { status, completed, total: 1, deliveryStatus: '已经交稿入库', openAction })
  expect(receipt('collecting', 0).message).toBe('已交稿 0 / 1 段')
  expect(receipt('analysis', 1).message).toContain('分析草稿待审核')
  expect(receipt('ready', 1)).toMatchObject({ status: 'done', dramaTaskId: taskId, message: expect.stringContaining('待入库') })
  expect(receipt('published', 1).message).toContain('已入库')
  expect(receipt('unknown', 1).message).toBe('已交稿 1 / 1 段')
})

it('keeps rejected drafts in error while reporting confirmed recovery without echoing script text', () => {
  const failure = (error: string) => canvasChatReceipt(scope, 'drama.analysis', { action: 'submit' }, { status: 'error', error })
  const repair = ' 用同一 taskId、unitId 提交 payload:{repairRevision:3,fields:{出错的顶层字段:完整新值}}。需要草稿和原文时读取 status.recovery。'
  const quote = '本段原文中找不到第 1-1 场摘句：私人台词'
  expect(failure(quote + ' 本段工作稿已保存。' + repair))
    .toEqual({ status: 'error', message: '本段工作稿已保存，请从本段原文复制对应摘句后修订。' })
  expect(failure('source_check["1-1"][1].props 应为数组，实际为对象。 已保留上次的分段工作稿。' + repair))
    .toEqual({ status: 'error', message: '已保留上次的分段工作稿，需修订字段的数组格式。' })
  expect(failure(quote + ' 本段工作稿已保存。'))
    .toEqual({ status: 'error', message: '操作未完成，请查看回复或画布中的说明' })
})

it('shows the full small catalog in a text-choice notice, including distinguishable same-source writers', () => {
  const choices = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, name: '写实', source: '画布技能库' }))
  choices.push({ id: '', name: '按总表规则写词', source: '总表' })
  const receipt = canvasChatReceipt(scope, 'drama.analysis', { action: 'start' },
    { status: 'writing_skill_required', choices, projectDefault: '', hasWritingSelection: false })
  expect(receipt.kind).toBe('notice')
  expect(receipt.message).toContain('1. 写实 · 画布技能库')
  expect(receipt.message).toContain('5. 写实 · 画布技能库')
  expect(receipt.message).toContain('按总表规则写词')
  expect(receipt.message).toContain('只拆清单')
  expect(receipt.message).not.toContain('项目已选')
})

it('reports actual organized and locked counts, and keeps missing layout receipts incomplete', () => {
  const params = organizeCanvasTool.build({})
  expect(canvasChatOperation('canvas.edit', params)).toEqual({ toolName: organizeCanvasTool.name, label: '按制作流程整理画布' })
  expect(canvasChatOperation('canvas.edit', organizeCanvasTool.build({ mode: 'type' })).label).toBe('按类型整理画布')
  expect(canvasChatReceipt(scope, 'canvas.edit', params, { results: [{ movedCount: 4, lockedCount: 2, fixedGroupMemberCount: 3 }] })).toEqual({
    status: 'done', message: '已移动 4 个节点。原位保留 5 个（2 个已锁定，3 个随组保留）。',
  })
  const pending = { movedCount: 1, lockedCount: 0, fixedGroupMemberCount: 1, busyCount: 1, overlapCount: 2, skippedGroupNames: ['序幕'] }
  expect(canvasChatReceipt(scope, 'canvas.edit', params, { results: [pending] })).toEqual({
    status: 'done', message: '已移动 1 个节点。原位保留 2 个（1 个有未完成任务，1 个随组保留），涉及「序幕」分组。仍有 2 处重叠，已保留受保护的位置。',
  })
  expect(canvasChatReceipt(scope, 'canvas.edit', params, { results: [{ ...pending, overlapCount: -1 }] }).status).toBe('error')
  expect(canvasChatReceipt(scope, 'canvas.edit', params, { results: [{ movedCount: 0, lockedCount: 0 }] }).message).toBe('未移动节点。')
  expect(canvasChatReceipt(scope, 'canvas.edit', params, { message: '已经全部完成' }).status).toBe('error')
})

it('retains a preview link only for successful rewrite submissions', () => {
  const { name, method } = assetPromptRewriteTool
  const receipt = canvasChatReceipt(scope, method, { action: 'submit' }, { status: 'preview', candidateCount: 3 })
  const row = { id: 's', toolName: name, label: '保存提示词候选', ...receipt }
  expect(sanitizeCanvasChatActivities([row])[0]).toMatchObject({ promptPreview: true, message: '已暂存 3 项候选提示词' })
  expect(canvasChatReceipt(scope, method, { action: 'read' }, { assets: [] })).not.toHaveProperty('promptPreview')
  expect(sanitizeCanvasChatActivities([{ ...row, status: 'error' }])[0]).not.toHaveProperty('promptPreview')
})

it('labels a real single-card save separately from preview or unresolved conflict', () => {
  const { method, name } = assetPromptRewriteTool
  const params = { action: 'update_card', assetId: 'target' }
  const saved = { status: 'card_updated', assetId: 'target', name: '走廊', changed: true }
  expect(canvasChatOperation(method, params).label).toContain('指定资产卡')
  const receipt = canvasChatReceipt(scope, method, params, saved)
  expect(receipt).toMatchObject({ status: 'done', cardPromptSaved: true, message: '已保存「走廊」的资产卡提示词。' })
  expect(sanitizeCanvasChatActivities([{ ...receipt, id: 'save', label: '修改词', toolName: name }])[0]).toHaveProperty('cardPromptSaved', true)
  for (const value of [{ ...saved, assetId: 'other' }, { status: 'version_conflict' }]) {
    const rejected = canvasChatReceipt(scope, method, params, value)
    expect(rejected.status).toBe('error')
    expect(rejected).not.toHaveProperty('cardPromptSaved')
  }
  expect(receipt).not.toHaveProperty('promptPreview')
})

it('links only actual created nodes and group receipts, never names or prose from a response', () => {
  expect(canvasChatReceipt(scope, 'canvas.addNodes', { nodes: [{ title: '同名.md' }, { title: '同名.md' }] }, { ids: ['one', 'two'] }).references)
    .toEqual([{ ...scope, kind: 'node', id: 'one', label: '同名.md' }, { ...scope, kind: 'node', id: 'two', label: '同名.md' }])
  expect(canvasChatReceipt(scope, 'canvas.edit', { operations: [{ type: 'group', name: '角色组' }, { type: 'duplicate' }] },
    { results: [{ groupId: 'group-one' }, { copies: { original: 'copy-one' } }] }).references)
    .toEqual([{ ...scope, kind: 'group', id: 'group-one', label: '角色组' }, { ...scope, kind: 'node', id: 'copy-one' }])
  expect(canvasChatReceipt(scope, 'canvas.read', {}, { nodes: [{ id: 'existing' }], text: '已生成 result.png' }).references).toBeUndefined()
  expect(canvasChatReceipt(scope, 'canvas.deleteNodes', {}, { deleted: ['gone'] }).references).toBeUndefined()
})

it('distinguishes real generation success, rejection, failure and still-pending returns', () => {
  expect(canvasChatReceipt(scope, 'generate', {}, { status: 'succeeded', nodeId: 'output', assets: [{ url: 'secret-url' }] }))
    .toEqual({ status: 'done', references: [{ ...scope, kind: 'node', id: 'output' }] })
  for (const status of ['failed', 'queued', 'unknown']) {
    expect(canvasChatReceipt(scope, 'generate', {}, { status, nodeId: 'not-complete' })).toMatchObject({ status: 'error' })
    expect(canvasChatReceipt(scope, 'generate', {}, { status, nodeId: 'not-complete' }).references).toBeUndefined()
  }
  expect(canvasChatReceipt(scope, 'generate', {}, { status: 'failed', error: '数量不符合模型要求', nodeId: 'not-complete' }))
    .toEqual({ status: 'error', message: '数量不符合模型要求' })
  expect(canvasChatReceipt(scope, 'canvas.addNodes', {}, { ids: [], cancelled: true }).status).toBe('cancelled')
  expect(canvasChatReceipt(scope, 'canvas.setPrompt', { nodeId: 'n' }, { changed: false }).references).toBeUndefined()
  expect(canvasChatOperation('canvas.edit', { operations: [{ type: 'layout' }] }).label).toBe('排列画布节点')
})

it('labels real skill loading without turning instructions into a generated artifact', () => {
  expect(canvasChatOperation('canvas.skill', { name: 'scene-reference' })).toEqual({ toolName: 'oxlyc_load_canvas_skill', label: '读取专业技能：场景参考' })
  expect(canvasChatReceipt(scope, 'canvas.skill', { name: 'scene-reference' }, { name: 'scene-reference', title: '场景参考', content: '已生成画面', version: 'hash', ids: ['not-a-node'] })).toEqual({ status: 'done' })
})

it('reports which project-library child was created or reused, including empty ones', () => {
  const result = { scene: '第01集', canvasId: 'episode-one', placed: [], nodeCount: 0 }
  expect(canvasChatReceipt(scope, 'canvas.scene', {}, { ...result, created: true }))
    .toEqual({ status: 'done', message: '已创建子项目「第01集」' })
  expect(canvasChatReceipt(scope, 'canvas.scene', {}, { ...result, created: false, placed: ['g1', 'g2'] }))
    .toEqual({ status: 'done', message: '已复用子项目「第01集」，已就位 2 个节点' })
  expect(canvasChatReceipt(scope, 'canvas.scene', {}, { ...result, isError: true }).status).toBe('error')
})

it('reports pending delivery honestly and links every materialized batch node only after delivery', () => {
  expect(canvasChatReceipt(scope, 'generate', {}, { status: 'delivery_pending', generationStatus: 'succeeded', error: '已生成 4 份结果，交付待恢复', assets: [1, 2, 3, 4] }))
    .toEqual({ status: 'error', message: '已生成 4 份结果，交付待恢复' })
  const receipt = canvasChatReceipt(scope, 'generate', {}, { status: 'succeeded', nodeId: 'one', nodeIds: ['one', 'two', 'three', 'four'] })
  expect(receipt.references?.map(reference => reference.id)).toEqual(['one', 'two', 'three', 'four'])
})

it('uses the delivered destination for every ordinary image, independently of the model’s requested canvas', () => {
  const params = { targetCanvasId: 'requested' }
  const success = { status: 'succeeded', targetCanvasId: 'delivered', nodeId: 'draft', nodeIds: ['output-a', 'output-b'] }
  expect(canvasChatReceipt(scope, 'generate', params, success)).toEqual({
    status: 'done', targetCanvasId: 'delivered',
    references: ['output-a', 'output-b'].map(id => ({ ...scope, canvasId: 'delivered', kind: 'node', id })),
  })
  expect(canvasChatReceipt(scope, 'generate', params, { status: 'succeeded', nodeId: 'legacy' })).toEqual({
    status: 'done', references: [{ ...scope, kind: 'node', id: 'legacy' }],
  })
  for (const invalid of ['', ' ', null, 42]) {
    expect(canvasChatReceipt(scope, 'generate', params, { ...success, targetCanvasId: invalid }).references).toBeUndefined()
  }
  for (const status of ['failed', 'delivery_pending', 'queued', 'cancelled']) {
    const receipt = canvasChatReceipt(scope, 'generate', params, { ...success, status })
    expect(receipt.references).toBeUndefined()
    expect(receipt.targetCanvasId).toBeUndefined()
  }
})
