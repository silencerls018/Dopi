import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import type { GenerationCanvasNode as Node } from '../model/generationCanvasTypes'
import { applyCanvasChatActivity } from './canvasChatMessages'
import { captureCanvasResults } from './canvasResultMemory'
import { canvasResultMention, continuedNodeTargets, imageSource, recentImage, type TaskInput } from './canvasTaskHistory'
import { canvasTaskPlan } from './canvasTaskPlan'

const { live, project, publish, load } = vi.hoisted(() => ({
  live: vi.fn(), project: vi.fn(), publish: vi.fn(), load: vi.fn(),
}))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: live } }))
vi.mock('../../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: project } }))
vi.mock('../../dramaAssets/canvasCardPublication', () => ({ publishCanvasCardImage: publish }))
vi.mock('../../dramaAssets/persistence', () => ({ loadDramaLibrary: load }))

const scope = { projectId: 'project', canvasId: 'canvas' }
const card = { id: 'invitation', name: '邀请函' }
function image(id: string): Node {
  return { kind: 'image', id, title: '', position: { x: 0, y: 0 }, meta: { assetId: card.id },
    result: { type: 'image', id: id + '-result', createdAt: 1, url: 'oxlyc-local://asset/project/' + id + '.png' } }
}
const nodes = [image('A'), image('B'), image('C')]
const user: Message = { id: 'u', role: 'user', content: '画两张邀请函', canvasRequest: { canvasId: scope.canvasId } }
const reply: Message = { id: 'r', role: 'assistant', status: 'done', content: '第一张 A，第二张 B' }
const receipt = (...ids: string[]): CanvasChatActivity => ({
  id: 'generate-' + ids.join('-'), toolName: 'oxlyc_generate', status: 'done', label: '生成',
  references: ids.map(id => ({ ...scope, kind: 'node', id })), resultIds: ids.map(id => id + '-result'),
})

function restore(...events: CanvasChatActivity[]): Message {
  const message = events.reduce((m, e) => applyCanvasChatActivity(m, captureCanvasResults(e, scope), scope), reply)
  const saved = JSON.parse(JSON.stringify(message))
  return { ...reply, canvasActivity: sanitizeCanvasChatActivities(saved.canvasActivity),
    canvasReferences: sanitizeCanvasChatReferences(saved.canvasReferences) }
}
function request(text: string, history: Message[] = [user, restore(receipt('B', 'A'))]): TaskInput {
  return { ...scope, text, nodes, history, selected: [] }
}
async function run(input: TaskInput) {
  if (!input.selected.length) input.selected.push(...continuedNodeTargets(input))
  const remember = vi.fn(), report = vi.fn()
  const plan = canvasTaskPlan(input)
  const text = await plan.local?.({ remember, report, cancelled: () => false })
  return { text, plan, anchor: remember.mock.calls[0]?.[0], report: report.mock.calls[0]?.[0] }
}

beforeEach(() => {
  vi.clearAllMocks()
  live.mockReturnValue({ nodes })
  project.mockReturnValue({ projectId: scope.projectId, activeCanvasId: scope.canvasId })
  publish.mockResolvedValue({ finalized: true, changed: true, cardName: card.name, mediaKey: 'saved' })
  load.mockResolvedValue({ document: { library: { assets: [card] }, generation: {} }, revision: 1 })
})

describe('shared canvas image history', () => {
  it('uses card display order even when starts, completion, canvas order and prose disagree', async () => {
    const a = receipt('A'), b = receipt('B')
    const m = restore({ ...a, status: 'running' }, { ...b, status: 'running' }, b, a)
    expect(m.canvasActivity?.map(e => e.id)).toEqual([a.id, b.id])
    expect(m.canvasReferences?.map(r => r.id)).toEqual(['B', 'A'])
    const input = request('你刚画的第二张', [user, m])
    expect(continuedNodeTargets(input)).toEqual(['A'])
    const picked = await run(input)
    expect(picked.anchor).toMatchObject({ nodeId: 'A', resultId: 'A-result', cardId: card.id })
    expect(picked.report.references[0].id).toBe('A')
    expect(picked.plan.prompt).toBeUndefined()
    expect(publish).not.toHaveBeenCalled()
    const selected = { ...user, id: 'sel', content: input.text, canvasRequest: { ...user.canvasRequest!, task: picked.anchor } }
    await run(request('把这张设为定稿', [user, m, selected, { ...reply, canvasActivity: [picked.report] }]))
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'A', resultId: 'A-result', cardId: card.id, finalize: true }))
  })
  it('publishes exactly the second image from one batch and ignores read receipts and hidden history', async () => {
    const m = restore({ ...receipt('C'), toolName: 'oxlyc_read_canvas' }, { ...receipt('B','A'), resultIds: ['A-result', 'B-result'] })
    const input = request('把第２张设为定稿', [user, m])
    expect(recentImage(input)).toMatchObject({ nodeId: 'A', resultId: 'A-result' })
    await run(input)
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'A', resultId: 'A-result', finalize: true }))
  })
  it('verifies the chosen image after a progress question and a publication, without a second write', async () => {
    const history = [user, restore(receipt('B','A')), { ...user, id: 'progress', content: '现在进度怎么样？' }, reply]
    const saved = await run(request('把第二张设为定稿', history))
    const finalize = { ...user, id: 'save', content: '把第二张设为定稿', canvasRequest: { ...user.canvasRequest!, task: saved.anchor } }
    load.mockResolvedValueOnce({ document: { library: { assets: [card] }, generation: {
      [card.id]: { selected: { mediaKey: 'saved' } },
    } } })
    const status = await run(request('第二张入库了吗？', [...history, finalize, { ...reply, canvasActivity: [saved.report] }]))
    expect(status.text).toContain('当前定稿')
    expect(publish).toHaveBeenCalledTimes(1)
  })
  it('does not join two messages or reach past a newer paid attempt, switch or replacement', async () => {
    const generated = restore(receipt('A', 'B'))
    const text = '把第二张设为定稿'
    const next = { ...user, id: 'next' }
    for (const history of [
      [user, generated, next, restore(receipt('C'))],
      [user, generated, next, restore({ ...receipt('C'), kind: 'notice' })],
      [user, generated, next, restore({ ...receipt('C'), status: 'error' })],
      [user, generated, next, reply],
      [user, generated, { ...next, canvasRequest: { canvasId: 'other' } }, reply],
      [user, { ...generated, status: 'cancelled' as const }],
      [user, { ...reply, canvasActivity: [receipt('A', 'B')] }],
    ]) expect((await run(request(text, history))).text).toContain('当前画布')
    expect(publish).not.toHaveBeenCalled()
  })
  it('rejects changed or missing result ids, new card binding, conflicting live selection and delayed delivery', async () => {
    const input = request('把你刚画的第二张设为定稿')
    const changed = { ...nodes[0], result: { ...nodes[0].result!, id: 'changed' } }
    for (const delta of [
      { selected: ['B'] }, { selected: ['A', 'C'] }, { attachedId: 'C' }, { projectId: 'other' }, { canvasId: 'other' },
      { nodes: [nodes[1], changed] }, { nodes: [nodes[1], { ...nodes[0], meta: { assetId: 'new-card' } }] },
      { nodes: [nodes[1]] }, { nodes: [nodes[0]] , text: '把第三张设为定稿' },
    ]) expect((await run({ ...input, selected: [], ...delta })).text).toBeTruthy()
    live.mockReturnValue({ nodes: [changed, nodes[1]] })
    expect((await run({ ...request(input.text), nodes: [changed, nodes[1]] })).text).toContain('变化')
    expect(publish).not.toHaveBeenCalled()
  })
  it('records a recovered delivery using the background snapshot and never reads another canvas with the same ids', () => {
    project.mockReturnValue({ projectId: scope.projectId, activeCanvasId: 'other', canvases: [{ id: scope.canvasId, snapshot: { nodes } }] })
    const m = restore({ ...receipt('C','B'), toolName: 'oxlyc_generation_task' })
    expect(continuedNodeTargets(request('调整你刚画的第二张的提示词', [user, m]))).toEqual(['B'])
    expect(live).not.toHaveBeenCalled()
  })
  it('keeps user attachment ordinals separate, without restoring files or substituting a generated image', async () => {
    const files = nodes.slice(1).map(n => ({ id: n.id, kind: 'image' as const, contentType: 'image/png',
      url: n.result!.url, fileName: n.id + '.png', source: { ...scope, nodeId: n.id } }))
    const input = request('我给你的第二个附件')
    expect(canvasResultMention({ ...input, fresh: true, attachments: files })?.anchor?.nodeId).toBe('C')
    expect(canvasResultMention({ ...input, text: '你给我画的第二张' })?.anchor?.nodeId).toBe('A')
    const old = { ...user, attachments: files.map(f => ({ ...f, status: 'ready' as const })) }
    const missing = await run(request('把我发的第二张设为定稿', [old, restore(receipt('B', 'A'))]))
    expect(missing.text).toContain('重新附上')
    await run({ ...request('把你刚画的第二张设为定稿'), fresh: true, attachments: files })
    await run({ ...request('把第二张设为定稿'), fresh: true, attachments: files.map(f => ({ ...f, source: undefined })) })
    expect(publish).not.toHaveBeenCalled()
  })
  it('rejects a linked source after its image changed, including on an explicit repeat', () => {
    const original: Message = { ...user, content: '把资产库里的邀请函道具改成这个形状，用这张图做底图，然后用豆包再给我重新生成一个',
      attachments: [{ id: 'file', url: nodes[0].result!.url, kind: 'image', fileName: 'file.png', contentType: 'image/png',
        source: { ...scope, nodeId: 'A' }, status: 'ready' }] }
    const input = request('生成啊', [original, reply])
    expect(imageSource(input, user.id)).toBe(original)
    expect(imageSource({ ...input, nodes: [image('B')] }, user.id)).toBeUndefined()
    expect(imageSource({ ...input, nodes: [{ ...image('B'), id: 'A' }] }, user.id)).toBeUndefined()
  })
  it.each(['继续画第二张', '帮我生成第二张', '新建第二张图片节点', '把第二个节点改名', '第三条'])(
    'does not interpret a new request or a different kind of ordinal as a reference in %s', text => {
      expect(canvasResultMention(request(text))).toBeUndefined()
      expect(continuedNodeTargets(request(text))).toEqual([])
    })
  it.each(['继续', '到什么进度了？', '第二张入库了吗？', '别把第二张设为定稿', '怎么把第二张设为定稿？'])(
    'does not infer a write or generation from %s', async text => {
      const response = await run(request(text))
      expect(response.plan.prompt).toBeUndefined()
      expect(publish).not.toHaveBeenCalled()
    })
})
