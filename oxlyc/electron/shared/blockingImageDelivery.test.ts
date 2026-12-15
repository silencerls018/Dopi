import { expect, it, vi } from 'vitest'
import { captureBlockingImage, deliverBlockingImage } from './blockingImageDelivery'
import { emptyBlockingFrame, type SceneBlockingSnapshot } from './sceneBlocking'

function setup() {
  const snapshot: SceneBlockingSnapshot = { sceneId: '01', readyA: false, readyB: false,
    record: { sceneId: '01', canvasId: 'canvas', revision: 1, A: { ...emptyBlockingFrame(), prompt: '站位图' },
      B: emptyBlockingFrame(), movement: '', bindings: {}, source: { revision: 'first' } } }
  const bridge = { inspect: vi.fn(async () => structuredClone(snapshot)), adoptImage: vi.fn(async () => snapshot) }
  const capture = (prompt = '站位图', planPrompt?: string, preview?: Parameters<typeof captureBlockingImage>[5]) =>
    captureBlockingImage({ sceneBlockingSceneId: '01', sceneBlockingSlot: 'A', sceneBlockingPlanPrompt: planPrompt }, prompt,
      'project', 'canvas', bridge.inspect, preview)
  return { snapshot, bridge, capture }
}

it('checks the scene and canvas before generating even when the node has its own prompt', async () => {
  const { snapshot, capture } = setup()
  snapshot.sourceIssue = '剧本被修改'
  await expect(capture('画布改词')).rejects.toThrow('剧本被修改')
  delete snapshot.sourceIssue
  snapshot.record!.canvasId = 'other-canvas'
  await expect(capture('画布改词')).rejects.toThrow('核对本节点与场次画布的关联')
})

it('follows a revised scene plan for an untouched draft and preserves edits on current and legacy nodes', async () => {
  const { snapshot, capture } = setup()
  snapshot.record!.A.prompt = '新的摆位'
  await expect(capture('站位图', '站位图')).resolves.toMatchObject({ prompt: '新的摆位', plan: { prompt: '新的摆位' } })
  await expect(capture('画布改词', '站位图')).resolves.toEqual({ prompt: '画布改词' })
  await expect(capture('画布改词')).resolves.toEqual({ prompt: '画布改词' })
})

it('rereads the saved plan if a local template preview crosses a revision', async () => {
  const { snapshot, capture, bridge } = setup()
  const prompt = '单幅场次站位图，带朝向的人形色块'
  Object.assign(snapshot.record!.A, { prompt, promptOrigin: 'local' })
  const preview = vi.fn(async () => {
    snapshot.record!.revision = 2
    return { revision: 2, A: { prompt: '更新后的本地绘图词', description: '' } }
  })
  await expect(capture(prompt, prompt, preview)).resolves.toMatchObject({ prompt: '更新后的本地绘图词',
    plan: { prompt, renderedLocalPrompt: '更新后的本地绘图词', snapshot: { record: { revision: 2 } } } })
  expect(bridge.inspect).toHaveBeenCalledTimes(2)
})

it('adopts after an unrelated shot binding edit but keeps a late image out of a newer script revision', async () => {
  const { snapshot, capture, bridge } = setup()
  const plan = (await capture())!.plan!
  snapshot.record!.revision = 2
  snapshot.record!.bindings.shot = 'A'
  await deliverBlockingImage(plan, 'saved.png', bridge)
  expect(bridge.adoptImage).toHaveBeenCalledWith({ projectId: 'project', canvasId: 'canvas', sceneId: '01', slot: 'A', expectedRevision: 2, url: 'saved.png' })
  snapshot.record!.source = { revision: 'second' }
  await expect(deliverBlockingImage(plan, 'old.png', bridge)).rejects.toThrow('原站位已更新')
  expect(bridge.adoptImage).toHaveBeenCalledTimes(1)
})
