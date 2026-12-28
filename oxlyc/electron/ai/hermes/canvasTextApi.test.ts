import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ read: vi.fn(), select: vi.fn(), resolve: vi.fn(), reasoning: vi.fn() }))
vi.mock('../../catalog/catalogStore', () => ({ readCatalog: mocks.read }))
vi.mock('../../catalog/generalApiRuntime', () => ({ textApiSelection: mocks.select, resolveCatalogTextApi: mocks.resolve }))
vi.mock('../../bots/globalBotReasoning', () => ({ globalReasoningChoices: mocks.reasoning }))
import { canvasTextApiSelection, resolveCanvasTextApi } from './canvasTextApi'
beforeEach(() => {
  vi.resetAllMocks()
  mocks.read.mockReturnValue({ defaultTextReasoningEffort: 'low' })
  mocks.select.mockReturnValue({ choices: [{ vendorKey: 'api', modelKey: 'a', available: true }, { vendorKey: 'api', modelKey: 'b', available: true }], selected: { vendorKey: 'api', modelKey: 'a' }, effective: { vendorKey: 'api', modelKey: 'a' } })
  mocks.reasoning.mockResolvedValue({ state: 'available', options: ['default', 'low', 'high'] })
  mocks.resolve.mockImplementation((_catalog, ref) => ({ provider: ref.vendorKey, model: ref.modelKey }))
})
it('resolves the exact per-canvas model and effort without changing the global default', async () => {
  expect(await resolveCanvasTextApi({ vendorKey: 'api', modelKey: 'b', reasoningEffort: 'high' })).toEqual({ runtime: { provider: 'api', model: 'b' }, reasoningEffort: 'high' })
  expect(mocks.reasoning).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'b' }), 'start-if-needed')
  expect((await canvasTextApiSelection()).effective?.modelKey).toBe('a')
  expect(mocks.reasoning).toHaveBeenLastCalledWith(expect.objectContaining({ modelKey: 'a' }), 'connected-only')
  expect((await canvasTextApiSelection()).reasoning?.selected).toBe('low')
})
it('rejects stale model and effort selections instead of falling back', async () => {
  await expect(resolveCanvasTextApi({ vendorKey: 'api', modelKey: 'removed' })).rejects.toThrow('未自动换用')
  await expect(resolveCanvasTextApi({ vendorKey: 'api', modelKey: 'b', reasoningEffort: 'xhigh' })).rejects.toThrow('不支持')
  expect(mocks.resolve).not.toHaveBeenCalled()
})
it('does not probe Hermes or offer its effort vocabulary in Dopi direct mode', async () => {
  const ref = { vendorKey: 'api', modelKey: 'b' }
  const result = await canvasTextApiSelection(ref, 'direct')
  expect(result.effective).toEqual(ref)
  expect(result.reasoning).toBeUndefined()
  expect(mocks.reasoning).not.toHaveBeenCalled()
})
it('keeps an unknown-capability default model usable without inventing its effort scale', async () => {
  mocks.reasoning.mockResolvedValue({ state: 'unknown', options: ['default'] })
  expect((await canvasTextApiSelection()).reasoning?.selected).toBe('default')
  await expect(resolveCanvasTextApi({ vendorKey: 'api', modelKey: 'a', reasoningEffort: 'high' })).rejects.toThrow('不支持')
})
it('shows account-managed settings honestly and never silently overrides them', async () => {
  mocks.reasoning.mockResolvedValue({ state: 'available', options: ['default', 'low', 'high'], managedByAccount: true, accountReasoningEffort: 'high' })
  const choice = { vendorKey: 'api', modelKey: 'b' }
  expect((await canvasTextApiSelection(choice)).reasoning?.selected).toBe('high')
  await expect(resolveCanvasTextApi({ ...choice, reasoningEffort: 'low' })).rejects.toThrow('账号设置管理')
  expect((await resolveCanvasTextApi({ ...choice, reasoningEffort: 'high' })).reasoningEffort).toBe('default')
})
it('never offers tiers dropped by Runs or remapped on an Astra Responses connection', async () => {
  const ref = { vendorKey: 'api', modelKey: 'a' }
  mocks.read.mockReturnValue({ models: [{ ...ref, modelAlias: 'gpt-6.3-astra' }], vendors: [{ key: 'api', providerKind: 'openai-responses' }] })
  mocks.reasoning.mockResolvedValue({ state: 'available', options: ['default', 'none', 'minimal', 'low', 'max', 'ultra', 'persistent', 'future'] })
  expect((await canvasTextApiSelection(ref)).reasoning?.options).toEqual(['default', 'low', 'max'])
  for (const reasoningEffort of ['minimal', 'persistent', 'future', 'ultra', 'none']) {
    await expect(resolveCanvasTextApi({ ...ref, reasoningEffort })).rejects.toThrow('不支持')
  }
})
it('keeps explicitly declared minimal on compatible chat transports, hides unknown wire levels', async () => {
  mocks.reasoning.mockResolvedValue({ state: 'available', options: ['default', 'minimal', 'future'] })
  expect((await canvasTextApiSelection()).reasoning?.options).toEqual(['default', 'minimal'])
  mocks.reasoning.mockResolvedValue({ state: 'available', options: ['default', 'future'] })
  expect((await canvasTextApiSelection()).reasoning).toMatchObject({ state: 'unknown', options: ['default'] })
})
it.each([
  ['gpt-4o', 'https://api.openai.com/v1', 'openai-responses', ['default']],
  ['gpt-6-astra', 'https://relay.invalid/v1', 'openai-responses', ['default', 'low', 'xhigh']],
  ['gpt-6-astra', 'https://api.openai.com/v1', 'openai-responses', ['default', 'low', 'xhigh', 'max']],
  ['deepseek-v3', 'https://api.deepseek.com', 'openai-compatible', ['default']],
  ['deepseek-flash', 'https://api.deepseek.com', 'openai-compatible', ['default', 'none', 'low', 'max']],
] as const)('intersects %s on %s with its actual wire contract', async (modelAlias, baseUrlHint, providerKind, expected) => {
  mocks.read.mockReturnValue({ models: [{ vendorKey: 'api', modelKey: 'a', modelAlias }], vendors: [{ key: 'api', baseUrlHint, providerKind }] })
  mocks.reasoning.mockResolvedValue({ state: 'available', options: ['default', 'none', 'minimal', 'low', 'xhigh', 'max', 'ultra'] })
  expect((await canvasTextApiSelection()).reasoning?.options).toEqual(expected)
})
