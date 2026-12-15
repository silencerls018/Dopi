import { expect, it, vi } from 'vitest'
import { SIXHOME_BASE_URL } from './sixhomeContract'
import { parseSixhomeImageTaskList } from './sixhomeImageContract'
import { auditSixhomeShotOrders } from './sixhomeReconcileShot'
import { sixhomeFetch } from './sixhomeSession'

vi.mock('./sixhomeSession', () => ({ sixhomeFetch: vi.fn(), ensureSixhomeSession: vi.fn(), buildMultipartBody: vi.fn() }))

const modelKey = 'gpt-image-2.5-sunburst', model = 'GPT Image 2.5 Sunburst', other = 'Nano Banana Pro'
const expected = { modelKey, prompt: 'move the red figure', lowerTaskId: '30', upperTaskId: '32',
  lowerModelKey: 'gemini-3.0', lowerPrompt: 'before the edit', upperModelKey: modelKey, upperPrompt: 'after this scene' }
const url = (page: number) => new URL('/createimageTask/list' + (page > 1 ? '?page=' + page : ''), SIXHOME_BASE_URL).href
const card = (id: number, prompt = 'separate order', label = model, status = '成功', title = true) =>
  '<div class="cv-card ci-card"><span class="label label-info">平台#' + id + '</span><span class="label label-info">' +
  label + '</span><span class="label label-success">' + status + '</span><div class="cv-card-prompt"' +
  (title ? ' title="' + prompt + '"' : '') + '>' + prompt + '</div></div>'
const lower = () => card(30, expected.lowerPrompt, other)
const upper = () => card(32, expected.upperPrompt)
function snapshot(page: number, ...html: string[]) {
  const cards = parseSixhomeImageTaskList(html.join(''))
  return { cards, snapshot: { status: 200, finalUrl: url(page), loggedOut: false, htmlLength: html.join('').length,
    cardCount: cards.length, maxId: Math.max(0, ...cards.map(c => Number(c.id))), page, snippet: '' } }
}
const reader = (...pages: ReturnType<typeof snapshot>[]) => vi.fn(async (page = 1) => pages[page - 1] ?? snapshot(page))

it('reads the real list parser by GET, verifies both anchors, and returns every exact order including a late one', async () => {
  const http = vi.mocked(sixhomeFetch)
  http.mockReset()
  for (const [page, html] of [
    [1, card(34, 'move   the red figure') + card(33, expected.prompt, other)],
    [2, upper() + card(31, expected.prompt, model, '失败') + lower()],
  ] as const) http.mockResolvedValueOnce({ status: 200, finalUrl: url(page), contentType: 'text/html', bytes: Buffer.from(html) })
  expect(await auditSixhomeShotOrders(expected)).toEqual({
    lowerTaskId: '30', upperTaskId: '32', scannedIds: ['34','33','32','31','30'], exactIds: ['34','31'],
  })
  expect(http.mock.calls).toEqual([['/createimageTask/list',{method:'GET'}],['/createimageTask/list?page=2',{method:'GET'}]])
})

it('scans beyond the normal five-page result lookup and reports no candidates only after both anchors match', async () => {
  const pages = Array.from({length: 5}, (_, index) => snapshot(index + 1, card(37 - index)))
  const fetchPage = reader(...pages, snapshot(6, upper()), snapshot(7, card(31), lower()))
  const result = await auditSixhomeShotOrders(expected, {fetchPage})
  expect(result.exactIds).toEqual([])
  expect(result.scannedIds).toHaveLength(8)
  expect(fetchPage).toHaveBeenCalledTimes(7)
})

it.each([
  ['missing page', [snapshot(1, card(33), upper()), snapshot(2)]],
  ['missing number', [snapshot(1, card(33), upper()), snapshot(2, lower())]],
  ['overlap after concurrent insert', [snapshot(1, card(33), upper()), snapshot(2, upper(), card(31), lower())]],
  ['duplicate lower anchor', [snapshot(1, upper(), card(31), lower(), lower())]],
  ['number below the upper anchor', [snapshot(1, card(31), lower())]],
  ['unknown model', [snapshot(1, upper(), card(31, expected.prompt, 'GPT Image'), lower())]],
  ['visible text only', [snapshot(1, upper(), card(31, expected.prompt, model, '成功', false), lower())]],
  ['blank prompt on newest order', [snapshot(1, card(33, ''), upper(), card(31), lower())]],
  ['truncated merchant title', [snapshot(1, upper(), card(31, 'move the…'), lower())]],
  ['prefix ambiguity', [snapshot(1, upper(), card(31, 'move the red'), lower())]],
  ['wrong anchor prompt', [snapshot(1, upper(), card(31), card(30, 'another account', other))]],
  ['wrong anchor model', [snapshot(1, upper(), card(31), card(30, expected.lowerPrompt))]],
  ['anchor not successful', [snapshot(1, card(32, expected.upperPrompt, model, '排队'), card(31), lower())]],
] as const)('refuses insufficient evidence for %s', async (_name, pages) => {
  await expect(auditSixhomeShotOrders(expected, {fetchPage: reader(...pages)})).rejects.toThrow('6home')
})

it('rejects a changed session/page in the middle and can restore the session before the first authenticated read', async () => {
  const first = snapshot(1, upper(), card(31)), second = snapshot(2, lower())
  const ensureSession = vi.fn(async () => {})
  const lost = {...first, snapshot: {...first.snapshot, loggedOut:true}}
  const fetchPage = vi.fn().mockResolvedValueOnce(lost).mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  await expect(auditSixhomeShotOrders(expected, {fetchPage, ensureSession})).resolves.toMatchObject({exactIds:[]})
  expect(ensureSession).toHaveBeenCalledTimes(1)
  for (const change of [{loggedOut:true}, {status:500}, {finalUrl:url(1)}, {finalUrl:'https://example.org/createimageTask/list?page=2'}]) {
    const fetchPage = reader(first, {...second, snapshot:{...second.snapshot, ...change}})
    await expect(auditSixhomeShotOrders(expected, {fetchPage, ensureSession})).rejects.toThrow('列表页')
  }
  expect(ensureSession).toHaveBeenCalledTimes(1)
})
