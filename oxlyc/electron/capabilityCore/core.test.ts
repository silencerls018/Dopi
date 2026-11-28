import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  addProjectNodes,
  connectProjectNodes,
  createNamedProject,
  deleteProjectNodes,
  generateOnProject,
  listAllProjects,
  readProjectCanvas,
  referencesFromEdges,
  setProjectNodePrompt,
} from './core'
import { createDiskGateway, type PlanConfirmInfo, type ProjectGateway } from './gateway'
import { readGenerationActivity } from './rendererBridge'
import { dispatch } from './dispatcher'
import { normalizeSnapshot, type CanvasSnapshot } from './canvasGraph'
import { activateSceneFolder } from '../workspace/sceneFolder'
import { writeAsset } from '../assets/projectAssetStore'
import { listPendingGenerationDeliveries, readGenerationDelivery } from './generationDeliveries'

describe('referencesFromEdges（连参考边=喂参考图，headless 兜底）', () => {
  const snap = {
    nodes: [
      { id: 'a', kind: 'image', result: { url: 'oxlyc-local://a.png' } },
      { id: 'b', kind: 'image' },
      { id: 'c', kind: 'image', url: 'oxlyc-local://c.png' },
    ],
    edges: [
      { id: 'e1', source: 'a', target: 'b', mode: 'reference', order: 1 },
      { id: 'e2', source: 'c', target: 'b', mode: 'character_ref', order: 0 },
    ],
    groups: [],
    selectedNodeIds: [],
  } as never
  it('收集指向目标节点的参考类入边的源资产，按 order 排', () => {
    expect(referencesFromEdges(snap, 'b')).toEqual(['oxlyc-local://c.png', 'oxlyc-local://a.png'])
  })
  it('无入边目标返回空', () => {
    expect(referencesFromEdges(snap, 'a')).toEqual([])
  })
  it('非参考类边（first_frame 等）不计入此兜底', () => {
    const s = { ...(snap as object), edges: [{ id: 'e', source: 'a', target: 'b', mode: 'first_frame', order: 0 }] } as never
    expect(referencesFromEdges(s, 'b')).toEqual([])
  })
})

const tempRoots: string[] = []
let mockedDocumentsRoot = ''
let mockedUserDataRoot = ''

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'documents') return mockedDocumentsRoot
      return mockedUserDataRoot
    },
    getAppPath: () => process.cwd(),
  },
}))

function makeTempDir(name = 'oxlyc-capcore-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  tempRoots.push(dir)
  return dir
}

beforeEach(() => {
  mockedDocumentsRoot = makeTempDir('oxlyc-capcore-documents-')
  mockedUserDataRoot = makeTempDir('oxlyc-capcore-user-data-')
  delete process.env.OXLYC_PROJECTS_DIR
})

afterEach(() => {
  delete process.env.OXLYC_PROJECTS_DIR
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

describe('capabilityCore/core (磁盘网关：直写 project.json)', () => {
  it('建项目 → 加节点 → 连线 → 改提示词 → 读画布，全程落盘且重读一致', async () => {
    const project = createNamedProject('能力核测试项目')
    expect(project.id).toBeTruthy()
    expect(listAllProjects().some((item) => item.id === project.id)).toBe(true)
    const gateway = createDiskGateway(project.id)

    const { ids } = await addProjectNodes(gateway, [
      { kind: 'text', prompt: '一句产品脚本' },
      { kind: 'image', title: '镜头 1' },
    ])
    expect(ids).toHaveLength(2)

    const connected = await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1], mode: 'reference' }])
    expect(connected.edgeIds).toHaveLength(1)
    expect(connected.skipped).toHaveLength(0)

    const prompted = await setProjectNodePrompt(gateway, ids[1], '电影感写实，黄昏光线')
    expect(prompted.changed).toBe(true)

    // 重新读（从盘）—— 验证持久化往返一致。
    const canvas = await readProjectCanvas(createDiskGateway(project.id))
    expect(canvas.nodes).toHaveLength(2)
    expect(canvas.edges).toHaveLength(1)
    const shot = canvas.nodes.find((node) => node.id === ids[1])
    expect(shot?.prompt).toBe('电影感写实，黄昏光线')
  })

  it('方案门（Phase B）：≥2 节点弹门确认，批准落画布 / 拒绝不落回 cancelled / 单节点不弹', async () => {
    function mockGateway(planApproved: boolean) {
      const planCalls: PlanConfirmInfo[] = []
      let applyCount = 0
      const gateway: ProjectGateway = {
        readDoc: async () => ({ nodes: [], edges: [] }),
        apply: async () => { applyCount += 1 },
        confirmSpend: async () => null,
        confirmPlan: async (info) => { planCalls.push(info); return planApproved },
      }
      return { gateway, planCalls, getApplyCount: () => applyCount }
    }

    // 批准 → 落画布，方案门带对齐的 nodeCount/titles/projectId。
    const approved = mockGateway(true)
    const okRes = await addProjectNodes(approved.gateway, [{ kind: 'image', title: '镜 1' }, { kind: 'image', title: '镜 2' }], 'proj-1')
    expect(approved.planCalls).toHaveLength(1)
    expect(approved.planCalls[0]).toMatchObject({ nodeCount: 2, projectId: 'proj-1', titles: ['镜 1', '镜 2'] })
    expect(okRes.ids).toHaveLength(2)
    expect(okRes.cancelled).toBeUndefined()
    expect(approved.getApplyCount()).toBe(1)

    // 拒绝 → 不落画布（apply 零调用）、回 cancelled。
    const rejected = mockGateway(false)
    const noRes = await addProjectNodes(rejected.gateway, [{ kind: 'image' }, { kind: 'video' }], 'proj-1')
    expect(rejected.planCalls).toHaveLength(1)
    expect(noRes.cancelled).toBe(true)
    expect(noRes.ids).toEqual([])
    expect(rejected.getApplyCount()).toBe(0)

    // 单节点不算「方案」→ 不弹门，直落。
    const single = mockGateway(true)
    const oneRes = await addProjectNodes(single.gateway, [{ kind: 'image', title: '一张图' }], 'proj-1')
    expect(single.planCalls).toHaveLength(0)
    expect(oneRes.ids).toHaveLength(1)
  })

  it('删节点连带清边，落盘后边为空', async () => {
    const project = createNamedProject('删节点测试')
    const gateway = createDiskGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image' }, { kind: 'video' }])
    await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1] }])
    const removed = await deleteProjectNodes(gateway, [ids[0]])
    expect(removed.deleted).toEqual([ids[0]])
    const canvas = await readProjectCanvas(createDiskGateway(project.id))
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.edges).toHaveLength(0)
  })

  it('generate 构造正确请求体（注入 runTask 不打 vendor）并把结果落回节点', async () => {
    const project = createNamedProject('生成测试')
    const captured: Array<{ vendor: string; request: unknown }> = []
    const fakeRunTask = async (payload: { vendor: string; request: unknown }) => {
      captured.push(payload)
      return {
        id: 'task-xyz',
        status: 'succeeded',
        assets: [{ type: 'image', url: 'oxlyc-local://asset/p/img.png', providerUrl: 'https://cdn/img.png' }],
      }
    }

    const out = await generateOnProject(
      { projectId: project.id, intent: 'image', prompt: '一只赛博朋克猫', vendor: 'apimart', modelKey: 'seedream-4', references: ['https://cdn/ref.png'] },
      createDiskGateway(project.id),
      fakeRunTask,
    )

    expect(out.status).toBe('succeeded')
    expect(captured).toHaveLength(1)
    // 请求体：高层 TaskRequest，extras 带 modelKey/projectId/nodeId/referenceImages，kind 由 intent 推。
    const req = captured[0].request as { kind: string; prompt: string; extras: Record<string, unknown> }
    expect(captured[0].vendor).toBe('apimart')
    // ⚠️ 这条**曾经断言 text_to_image**——本用例明明传了 references，却把「参考图被丢掉」写成了规范，
    // 于是 bug 有测试保护、一直没人发现。真生成实测才暴露：喂「橘猫戴红围巾坐雪景窗台」的照片说
    // 「把围巾改成蓝色」，出来的是另一只白猫的插画（火山 Seedream 与 apimart 两条路都中招）。
    // 带参考图 = 改图，与 video 那支对称。
    expect(req.kind).toBe('image_edit')
    expect(req.prompt).toBe('一只赛博朋克猫')
    expect(req.extras.modelKey).toBe('seedream-4')
    expect(req.extras.projectId).toBe(project.id)
    expect(req.extras.nodeId).toBe(out.nodeId)
    expect(req.extras.referenceImages).toEqual(['https://cdn/ref.png'])

    // 结果落回节点：重读画布该节点 hasResult。
    const canvas = await readProjectCanvas(createDiskGateway(project.id))
    expect(canvas.nodes.find((node) => node.id === out.nodeId)?.hasResult).toBe(true)
  })

  it('confirms and submits the asset prompt accepted by the renderer when the video is queued', async () => {
    const project = createNamedProject('视频素材引用确认')
    const draft = '[素材引用]\n@钥匙 钥匙；\n\n[剧本原文]\n她转动钥匙。'
    const accepted = '[素材引用]\n@[asset:project%3A%2F%2Fkey] 旧铜钥匙；\n\n[剧本原文]\n她转动钥匙。'
    let current = normalizeSnapshot({ nodes: [], edges: [] })
    const confirmSpend = vi.fn(async () => 'fixture-grant')
    const gateway: ProjectGateway = {
      readDoc: async () => structuredClone(current),
      apply: async next => {
        current = structuredClone(next)
        const queued = current.nodes.find(node => node.status === 'queued')
        if (queued) {
          expect(queued.prompt).toBe(draft)
          queued.prompt = accepted
        }
      },
      confirmPlan: async () => true,
      confirmSpend,
    }
    const runTask = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    const result = await generateOnProject({ projectId: project.id, intent: 'video', prompt: draft, vendor: 'fixture', modelKey: 'video' }, gateway, runTask)

    expect(result.status).toBe('succeeded')
    expect(confirmSpend).toHaveBeenCalledTimes(1)
    expect(confirmSpend).toHaveBeenCalledWith(expect.objectContaining({ nodeId: result.nodeId, prompt: accepted }))
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(runTask).toHaveBeenCalledWith({ vendor: 'fixture', request: expect.objectContaining({
      prompt: accepted, extras: expect.objectContaining({ nodeId: result.nodeId, grantId: 'fixture-grant' }),
    }) })
    expect(current.nodes.find(node => node.id === result.nodeId)?.prompt).toBe(accepted)
  })

  it('generate：image + 没有参考图 → text_to_image（别反过来把纯文生也当改图）', async () => {
    const project = createNamedProject('纯文生图意图测试')
    let kind = ''
    await generateOnProject(
      { projectId: project.id, intent: 'image', prompt: '一只赛博朋克猫', vendor: 'apimart', modelKey: 'seedream-4' },
      createDiskGateway(project.id),
      async (payload) => {
        kind = (payload.request as { kind: string }).kind
        return { id: 't', status: 'succeeded', assets: [] }
      },
    )
    expect(kind).toBe('text_to_image')
  })

  it('keeps the generated file in the bound scene when the active folder changes before the provider returns', async () => {
    const project = createNamedProject('生成素材归属')
    const disk = createDiskGateway(project.id)
    const gateway: ProjectGateway = { ...disk, readDoc: async () => normalizeSnapshot({ ...await disk.readDoc(), capabilitySceneName: '1-1' }) }
    activateSceneFolder(project.id, '1-1')
    let filePath = ''
    const output = await generateOnProject({
      projectId: project.id, intent: 'image', prompt: '车站', title: '远景', vendor: 'fixture', modelKey: 'image',
      params: { sceneName: '另一场', nodeTitle: '另一节点', deferAssetLocalization: true },
    }, gateway, async ({ request }) => {
      expect(request).toMatchObject({ extras: { projectId: project.id, nodeId: expect.any(String),
        sceneName: '1-1', nodeTitle: '远景', deferAssetLocalization: false } })
      activateSceneFolder(project.id, '1-2')
      return { id: 'provider-task', status: 'queued' }
    }, async poll => {
      expect(poll).toMatchObject({ projectId: project.id, nodeId: expect.any(String),
        sceneName: '1-1', nodeTitle: '远景', deferAssetLocalization: false })
      const asset = writeAsset(project.id, Buffer.from('frame'), 'frame.png', 'image/png', {
        kind: 'generated', ownerNodeId: poll.nodeId, nodeTitle: poll.nodeTitle, sceneName: poll.sceneName,
      }) as { data: { relativePath: string; url: string; absolutePath: string } }
      filePath = asset.data.relativePath
      expect(fs.existsSync(asset.data.absolutePath)).toBe(true)
      return { result: { id: 'provider-task', status: 'succeeded', assets: [{ type: 'image', url: asset.data.url }] } }
    })
    expect(output.status).toBe('succeeded')
    expect(filePath.split('/')).toContain('1-1')
    expect(filePath.split('/')).not.toContain('1-2')
  })

  it('scoped generation uses the queued snapshot as the next write baseline and preserves edits during confirmation', async () => {
    const project = createNamedProject('生成版本校验')
    let current: CanvasSnapshot = { capabilityCanvasId: 'canvas-one', nodes: [{ id: 'image', kind: 'image', title: '飞船', prompt: 'old', position: { x: 0, y: 0 }, status: 'idle' }], edges: [], groups: [] }
    const gateway: ProjectGateway = {
      readDoc: async () => structuredClone(current),
      apply: async (next, expected) => {
        expect(expected).toEqual(current)
        current = structuredClone(next)
      },
      confirmPlan: async () => true,
      confirmSpend: async () => {
        current.nodes[0].position = { x: 100, y: 200 }
        return 'grant'
      },
    }
    const runTask = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'https://fixture/image.png' }] }))
    const result = await dispatch('generate', { projectId: project.id, expectedCanvasId: 'canvas-one', nodeId: 'image', prompt: 'new', vendor: 'fixture', modelKey: 'image' }, { makeGateway: () => gateway, runTask })
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(current.nodes[0]).toMatchObject({ position: { x: 100, y: 200 }, prompt: 'new', status: 'success' })
  })

  it('returns the provider failure reason to the agent and persists it on the node', async () => {
    const project = createNamedProject('生成错误回传')
    const gateway = createDiskGateway(project.id)
    const error = '校验失败：params.count=1 不符合当前模型 schema 允许范围'
    const result = await generateOnProject({ projectId: project.id, prompt: '飞船', vendor: 'libtv-live', modelKey: 'mj-v8.2' }, gateway,
      async () => {
        expect(readGenerationActivity()).toEqual([{ projectId: project.id, canvasId: 'canvas-1-1' }])
        return { status: 'failed', assets: [], error }
      })
    expect(readGenerationActivity()).toEqual([])
    expect(result).toMatchObject({ status: 'failed', error })
    expect((await gateway.readDoc()).nodes.find(node => node.id === result.nodeId)).toMatchObject({ status: 'error', error })
  })

  it('generate：video + 有参考图 → image_to_video', async () => {
    const project = createNamedProject('视频意图测试')
    let kind = ''
    await generateOnProject(
      { projectId: project.id, intent: 'video', prompt: '镜头推进', vendor: 'apimart', modelKey: 'seedance', references: ['https://cdn/first.png'] },
      createDiskGateway(project.id),
      async (payload) => {
        kind = (payload.request as { kind: string }).kind
        return { id: 't', status: 'succeeded', assets: [] }
      },
    )
    expect(kind).toBe('image_to_video')
  })

  it('未知项目抛清晰错误', async () => {
    await expect(readProjectCanvas(createDiskGateway('ghost-id'))).rejects.toThrow(/项目不存在/)
  })

  it('persists all four generated assets and the actual model without losing prior results or user edits', async () => {
    const project = createNamedProject('四资产交付')
    const gateway = createDiskGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image', prompt: 'spaceship' }])
    const original = await gateway.readDoc()
    original.nodes[0].result = { id: 'old', type: 'image', url: 'old.png', createdAt: 1 }
    await gateway.apply(original)
    const output = await generateOnProject({ projectId: project.id, nodeId: ids[0], replaceExisting: true, vendor: 'libtv-live', modelKey: 'mj-v8.2' }, gateway, async () => {
      const edited = await gateway.readDoc()
      edited.nodes[0].position = { x: 910, y: 720 }
      edited.selectedNodeIds = []
      await gateway.apply(edited)
      return { id: 'paid-task', status: 'succeeded', assets: [1, 2, 3, 4].map(i => ({ type: 'image', url: `local-${i}.png` })) }
    })
    expect(output).toMatchObject({ status: 'succeeded', delivery: { status: 'delivered' } })
    const node = (await gateway.readDoc()).nodes[0]
    expect(node).toMatchObject({ status: 'success', position: { x: 910, y: 720 }, meta: { modelVendor: 'libtv-live', modelKey: 'mj-v8.2' } })
    expect((node.history as Array<{ url: string }>).map(result => result.url)).toEqual(['local-1.png', 'local-2.png', 'local-3.png', 'local-4.png', 'old.png'])
    expect(readGenerationDelivery(project.id, output.delivery!.id).results).toHaveLength(4)
  })

  it('retries a saved delivery after a lost renderer ACK without submitting another paid task or duplicating results', async () => {
    const project = createNamedProject('交付恢复')
    const gateway = createDiskGateway(project.id)
    let loseAck = true
    const unreliable: ProjectGateway = { ...gateway, deliverGeneration: async delivery => {
      const receipt = await gateway.deliverGeneration!(delivery)
      if (loseAck) { loseAck = false; throw new Error('renderer ACK timeout') }
      return receipt
    } }
    const runTask = vi.fn(async () => ({ id: 'paid-once', status: 'succeeded', assets: [1, 2, 3, 4].map(i => ({ type: 'image', url: `asset-${i}.png` })) }))
    const input = { projectId: project.id, vendor: 'fixture', modelKey: 'batch', prompt: 'spaceship' }
    const pending = await generateOnProject(input, unreliable, runTask)
    expect(pending).toMatchObject({ status: 'delivery_pending', delivery: { status: 'pending' } })
    expect(pending.assets).toHaveLength(4)
    expect(listPendingGenerationDeliveries(project.id, 'legacy')).toHaveLength(1)
    const restored = await generateOnProject(input, unreliable, runTask)
    expect(restored).toMatchObject({ status: 'succeeded', nodeId: pending.nodeId })
    expect(runTask).toHaveBeenCalledTimes(1)
    const canvas = await gateway.readDoc()
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.nodes[0].history).toHaveLength(4)
    expect(listPendingGenerationDeliveries(project.id, 'legacy')).toHaveLength(0)
  })

  it('keeps a completed batch recoverable when the target was deleted, without recreating it or charging again', async () => {
    const project = createNamedProject('删除后交付')
    const gateway = createDiskGateway(project.id)
    const input = { projectId: project.id, vendor: 'fixture', modelKey: 'image', prompt: 'spaceship' }
    const runTask = vi.fn(async () => {
      const before = await gateway.readDoc()
      await gateway.apply({ ...before, nodes: [] })
      return { status: 'succeeded', assets: [{ type: 'image', url: 'saved.png' }] }
    })
    const result = await generateOnProject(input, gateway, runTask)
    expect(result.status).toBe('delivery_pending')
    expect(result.error).toContain('已删除')
    expect((await generateOnProject(input, gateway, runTask)).status).toBe('delivery_pending')
    expect(runTask).toHaveBeenCalledTimes(1)
    expect((await gateway.readDoc()).nodes).toHaveLength(0)
  })

  it('creates a new output for an existing image and retries the new-node delivery without overwriting the original', async () => {
    const project = createNamedProject('新图保留原节点'), gateway = createDiskGateway(project.id)
    const first = await generateOnProject({ projectId: project.id, vendor: 'fixture', modelKey: 'image', prompt: 'old' }, gateway,
      async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'old.png' }] }))
    const original = (await gateway.readDoc()).nodes[0]
    let fail = true
    const flaky: ProjectGateway = { ...gateway, deliverGeneration: delivery => { if (fail) { fail = false; return Promise.reject(new Error('offline')) }; return gateway.deliverGeneration!(delivery) } }
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'new.png' }] }))
    const input = { projectId: project.id, nodeId: first.nodeId, vendor: 'fixture', modelKey: 'image', prompt: 'new' }
    const pending = await generateOnProject(input, flaky, run)
    expect(pending.nodeId).not.toBe(first.nodeId)
    expect(pending.status).toBe('delivery_pending')
    expect((await generateOnProject(input, flaky, run)).nodeId).toBe(pending.nodeId)
    expect(run).toHaveBeenCalledOnce()
    const current = await gateway.readDoc()
    expect(current.nodes).toHaveLength(2)
    expect(current.nodes.find(node => node.id === first.nodeId)).toEqual(original)
    expect(current.nodes.find(node => node.id === pending.nodeId)).toMatchObject({ prompt: 'new', result: { url: 'new.png' }, derivedFrom: first.nodeId })
  })

  it.each(['edges', 'node', 'explicit', 'explicit-empty'] as const)('preserves effective %s references when protecting an existing result with a new output', async sourceType => {
    const project = createNamedProject('派生节点引用'), gateway = createDiskGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image', title: '参考图' }, { kind: 'image', prompt: '保持人物，更换背景' }])
    const before = await gateway.readDoc()
    before.nodes[0].result = { id: 'reference-result', type: 'image', url: 'reference.png', createdAt: 1 }
    before.nodes[1].result = { id: 'old-result', type: 'image', url: 'old.png', createdAt: 1 }
    if (sourceType === 'node') before.nodes[1].references = ['node-reference.png']
    await gateway.apply(before)
    await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1], mode: 'reference' }])
    const original = await gateway.readDoc()
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'new.png' }] }))
    const result = await generateOnProject({ projectId: project.id, nodeId: ids[1], vendor: 'fixture', modelKey: 'image',
      ...(sourceType === 'explicit' ? { references: ['explicit.png'] } : sourceType === 'explicit-empty' ? { references: [] } : {}) }, gateway, run)
    const expected = sourceType === 'explicit-empty' ? [] : [sourceType === 'explicit' ? 'explicit.png' : sourceType === 'node' ? 'node-reference.png' : 'reference.png']
    const request = (run.mock.calls as unknown as Array<[{ request: { kind: string; extras: Record<string, unknown> } }]>)[0][0].request
    expect(request.kind).toBe(expected.length ? 'image_edit' : 'text_to_image')
    expect(request.extras.referenceImages || []).toEqual(expected)
    const current = await gateway.readDoc()
    expect(current.nodes.find(node => node.id === ids[1])).toEqual(original.nodes.find(node => node.id === ids[1]))
    expect(current.edges).toEqual(original.edges)
    expect(current.nodes.find(node => node.id === result.nodeId)?.references || []).toEqual(expected)
    expect(result.nodeId).not.toBe(ids[1])
  })
})
