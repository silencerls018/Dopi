import { expect, it } from 'vitest'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { assertCanvasReplyDelivered, verifiedTaskReply } from './canvasTaskOutcome'

const node = { kind: 'node', projectId: 'p', canvasId: 'c', id: 'n' } as const
function receipt(toolName: string, fields: Partial<CanvasChatActivity> = {}): CanvasChatActivity {
  return { id: toolName, toolName, label: toolName, status: 'done', ...fields }
}
const generated = receipt('oxlyc_generate', { references: [node] })
const created = receipt('oxlyc_add_nodes', { references: [node] })
const notice = receipt('oxlyc_generate', { id: 'fee', kind: 'notice', references: [node], label: '生成费用提醒' })
const planned = receipt('oxlyc_resolve_canvas_request')
const viewed = receipt('oxlyc_read_canvas')
const switched = receipt('oxlyc_canvas_control', { label: '切换画布分类' })
const replyFor = (request: string, reply: string, ...events: CanvasChatActivity[]) => verifiedTaskReply({ request, reply, events })

it('入库按钮中的问句不能跳过对实际提交结果的验证', () => {
  const request = '关于“是否将新版加入资产库？”：请把新版加入全剧资产库，弃用此前的拆解结果，保留原图。'
  const stale = receipt('oxlyc_drama_analysis', { dramaTaskId: 'a'.repeat(64) })
  expect(replyFor(request, '新版已入库。', stale)).not.toBe('新版已入库。')
  expect(replyFor(request, '新版未入库。', stale)).toBe('新版未入库。')
})

it.each([
  ['整理画布', '已经整理好了。', receipt('oxlyc_organize_canvas')],
  ['整理画布', '已整理画布，原有连线保持不变。', receipt('oxlyc_organize_canvas')],
  ['重新排列当前节点', '**已按类型排列画布节点**。', receipt('oxlyc_edit_canvas', { label: '排列画布节点' })],
  ['新建图片节点', '已创建 2 个图片节点。', receipt('oxlyc_add_nodes', { references: [node, { ...node, id: 'two' }] })],
  ['新建图片节点', '已创建图片节点并写入提示词。', created],
  ['删除重复节点', '我已删除重复节点。', receipt('oxlyc_delete_nodes')],
  ['Add a node and connect nodes', 'Connected nodes.', receipt('oxlyc_connect_nodes')],
  ['断开节点A与B的连接', '已断开节点连接。', receipt('oxlyc_edit_canvas', { label: '断开节点连线' })],
  ['生成一张图片', '已生成图片并创建图片节点。', generated],
  ['帮我生成视频', '已完成！', generated],
  ['把提示词写回节点', '已写入原节点。', receipt('oxlyc_set_node_prompt')],
  ['更新资产卡并保存提示词', '已保存资产卡提示词。', receipt('oxlyc_asset_prompt_rewrite', { cardPromptSaved: true })],
  ['更新资产卡并保存提示词', '已保存提示词。', receipt('oxlyc_asset_prompt_rewrite', { cardPromptSaved: true })],
  ['加入全剧资产库', '已加入全剧资产库。', receipt('oxlyc_drama_analysis', { dramaPublished: true })],
  ['设为定稿', '已设为定稿。', receipt('canvas.publishImage', { message: '已核实定稿' })],
] as const)('checks the corresponding application operation for %s', (request, reply, real) => {
  expect(replyFor(request, reply, switched, planned, viewed, notice)).toContain('未收到')
  expect(replyFor(request, reply, planned, real)).toBe(reply)
  expect(replyFor(request, reply, { ...real, status: 'error' }, { ...real, id: 'retry' })).toBe(reply)
})

it('preserves drafts and quoted examples when correcting an unsupported write', () => {
  const draft = '\x60\x60\x60prompt\n已生成图片。已删除节点。\n\x60\x60\x60\n> 已经写回节点。'
  const result = replyFor('把提示词写回节点', '已保存提示词。\n\n' + draft, viewed)
  expect(result).toContain('未收到')
  expect(result).not.toContain('已保存提示词')
  expect(result.endsWith(draft)).toBe(true)
  expect(replyFor('写入节点', '已写入节点：俯拍，晚风吹开邀请函。')).toContain('俯拍，晚风吹开邀请函。')
})

it('never treats a fee notice or a draft as delivery and retains the verified part of a mixed outcome', () => {
  expect(replyFor('生成一张图片', '已完成。', notice, created)).toContain('避免重复生成')
  expect(replyFor('生成图片并设为定稿', '已生成图片并设为定稿。', notice, generated)).toContain('已核实「素材生成」。本轮未收到「选为定稿」')
  expect(replyFor('生成图片', '图片已生成。', generated, { ...generated, status: 'running' })).toBe('图片已生成。')
  expect(replyFor('生成图片', '图片已生成。', { ...generated, status: 'cancelled' })).toContain('未收到')
})

it('does not confuse confirmations or candidate writes with final delivery', () => {
  const waiting = receipt('oxlyc_delete_nodes', { message: '等待回答选择卡' })
  expect(replyFor('删除节点', '已完成。', waiting)).toContain('未收到')
  const preview = receipt('oxlyc_asset_prompt_rewrite', { promptPreview: true })
  expect(replyFor('保存资产卡提示词', '已保存资产卡提示词。', preview)).toContain('未收到')
  const candidate = receipt('canvas.publishImage', { message: '已核实候选图' })
  expect(replyFor('加入全剧资产库并设为定稿', '已设为定稿。', candidate)).toContain('未收到')
  const write = receipt('canvas.feedbackCard', { kind: 'notice', message: '新图已加入「邀请函」的候选图，原定稿保留。' })
  expect(replyFor('放到资产库', '已加入全剧资产库。', write)).toBe('已加入全剧资产库。')
  expect(replyFor('放到资产库', '已加入全剧资产库。', created)).toContain('未收到')
})

it.each([
  ['如何整理画布？', '整理完成时会显示“已整理画布”。'],
  ['上次你删除节点了吗', '已删除节点。'],
  ['我之前说了什么', '上次完成后说的是“已创建节点”。'],
  ['帮我写图片提示词', '已生成图片提示词。'],
  ['保存资产卡提示词', '已保存提示词候选。'],
  ['修改节点', '上次已保存提示词。本轮尚未写入。'],
  ['保存到节点', '写入失败，节点已锁定。请先解锁。'],
  ['保存到节点', '仅供参考。\n\x60已保存提示词\x60\n「已保存提示词。」'],
  ['新建节点', '我已准备好分镜稿，确认后再创建节点。'],
  ['整理画布', '已检查，当前不需要整理画布。'],
  ['删除节点', '我没有删除任何节点。'],
  ['删除节点', '删除'],
  ['保存到节点', '保存'],
  ['翻译“已删除节点”', 'Deleted nodes.'],
  ['给我写一首以删除节点为主题的诗', '已删除节点，春风犹在。'],
  ['帮我写一段关于创建节点的文案', '已创建节点。'],
  ['生成图片', '已收到费用提醒，但没有收到新图片节点的完成回执。请先核对画布任务，避免重复生成。'],
])('does not rewrite queries, failures, drafts or examples in %s', (request, reply) => {
  expect(replyFor(request, reply, viewed)).toBe(reply)
})

it.each([
  ['能帮我删除选中的节点吗？', '已删除选中的节点。'],
  ['删除节点A', '节点A删掉了。'],
  ['删除节点A', '已删除节点A，你可以继续编辑。'],
  ['把节点A改名为雪山', '已将节点A改名为雪山。'],
  ['帮我生成一张海报', '已生成一张图片。'],
  ['删除节点A并创建节点B', '已完成。'],
])('checks polite and compound requests with no evidence for %s', (request, reply) => {
  expect(replyFor(request, reply)).toContain('未收到')
})

it('only confirms completed operations when a blanket reply covers several requests', () => {
  const request = '删除节点A并创建节点B'
  expect(replyFor(request, '已完成。', created)).toContain('已核实「创建节点」。本轮未收到「删除节点」')
  expect(replyFor(request, '已完成。', created, receipt('oxlyc_delete_nodes'))).toBe('已完成。')
  const deleted = receipt('oxlyc_delete_nodes', { message: '已删除 1 个节点' })
  expect(replyFor('先删除一个节点，再创建两个节点', '已完成。', created, deleted)).toContain('仅核实了 1 项')
  expect(replyFor('请新建一个节点，不要生成图片', '已完成。', created)).toBe('已完成。')
  expect(replyFor('不要生成图片，请新建一个节点', '已完成。', created)).toBe('已完成。')
})

it('checks selected node identities when an unnumbered request addresses the whole selection', () => {
  const request = '修改选中节点的提示词'
  const turn = { request, reply: '已完成。', selectedNodeIds: ['n', 'other', 'n'] }
  const edit = (id: string) => receipt('oxlyc_set_node_prompt', { id, references: [{ ...node, id }] })
  expect(verifiedTaskReply({ ...turn, events: [edit('n'), edit('outside')] })).toContain('仅核实了 1 项')
  expect(verifiedTaskReply({ ...turn, events: [edit('n'), edit('other')] })).toBe('已完成。')
  expect(verifiedTaskReply({ ...turn, request: '修改节点A的提示词', events: [edit('n')] })).toBe('已完成。')
})

it('counts distinct targets and never promotes a partial or duplicate receipt to a batch success', () => {
  const request = '把这两个节点的提示词都替换成雪山'
  const saved = receipt('oxlyc_set_node_prompt', { references: [node] })
  const retry = { ...saved, id: 'another' }
  expect(replyFor(request, '已修改两个节点的提示词。', saved, retry)).toContain('仅核实了 1 项')
  expect(replyFor(request, '已完成。', saved)).toContain('全部 2 项')
  expect(replyFor(request, '已修改一个节点的提示词。', saved)).toBe('已修改一个节点的提示词。')
  expect(replyFor(request, '已完成。', saved, { ...retry, references: [{ ...node, id: 'other' }] })).toBe('已完成。')
  expect(replyFor('创建节点', '已创建 2 个图片节点。', created)).toContain('仅核实了 1 项')
  expect(replyFor('删除三个节点', '已完成。', receipt('oxlyc_delete_nodes', { message: '已删除 2 个节点' }))).toContain('仅核实了 2 项')
  expect(replyFor('生成两张图片', '已生成两张图片。', generated)).toContain('避免重复生成')
  expect(replyFor('生成两张图片', '已完成。', { ...generated, resultIds: ['r1','r2'] })).toBe('已完成。')
})

it('accepts a file-only response only after a verified delivery, without counting it as image generation', () => {
  const file = receipt('oxlyc_deliver_file', { deliveredFile: { projectId: 'p', fileName: '对白.srt', bytes: 50 } })
  expect(() => assertCanvasReplyDelivered('', [file, { ...file, status: 'running' }])).not.toThrow()
  expect(replyFor('生成一张图片', '图片已生成。', file)).toContain('未收到')
  for (const invalid of [receipt('oxlyc_deliver_file'), { ...file, toolName: 'oxlyc_other' },
    { ...file, deliveredFile: { projectId: 'p', fileName: '../对白.srt', bytes: 50 } }]) {
    expect(() => assertCanvasReplyDelivered('', [invalid])).toThrow('没有返回正文')
  }
  expect(() => assertCanvasReplyDelivered('', [{ ...file, status: 'error' }])).toThrow('未完成')
})

it('treats an empty response as incomplete across providers, except when an actual result was delivered', () => {
  for (const text of ['', ' \n  ', '\t']) {
    expect(() => assertCanvasReplyDelivered(text, [])).toThrow('没有返回正文')
    expect(() => assertCanvasReplyDelivered(text, [viewed, planned])).toThrow('没有返回正文')
    expect(() => assertCanvasReplyDelivered(text, [notice])).toThrow('避免重复生成')
    expect(() => assertCanvasReplyDelivered(text, [{ ...created, status: 'error' }])).toThrow('未完成')
  }
  expect(() => assertCanvasReplyDelivered('明月照山川。', [])).not.toThrow()
  for (const event of [created, generated, switched, receipt('oxlyc_delete_nodes'),
    receipt('oxlyc_asset_prompt_rewrite', { promptPreview: true }),
    receipt('oxlyc_ask_user', { kind: 'question', question: { id: 'q', prompt: '选哪个？', options: [] } }),
  ]) expect(() => assertCanvasReplyDelivered('', [event])).not.toThrow()
})
