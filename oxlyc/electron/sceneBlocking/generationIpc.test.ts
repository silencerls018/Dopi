import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readOxlycLocalAsset } from '../assets/localAssetFile'
import { buildBlockingModelInputs } from '../../src/workbench/dramaAssets/blockingModelInputs'
import { taskTemplateParams } from '../catalog/taskParams'
import { assertAndConsumeSpendGrant, mintSpendGrant } from '../spendGrant'
import type { TaskRequest } from '../runtime'
import { blockingGenerationNodeId } from '../shared/blockingGeneration'
import { startBlockingGeneration, listBlockingGeneration } from './generationIpc'
import { inspectSceneBlocking, saveSceneBlocking } from './store'

const fixture = vi.hoisted(() => ({ root: '', submit: vi.fn(), wire: {} as Record<string, unknown> }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: vi.fn() } }))
vi.mock('../projects/repository', () => ({
  projectDirById: () => fixture.root,
  resolveProjectRelativePath: (_id: string, relative: string) => path.join(fixture.root, relative),
}))
vi.mock('../catalog/catalogStore', () => ({ readCatalog: () => ({ vendors: [] }) }))
vi.mock('../runtime', () => ({
  findExecutableModel: () => ({ model: { labelZh: 'Nano Banana' } }),
  findTaskMapping: () => ({ create: { body: fixture.wire } }),
  runTask: fixture.submit,
}))
const data =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
beforeEach(() => {
  fixture.submit.mockReset()
  fixture.wire = { input: { image_urls: '{{request.params.image_urls}}' } }
  fixture.root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-blocking-wire-'))
})
afterEach(() => fs.rmSync(fixture.root, { recursive: true, force: true }))
it('actual main dispatch consumes separate A/B grants and injects readable project-owned A into the model wire', async () => {
  const scope = { projectId: 'example', sceneId: '01' }
  saveSceneBlocking(fixture.root, {
    ...scope,
    expectedRevision: 0,
    patch: { movement: '走位', A: { prompt: '开场站位' }, B: { prompt: '走位后' } },
  })
  const grantId = mintSpendGrant({
    nodeIds: [blockingGenerationNodeId('01', 'A'), blockingGenerationNodeId('01', 'B')],
    maxAttemptsPerNode: 1,
  })
  let observedReference: string | undefined
  fixture.submit.mockImplementation(async ({ request }: { request: TaskRequest }) => {
    assertAndConsumeSpendGrant(String(request.extras?.grantId), String(request.extras?.nodeId))
    if (request.kind === 'image_edit') {
      const urls = taskTemplateParams(request).image_urls as string[]
      expect(urls).toHaveLength(1)
      observedReference = urls[0]
      expect(readOxlycLocalAsset(observedReference)?.bytes.toString('base64')).toBe(data.split(',')[1])
    }
    return {
      status: 'succeeded',
      kind: request.kind,
      id: request.kind,
      assets: [{ type: 'image', url: data }],
      raw: null,
    }
  })
  const modelInputs = buildBlockingModelInputs({
    value: 'nano-banana',
    vendor: 'kie',
    label: 'Nano Banana',
    meta: { archetypeId: 'nano-banana' },
  })
  startBlockingGeneration({ ...scope, grantId, modelInputs, vendor: 'kie', modelKey: 'nano-banana' })
  await vi.waitFor(() => expect(listBlockingGeneration(scope.projectId)[0]).toMatchObject({ status: 'complete' }))
  expect(inspectSceneBlocking(fixture.root, scope).record?.A.image?.url).toBe(observedReference)
  const prompts = fixture.submit.mock.calls.map(([input]) => input.request.prompt as string)
  expect(prompts[0]).toMatch(/^开场站位\n/)
  expect(prompts[1]).toMatch(/^走位后\n/)
  for (const prompt of prompts) {
    expect(prompt).toContain('全图采用白底二维彩色线稿')
    expect(prompt).toContain('人物与场景轮廓内部均留白')
  }
})
it('a nominal edit channel with a prompt-only body is rejected before any vendor request', async () => {
  fixture.wire = { prompt: '{{request.prompt}}' }
  const scope = { projectId: 'example', sceneId: '02' }
  saveSceneBlocking(fixture.root, {
    ...scope,
    expectedRevision: 0,
    patch: { movement: '走位', A: { prompt: '开场' }, B: { prompt: '走位后' } },
  })
  startBlockingGeneration({ ...scope, grantId: 'test', vendor: 'custom', modelKey: 'custom-image-model' })
  await vi.waitFor(() =>
    expect(listBlockingGeneration(scope.projectId)[0]).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('参考图'),
    }),
  )
  expect(fixture.submit).not.toHaveBeenCalled()
})
