import { expect, it, vi } from 'vitest'
import { createZCodeCanvasModelInventory, decodeZCodeModel, encodeZCodeModel } from './zcodeModelInventory'

const entry = { command: 'node', args: ['zcode.cjs', 'app-server', '--stdio'], env: {}, desktopPath: 'ZCode.exe' }
const resolve = () => entry
const first = { providerId: 'custom/国内', modelId: 'org/first$release' }
const second = { providerId: 'custom/海外', modelId: first.modelId }
const reasoning = { levels: [{ value: 'disabled' }, { value: 'enabled' }], defaultLevel: 'enabled' }
const snapshot = { settings: { model: {
  current: { ...first, options: { reasoningLevel: 'disabled' } },
  available: [
    { ref: first, label: '模型一', providerLabel: '本地', contextWindow: 1_000_000, reasoning },
    { ref: second, label: '模型二', reasoning },
    { ref: { providerId: 'account:zai-start-plan', modelId: 'limited' } },
    { ref: { providerId: 'other', modelId: 'off' }, disabledReason: 'offline' },
  ],
} } }

it('projects actual models, keeps provider identity, and honors both selected and model-specific reasoning', async () => {
  const probe = vi.fn(async () => snapshot)
  const read = createZCodeCanvasModelInventory({ resolve, probe })
  const list = await read(false)
  expect(list.loggedIn).toBe(true)
  expect(list.models).toHaveLength(2)
  expect(list.models[0]).toMatchObject({ isDefault: true, name: '模型一 · 本地', reasoningEfforts: ['disabled', 'enabled'],
    defaultReasoningEffort: 'disabled', contextWindow: { maxTokens: 1_000_000, options: [] } })
  expect(list.models[1]).toMatchObject({ isDefault: false, defaultReasoningEffort: 'enabled' })
  expect(decodeZCodeModel(list.models[0].id, 'enabled')).toEqual({ ...first, options: { reasoningLevel: 'enabled' } })
  expect(decodeZCodeModel(list.models[1].id)).toEqual(second)
  expect(list.models[0].id).not.toBe(list.models[1].id)
})

it('shares simultaneous metadata reads, protects the cache from mutations and refreshes on demand', async () => {
  const probe = vi.fn(async () => snapshot)
  const read = createZCodeCanvasModelInventory({ resolve, probe })
  const [a, b] = await Promise.all([read(false), read(true)])
  a.models.length = 0
  expect(b.models).toHaveLength(2)
  expect((await read(false)).models).toHaveLength(2)
  expect(probe).toHaveBeenCalledTimes(1)
  await read(true)
  expect(probe).toHaveBeenCalledTimes(2)
})

it('avoids a probe when missing and leaves disconnected accounts retryable without leaking provider data', async () => {
  const probe = vi.fn().mockRejectedValueOnce(new Error('unauthorized token=private')).mockResolvedValue(snapshot)
  expect(await createZCodeCanvasModelInventory({ resolve: () => null, probe })()).toMatchObject({ installed: false })
  expect(probe).not.toHaveBeenCalled()
  const read = createZCodeCanvasModelInventory({ resolve, probe })
  const result = await read()
  expect(result).toMatchObject({ installed: true, loggedIn: false, message: expect.stringContaining('登录') })
  expect(JSON.stringify(result)).not.toContain('private')
  await expect(read()).resolves.toMatchObject({ loggedIn: true })
})

it('never routes a Start Plan model, even if the wire identifier is supplied directly', async () => {
  const ref = { providerId: 'account:bigmodel-start-plan', modelId: 'limited' }
  const probe = async () => ({ settings: { model: { available: [{ ref }] } } })
  const result = await createZCodeCanvasModelInventory({ resolve, probe })()
  expect(result).toMatchObject({ loggedIn: false, models: [], message: expect.stringContaining('体验套餐') })
  expect(() => decodeZCodeModel(encodeZCodeModel(ref))).toThrow()
  expect(() => decodeZCodeModel('zcode:not_a_model')).toThrow()
  expect(() => decodeZCodeModel(encodeZCodeModel(first) + '!')).toThrow()
})

it('explains how to connect a model when the desktop app is installed but the protocol exposes none', async () => {
  const probe = async () => ({ settings: { model: { available: [] } } })
  const result = await createZCodeCanvasModelInventory({ resolve, probe })()
  expect(result).toMatchObject({ installed: true, loggedIn: false, emptyCatalog: true, models: [], message: expect.stringContaining('API 模型') })
  expect(result.message).toContain('Start Plan')
  expect(result.message).toContain('CLI 已连接')
})
