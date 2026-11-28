import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ connection: { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'fixture', vendorKey: 'deepseek' }, discover: vi.fn() }))
vi.mock('../ai/onboarding/savedVendorConnection', () => ({ savedVendorConnection: () => mocks.connection }))
vi.mock('../ai/onboarding/modelDiscovery', () => ({ discoverSavedVendorModels: mocks.discover }))
import { discoveredTextModelReasoning } from './textModelReasoningDiscovery'
beforeEach(() => { mocks.connection = { baseUrl: 'https://api.deepseek.com/v1', apiKey: Math.random().toString(), vendorKey: 'deepseek' }; mocks.discover.mockReset() })
it('shares one discovery across models and simultaneous requests, preserving the actual scale', async () => {
  mocks.discover.mockResolvedValue({ ok: true, metadata: [{ id: 'deepseek-flash', reasoningEfforts: ['low', 'high', 'max'] }, { id: 'next-model', reasoningEfforts: ['high', 'adaptive-next'] }] })
  const results = await Promise.all([discoveredTextModelReasoning('deepseek', 'deepseek-flash'), discoveredTextModelReasoning('deepseek', 'next-model')])
  expect(results).toEqual([{ reasoning: true, efforts: ['low', 'high', 'max'], can_disable_reasoning: true }, { reasoning: true, efforts: ['high', 'adaptive-next'], can_disable_reasoning: true }])
  expect(mocks.discover).toHaveBeenCalledTimes(1)
  expect(await discoveredTextModelReasoning('deepseek', 'not-listed')).toBeUndefined()
  expect(mocks.discover).toHaveBeenCalledTimes(1)
  mocks.connection.apiKey = 'changed-key'
  await discoveredTextModelReasoning('deepseek', 'deepseek-flash')
  expect(mocks.discover).toHaveBeenCalledTimes(2)
})
it('does not infer native capability from a model name on an unrelated endpoint or a failed request', async () => {
  mocks.connection.baseUrl = 'https://api.deepseek.com.example/v1'
  expect(await discoveredTextModelReasoning('deepseek', 'deepseek-flash')).toBeUndefined()
  expect(mocks.discover).not.toHaveBeenCalled()
  mocks.connection.baseUrl = 'https://api.deepseek.com'
  mocks.discover.mockResolvedValue({ ok: false, error: 'offline' })
  expect(await discoveredTextModelReasoning('deepseek', 'deepseek-flash')).toBeUndefined()
})
