import { beforeEach, expect, it, vi } from 'vitest'
import { isDramaAssetWritingTurn } from '../../../electron/shared/dramaSkill'
import { normalizeCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { reviseImagePrompt } from './reviseImagePrompt'

const mocks = vi.hoisted(() => ({
  native: vi.fn(), models: vi.fn(), hermes: vi.fn(), grant: vi.fn(), catalog: vi.fn(),
  api: { listExecutionApis: vi.fn(), writeWithApi: vi.fn(), cancelWritingApi: vi.fn() },
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: mocks.api }) }))
vi.mock('../generationCanvas/agent/nativeCanvasClient', () => ({ sendNativeCanvasMessage: mocks.native, listNativeCanvasModels: mocks.models }))
vi.mock('../ai/workbenchAgentRunner', () => ({ runWorkbenchAgent: mocks.hermes }))
vi.mock('../api/taskApi', () => ({ mintSpendGrant: mocks.grant }))
vi.mock('../generationCanvas/runner/catalogTaskActions', () => ({ runCatalogGenerationTask: mocks.catalog }))

const original = '  🎞 Light rain.\r\nA man in a brown coat.  \r\n\n--ar 3:2 --style raw  '
const input = {
  projectId: 'p', canvasId: 'c', signal: new AbortController().signal,
  preferences: normalizeCanvasAssistantPreferences({ mode: 'native', agent: 'codex' }),
  execution: { kind: 'native' as const, agent: 'codex' as const, model: 'writer', reasoningEffort: 'medium' },
  instruction: '把外套换成深蓝色。', text: original,
}
const api = { kind: 'api' as const, id: 'selection', label: 'Text' }
const edit = (from: string, to: string) => JSON.stringify({ edits: [{ from, to }] })
const output = edit('brown', 'navy blue')
const expected = original.replace('brown', 'navy blue')

beforeEach(() => vi.resetAllMocks())

it('isolates the chosen writer from normal Codex chats, omits Skills and applies only exact changes', async () => {
  mocks.native.mockResolvedValue({ text: output })
  expect(await reviseImagePrompt(input)).toBe(expected)
  expect(mocks.native).toHaveBeenCalledTimes(1)
  const sent = mocks.native.mock.calls[0][0]
  expect(sent).toMatchObject({ projectId: 'p', canvasId: 'c', agent: 'codex', model: 'writer', reasoningEffort: 'medium', skillIds: [] })
  expect(isDramaAssetWritingTurn({ threadId: sent.threadId, skills: sent.skillIds })).toBe(true)
  expect(sent.attachments).toBeUndefined()
  expect(JSON.parse(sent.message.split('\n').at(-1))).toEqual({ instruction: input.instruction, editable: original.replace(/\r\n/g, '\n') })
  expect(mocks.grant).not.toHaveBeenCalled()
  expect(mocks.hermes).not.toHaveBeenCalled()
  expect(mocks.api.writeWithApi).not.toHaveBeenCalled()
})

it('maps textarea offsets to the selected occurrence only, preserving CRLF, Unicode and surrounding text', async () => {
  const text = '🎨 brown paper.\r\nbrown coat.\n--ar 3:2'
  const start = text.replace(/\r\n/g, '\n').lastIndexOf('brown')
  mocks.native.mockResolvedValue({ text: '\x60\x60\x60json\n' + output + '\n\x60\x60\x60' })
  expect(await reviseImagePrompt({ ...input, text, range: { start, end: start + 5 } }))
    .toBe('🎨 brown paper.\r\nnavy blue coat.\n--ar 3:2')
  const { message } = mocks.native.mock.calls[0][0]
  expect(JSON.parse(message.split('\n').at(-1))).toEqual({
    instruction: input.instruction, before: '🎨 brown paper.\n', editable: 'brown', after: ' coat.\n--ar 3:2',
  })
})

it('supports multiple unordered edits, deletion, multiline text and literal replacement characters', async () => {
  mocks.native.mockResolvedValue({ text: JSON.stringify({ edits: [
    { from: 'brown coat', to: '$& $1\nnavy coat' }, { from: 'Light rain.\n', to: '' },
  ] }) })
  expect(await reviseImagePrompt(input)).toBe('  🎞 A man in a $& $1\r\nnavy coat.  \r\n\n--ar 3:2 --style raw  ')
})

it('rejects the whole result if any edit escapes the selection', async () => {
  mocks.native.mockResolvedValue({ text: JSON.stringify({ edits: [{ from: '🎞', to: '📸' }, { from: 'brown', to: 'blue' }] }) })
  await expect(reviseImagePrompt({ ...input, range: { start: 2, end: 4 } })).rejects.toThrow('修改位置')
})

it.each([
  '', '已为您更新', '<｜｜DSML｜｜ calls>…</｜｜DSML｜｜ calls>', '{"edits":[]}', '{"edits":[{"from":"brown","to":null}]}',
  '{"edits":[{"from":"brown","to":"blue"}],"tool_calls":[]}', edit('brown', 'brown'), edit('unrelated', 'blue'),
  edit('brown', '<tool_calls><tool_call>{"name":"oxlyc_generate"}</tool_call></tool_calls>'),
  edit('brown', '{"readSkillFile":"SKILL.md"}'), edit('brown', '\ud800'), edit('brown', '\0'),
  edit('a', 'b'), edit('', 'full rewrite'), edit(original, ' '),
  '{"edits":[{"from":"brown coat","to":"blue shirt"},{"from":"brown","to":"navy"}]}',
])('does not commit or retry malformed, unsafe, ambiguous or empty replies: %s', async text => {
  mocks.native.mockResolvedValue({ text })
  await expect(reviseImagePrompt(input)).rejects.toThrow()
  expect(mocks.native).toHaveBeenCalledTimes(1)
})

it('validates the selection and instruction before sending anything', async () => {
  for (const range of [{ start: 0, end: 0 }, { start: -1, end: 4 }, { start: 2, end: 3 }, { start: 2, end: original.length + 1 }]) {
    await expect(reviseImagePrompt({ ...input, range })).rejects.toThrow()
  }
  await expect(reviseImagePrompt({ ...input, instruction: '  ' })).rejects.toThrow()
  await expect(reviseImagePrompt({ ...input, text: '  ' })).rejects.toThrow()
  expect(mocks.native).not.toHaveBeenCalled()
})

it('uses only the selected Hermes text connection without loading a Skill or sending any image', async () => {
  const model = { vendorKey: 'vendor', modelKey: 'text' }
  mocks.hermes.mockResolvedValue({ text: output })
  expect(await reviseImagePrompt({ ...input, execution: { kind: 'hermes', model } })).toBe(expected)
  expect(mocks.hermes.mock.calls[0][0]).toMatchObject({ canvasTextApi: model, canvasSkillId: undefined, attachments: undefined })
  expect(mocks.native).not.toHaveBeenCalled()
})

it('binds the selected Doubao account for a revision', async () => {
  const execution = { kind: 'native' as const, agent: 'doubao' as const, model: 'test' }
  mocks.models.mockResolvedValueOnce({ loggedIn: false })
  await expect(reviseImagePrompt({ ...input, execution })).rejects.toThrow('豆包')
  expect(mocks.native).not.toHaveBeenCalled()
  const accountKey = 'a'.repeat(64)
  mocks.models.mockResolvedValueOnce({ loggedIn: true, accountKey })
  mocks.native.mockResolvedValue({ text: output })
  expect(await reviseImagePrompt({ ...input, execution })).toBe(expected)
  expect(mocks.native.mock.calls[0][0].expectedDoubaoAccount).toBe(accountKey)
})

it('requests just one text task from a catalog connection', async () => {
  mocks.api.listExecutionApis.mockResolvedValue([{ ...api, source: 'catalog', available: true, vendorKey: 'v', modelKey: 'm' }])
  mocks.grant.mockResolvedValue('grant')
  mocks.catalog.mockResolvedValue({ text: output })
  expect(await reviseImagePrompt({ ...input, execution: api })).toBe(expected)
  expect(mocks.catalog).toHaveBeenCalledTimes(1)
  const [node, options] = mocks.catalog.mock.calls[0]
  expect(node).toMatchObject({ kind: 'text', meta: { modelVendor: 'v', modelKey: 'm' } })
  expect(options).toMatchObject({ grantId: 'grant', preservePrompt: true, references: { referenceImages: [] } })
})

it('ignores late replies and cancels only the requested API call', async () => {
  const controller = new AbortController()
  mocks.api.listExecutionApis.mockResolvedValue([{ ...api, source: 'role', available: true }])
  mocks.api.cancelWritingApi.mockResolvedValue(undefined)
  mocks.api.writeWithApi.mockImplementation(async () => { controller.abort(); return output })
  await expect(reviseImagePrompt({ ...input, execution: api, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  const [project, id] = mocks.api.writeWithApi.mock.calls[0]
  expect(mocks.api.cancelWritingApi).toHaveBeenCalledWith(project, id)
  await expect(reviseImagePrompt({ ...input, execution: api, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  expect(mocks.api.listExecutionApis).toHaveBeenCalledTimes(1)
})
