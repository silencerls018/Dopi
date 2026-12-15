import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyBlockingFrame, type SceneBlockingBridge, type SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'
import { hydrateProjectCanvases, useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import type { GenerationCanvasNode } from './model/generationCanvasTypes'
import { captureGenerationOrigin } from './runner/generationOwner'
import { prepareCanvasShot } from './runner/sceneBlocking'
import { startShotReferenceSync } from './shotReferenceSync'
import { useShotBlockingBadges } from './nodes/shotBlockingBadgeStore'
import { getDesktopBridge } from '../../desktop/bridge'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
const prompt = '[素材引用]\n@图1 球员。\n\n[镜头运动]\n平移。'
const video: GenerationCanvasNode = { id: 'v', title: '镜头 01', kind: 'video', prompt, position: { x: 10, y: 10 } }
const canvas = useGenerationCanvasStore.getState
let stop: (() => void) | undefined
const scene = (id: string, position: string): SceneBlockingSnapshot => ({ sceneId: id, readyA: false, readyB: false,
  record: { sceneId: id, revision: 1, movement: '', bindings: { 'scene-default': 'A' }, A: { ...emptyBlockingFrame(), description: position }, B: emptyBlockingFrame() } })
const settle = () => vi.advanceTimersByTimeAsync(180)
function fixture(inspect: SceneBlockingBridge['inspect']) {
  let notify: Parameters<SceneBlockingBridge['onChanged']>[0] = () => {}
  const api = { inspect, onChanged: (cb: typeof notify) => { notify = cb; return () => {} } } as SceneBlockingBridge
  vi.mocked(getDesktopBridge).mockReturnValue({ sceneBlocking: api } as unknown as ReturnType<typeof getDesktopBridge>)
  stop = startShotReferenceSync('project', api, () => true)
  return () => notify({ projectId: 'project', sceneId: '01', revision: 2 })
}
beforeEach(() => {
  vi.useFakeTimers()
  const payload = createDefaultWorkbenchProjectPayload()
  payload.activeGenerationCanvasId = 'a'
  payload.generationCanvases = ['a', 'b'].map(id => ({ id, name: id, createdAt: 1, updatedAt: 1,
    snapshot: { ...payload.generationCanvas, nodes: [video] } }))
  canvas().restoreSnapshot(hydrateProjectCanvases('project', payload))
})
afterEach(() => { stop?.(); stop = undefined; vi.useRealTimers(); vi.clearAllMocks() })

describe('visible video shot references', () => {
  it('refreshes an old duplicated scene cue in both the editor and the outgoing video prompt', async () => {
    const layout = '订婚宴洗手间隔间：Valeria 坐在洗手台台面上面向镜面，Mateo 站在台前正面相对，Julian 在帘外半步处'
    const room = '；镜面位于中部远区；洗手台位于中部远区；幕帘位于右侧中区；宴会厅一侧位于右侧远区'
    const actors = '；Valeria位于中部远区，面向后方；Mateo位于中部中区，面向前方；Julian位于右侧中区，面向左方'
    const ending = '。方位以场地为准，按本镜机位和出场时点拍摄，造型、服装和道具沿用本镜素材。'
    const note = '如引用站位图，该图只用于说明人物站位。图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。'
    const assetSection = '[素材引用]\n@图1 洗手间。\n本镜站位（自动同步）：起止站位相同：'
    const authored = '\n\n[镜头运动]\n平移。'
    const oldPrompt = assetSection + layout + room + actors + ending + authored
    const board = scene('01', layout)
    Object.assign(board.record!.A, {
      anchors: [{ label: '镜面', x: 50, y: 20 }, { label: '洗手台', x: 50, y: 20 }, { label: '幕帘', x: 80, y: 50 }, { label: '宴会厅一侧', x: 80, y: 20 }],
      actors: [{ id: 'valeria', name: 'Valeria', x: 50, y: 20, facing: 0 }, { id: 'mateo', name: 'Mateo', x: 50, y: 50, facing: 180 },
        { id: 'julian', name: 'Julian', x: 80, y: 50, facing: 270 }],
    })
    canvas().updateNodePrompt('v', oldPrompt)
    const notify = fixture(async () => board)
    await settle()
    const expected = assetSection + layout + room + '；Julian面向左方' + ending + note + authored
    const node = () => canvas().nodes.find(n => n.id === 'v')!
    expect(node().prompt).toBe(expected)
    const next = await prepareCanvasShot({ ...node(), prompt: oldPrompt }, captureGenerationOrigin('v'), canvas().nodes)
    expect(next.node.prompt).toBe(expected)
    notify()
    await settle()
    expect(node().prompt).toBe(expected)
  })

  it('replaces the synchronized excerpt only on shots that actually use a completed drawing', async () => {
    const picture = { id: 'finished', type: 'image' as const, url: 'https://fixture.test/drawing.png', createdAt: 1 }
    const pinned = '@[asset:' + encodeURIComponent(picture.url) + '] 手画站位图'
    const authored = '[素材引用]\n' + pinned + '\n手写调度：人物留在桌边。\n[对白]\n“请坐。”'
    const stale = authored.replace(pinned, pinned + '\n本镜站位（自动同步）：结束站位：旧位置。')
    const nodes: GenerationCanvasNode[] = [
      { ...video, prompt: stale },
      { ...video, id: 'reused', prompt },
      { ...video, id: 'pending', prompt },
      { id: 'drawing', kind: 'image', title: '手画站位图', position: video.position, result: picture,
        meta: { sceneDraftKey: 'shot-blocking:v', blockingForVideoNodeId: 'v' } },
      { id: 'draft', kind: 'image', title: '待画', position: video.position,
        meta: { sceneDraftKey: 'shot-blocking:pending', blockingForVideoNodeId: 'pending' } },
    ]
    canvas().restoreSnapshot({ ...canvas().readDocumentSnapshot(), nodes, edges: [
      { id: 'reuse', source: 'drawing', target: 'reused', mode: 'character_ref' },
      { id: 'pending', source: 'draft', target: 'pending', mode: 'character_ref' },
    ] })
    fixture(async () => scene('01', '球员在门口'))
    await settle()
    const byId = (id: string) => canvas().nodes.find(node => node.id === id)!
    expect(byId('v').prompt).toBe(authored)
    expect(byId('reused').prompt).toBe(prompt)
    expect(byId('pending').prompt).toContain('本镜站位（自动同步）：')
    expect(useShotBlockingBadges.getState().canvases.get('a')?.get('v')?.detail).toContain('球员在门口')
    const submitted = await prepareCanvasShot({ ...byId('v'), prompt: stale }, captureGenerationOrigin('v'), canvas().nodes, canvas().edges)
    expect(submitted.node.prompt).toBe(authored)
    canvas().disconnectEdge('reuse')
    await settle()
    expect(byId('reused').prompt).toContain('本镜站位（自动同步）：')
    expect(byId('v').prompt).toBe(authored)
  })

  it('shows each shot’s linked ends on its own canvas even before a prompt exists, and flags a broken cut', async () => {
    const two = canvas().addNode({ kind: 'video', title: '镜头 02', prompt: '' })
    const board = scene('01', '林岚在门口')
    board.readyA = true
    board.readyB = true
    board.record!.B.description = '林岚在窗边'
    board.record!.movement = '林岚走到窗边'
    board.record!.shotEndpoints = { v: { end: 'A' }, [two.id]: { start: { fromShotId: 'v' }, end: 'B' } }
    const notify = fixture(async ({ canvasId }) => canvasId === 'a' ? board : scene('07', '队长在长椅旁'))
    const badges = (id: string) => useShotBlockingBadges.getState().canvases.get(id)
    await settle()
    expect(badges('a')?.get(two.id)).toMatchObject({ opening: '接上镜·A图', closing: 'B图' })
    expect(badges('b')?.get('v')?.detail).toContain('队长在长椅旁')
    expect(canvas().nodes.find(n => n.id === two.id)?.prompt || '').toBe('')
    canvas().updateNode('v', { title: '镜头 04' })
    await settle()
    expect(badges('a')?.get(two.id)).toMatchObject({ opening: '待核对', closing: 'B图' })
    expect(badges('a')?.get(two.id)?.detail).toContain('镜序已改变')
    canvas().updateNode('v', { title: '镜头 01' })
    board.record!.shotEndpoints.v = { end: 'none' }
    notify()
    await settle()
    expect(badges('a')?.get('v')?.closing).toBe('不用站位')
    expect(badges('a')?.get(two.id)).toMatchObject({ opening: '接上镜·无站位', closing: 'B图' })
  })

  it('keeps scripts intact in ordinary shots and resolves the ending only when specifically assigned to the script', async () => {
    const base = '【素材引用】\n@图1 走廊。\n【剧本原文】\n'
    const one = base + '林岚站在门口。林岚走到窗边停下。'
    const two = base + '林岚站在窗边。林岚走到长椅旁。'
    canvas().updateNodePrompt('v', one)
    const other = canvas().addNode({ kind: 'video', title: '镜头 02', prompt: two })
    const plan = scene('01', '未选的场次站位')
    plan.record!.bindings = {}
    const change = fixture(async () => plan)
    await settle()
    const first = () => canvas().nodes.find(n => n.id === 'v')!.prompt!
    const second = () => canvas().nodes.find(n => n.id === other.id)!
    expect(first()).toBe(one)
    expect(second().prompt).toBe(two)
    expect((await prepareCanvasShot(second(), captureGenerationOrigin('镜头02'), canvas().nodes)).node.prompt).toBe(two)
    plan.record!.shotEndpoints = { [other.id]: { end: 'script' } }
    change()
    await settle()
    expect(second().prompt).toMatch(/结束站位：.*长椅旁.*\n【剧本原文】/u)
    expect(first()).toBe(one)
    canvas().updateNodePrompt(other.id, two.replace('长椅旁', '门口'))
    await settle()
    expect(second().prompt).toMatch(/结束站位：.*门口.*\n【剧本原文】/u)
    expect(first()).toContain('到窗边')
    const submission = await prepareCanvasShot(second(), captureGenerationOrigin('镜头02'), canvas().nodes)
    expect(submission.node.prompt).toBe(second().prompt)
  })

  it('backfills active and inactive canvases, preserves edits, updates added nodes, and removes invalidated cues', async () => {
    let a = scene('01', '甲在左侧')
    const inspect = vi.fn<SceneBlockingBridge['inspect']>(async q => q.canvasId === 'a' ? a : scene('07', '乙在门口'))
    const change = fixture(inspect)
    await settle()
    const text = () => canvas().nodes.find(n => n.id === 'v')!.prompt!
    const background = () => useProjectCanvasStore.getState().canvases.find(c => c.id === 'b')!.snapshot.nodes[0].prompt!
    expect(text()).toMatch(/@图1 球员。\n本镜站位（自动同步）：.*甲在左侧.*\n\n\[镜头运动\]\n平移。/u)
    expect(background()).toContain('乙在门口')
    expect(background()).not.toContain('甲在左侧')
    const alreadyWritten = text()
    const prepared = await prepareCanvasShot(canvas().nodes[0], captureGenerationOrigin('镜头 01'), canvas().nodes)
    expect(prepared.node.prompt).toBe(alreadyWritten)
    const reads = inspect.mock.calls.length
    const edited = prompt.replace('平移。', '停在队长面前。')
    canvas().updateNodePrompt('v', edited)
    const newNode = canvas().addNode({ kind: 'video', title: 'MD 节点 02', prompt: '推近球门' })
    const blank = canvas().addNode({ kind: 'video', prompt: '' })
    await settle()
    expect(text()).toContain('停在队长面前。')
    expect(canvas().nodes.find(n => n.id === newNode.id)?.prompt).toContain('甲在左侧')
    expect(canvas().nodes.find(n => n.id === blank.id)?.prompt || '').toBe('')
    expect(inspect).toHaveBeenCalledTimes(reads)
    a = scene('01', '甲在右侧')
    change()
    await settle()
    expect(text()).toContain('甲在右侧')
    expect(text()).not.toContain('甲在左侧')
    expect(text().split('本镜站位（自动同步）：')).toHaveLength(2)
    a = { ...a, record: null }
    change()
    await settle()
    expect(text()).toBe(edited)
    expect(canvas().nodes.find(n => n.id === newNode.id)?.prompt).toBe('推近球门')
    const stable = canvas().persistRevision
    await settle()
    expect(canvas().persistRevision).toBe(stable)
  })

  it('discards late reads after remapping and never fills a video explicitly belonging to another scene', async () => {
    let late!: (value: SceneBlockingSnapshot) => void
    let first = true
    const change = fixture(async q => {
      if (q.canvasId === 'a' && first) { first = false; return new Promise(resolve => { late = resolve }) }
      return scene(q.canvasId === 'a' ? '07' : '02', '新位置')
    })
    await settle()
    canvas().updateNode('v', { title: 'SCENE 01 · 镜头 01' })
    change()
    await settle()
    late(scene('01', '过期位置'))
    await settle()
    expect(canvas().nodes[0].prompt).toBe(prompt)
    canvas().updateNode('v', { title: 'SCENE 07 · 镜头 01' })
    await settle()
    expect(canvas().nodes[0].prompt).toContain('新位置')
    expect(canvas().nodes[0].prompt).not.toContain('过期位置')
  })

  it('keeps ordinary action and camera prose intact even if an old inferred scene cue was saved', async () => {
    const moving = scene('01', '甲在门口')
    moving.record!.bindings = {}
    moving.record!.movement = '甲走到长椅旁'
    moving.record!.B.description = '甲在长椅旁'
    fixture(async () => moving)
    const authored = prompt.replace('平移。', '表现走位过程。')
    const added = canvas().addNode({ kind: 'video', title: '临时镜段', prompt: authored.replace('球员。', '球员。\n本镜站位（自动同步）：甲在门口。') })
    const current = () => canvas().nodes.find(n => n.id === added.id)!.prompt!
    await settle()
    expect(current()).toBe(authored)
    const revised = authored.replace('表现走位过程。', '拍调度后站位。')
    canvas().updateNodePrompt(added.id, revised)
    await settle()
    expect(current()).toBe(revised)
  })
})
