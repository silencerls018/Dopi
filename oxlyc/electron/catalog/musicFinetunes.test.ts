import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { manageMusicFinetunes } from './musicFinetunes'
import type { MusicFinetune, MusicFinetuneFields, MusicFinetuneRequest } from './musicFinetuneContract'

const { picker, credential } = vi.hoisted(() => ({ picker: vi.fn(), credential: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => process.cwd() },
  dialog: { showOpenDialog: picker }, BrowserWindow: { fromWebContents: () => ({}) },
}))
vi.mock('./elevenLabsCatalog', () => ({ elevenLabsCredential: credential }))

const mockFetch = vi.fn<typeof fetch>()
const sender = {} as WebContents
const fields: MusicFinetuneFields = { name: 'New Style', genre: 'jazz', tags: ['brass', 'swing'], visibility: 'private' }
const previous: MusicFinetune = { ...fields, id: 'abc', owner: 'self', model: 'music_v2_5', status: 'completed', progress: 1 }
const raw = {
  id: 'abc', name: fields.name, primary_genre: 'jazz', tags: fields.tags, model_id: previous.model, created_by: 'self',
  visibility: 'private', status: 'completed', training_progress: 1, opaque: 'ignored',
}
const manage = (request: MusicFinetuneRequest) => manageMusicFinetunes(sender, request)
const reply = (data: unknown, status = 200) => Response.json(data, { status })
let folder = ''

beforeEach(async () => {
  vi.stubGlobal('fetch', mockFetch)
  credential.mockReturnValue('mock-credential')
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-finetune-test-'))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('dopi-finetune-test-'))
    await fs.rm(folder, { recursive: true, force: true })
})

async function wav(seconds: number, name = 'demo.wav') {
  const file = path.join(folder, name), size = seconds * 8000 * 2
  const bytes = Buffer.alloc(size + 44)
  bytes.write('RIFF')
  bytes.writeUInt32LE(size + 36, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(size, 40)
  await fs.writeFile(file, bytes)
  return file
}

async function trainingRequest(): Promise<Extract<MusicFinetuneRequest, { action: 'create' }>> {
  picker.mockResolvedValueOnce({ canceled: false, filePaths: [await wav(10), await wav(11, '原声.wav')] })
  const result = await manage({ action: 'pick' })
  expect(result).toMatchObject({ ok: true, selection: { tracks: [{ name: 'demo.wav', seconds: 10 }, { name: '原声.wav', seconds: 11 }] } })
  expect(JSON.stringify(result)).not.toContain('dopi-finetune-test-')
  if (!result.ok || !result.selection) throw new Error('No file selection')
  return { action: 'create', fields, model: 'music_v2_5', token: result.selection.token, confirmed: true }
}

describe('Eleven Music finetunes', () => {
  it('paginates official endpoints, normalizes rows, deduplicates, and limits fields exposed to the renderer', async () => {
    mockFetch.mockResolvedValueOnce(reply({ finetunes: [raw], next_cursor: 'a&b', has_more: true }))
      .mockResolvedValueOnce(reply({ finetunes: [raw, { ...raw, id: 'def', status: 'in_progress' }], has_more: false }))
    expect(await manage({ action: 'list' })).toEqual({ ok: true, rows: [previous, { ...previous, id: 'def', status: 'in_progress' }] })
    expect(mockFetch.mock.calls[1][0]).toMatch(/^https:\/\/api\.elevenlabs\.io\/v1\/music\/finetunes\?.*cursor=a%26b/)
    expect(mockFetch.mock.calls[1][1]).toMatchObject({ headers: { 'xi-api-key': 'mock-credential' }, redirect: 'error' })
  })
  it('does not deliver partial results when pagination repeats', async () => {
    mockFetch.mockImplementation(async () => reply({ finetunes: [raw], next_cursor: 'same', has_more: true }))
    expect(await manage({ action: 'list' })).toEqual({ ok: false, issue: 'remote' })
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
  it('reports a missing Music scope on a 401 as permission failure', async () => {
    mockFetch.mockResolvedValueOnce(reply({ detail: { status:'unauthorized', message:'The API key you used is missing the permission music_generation to execute this operation.' } }, 401))
    expect(await manage({action:'list'})).toEqual({ok:false,issue:'permission'})
  })
  it('sanitizes permissions errors and rejects paths or destructive operations without confirmation', async () => {
    mockFetch.mockResolvedValueOnce(reply({ detail: { message: 'mock-credential' } }, 403))
    expect(await manage({ action: 'get', id: 'invalid/../../url' })).toEqual({ ok: false, issue: 'badInput' })
    expect(await manage({ action: 'delete', previous } as never)).toEqual({ ok: false, issue: 'badInput' })
    expect(await manage({ action: 'get', id: 'abc' })).toEqual({ ok: false, issue: 'permission' })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
  it('refuses to change a shared, curated or stale resource after checking the server', async () => {
    for (const [item, issue] of [[{ created_by: 'workspace' }, 'permission'], [{ visibility: 'public' }, 'permission'], [{ name: 'Changed' }, 'stale']] as const) {
      mockFetch.mockResolvedValueOnce(reply({ ...raw, ...item }))
      expect(await manage({ action: 'delete', previous, confirmed: true })).toEqual({ ok: false, issue })
    }
    expect(mockFetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'GET'])
  })
  it('patches only editable fields and rechecks before confirmed deletion', async () => {
    mockFetch.mockResolvedValueOnce(reply(raw)).mockResolvedValueOnce(reply({ ...raw, visibility: 'workspace' }))
      .mockResolvedValueOnce(reply(raw)).mockResolvedValueOnce(reply(raw))
    expect(await manage({ action: 'update', previous, confirmed: true, fields: { ...fields, visibility: 'workspace' } }))
      .toMatchObject({ ok: true, rows: [{ visibility: 'workspace' }] })
    expect(JSON.parse(String(mockFetch.mock.calls[1][1]?.body))).toEqual({ name: fields.name, primary_genre: 'jazz', visibility: 'workspace' })
    expect(await manage({ action: 'delete', previous, confirmed: true })).toEqual({ ok: true, rows: [] })
    expect(mockFetch.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'PATCH', 'GET', 'DELETE'])
  })
  it('limits replacements to five tags without silently discarding existing tags during a rename', async () => {
    const tags = ['one', 'two', 'three', 'four', 'five', 'six']
    mockFetch.mockResolvedValueOnce(reply({ ...raw, tags })).mockResolvedValueOnce(reply({ ...raw, tags, name: 'Fresh name' }))
      .mockResolvedValueOnce(reply(raw))
    expect(await manage({ action: 'update', previous: { ...previous, tags }, confirmed: true, fields: { ...fields, name: 'Fresh name', tags } }))
      .toMatchObject({ ok: true, rows: [{ name: 'Fresh name', tags }] })
    expect(JSON.parse(String(mockFetch.mock.calls[1][1]?.body))).not.toHaveProperty('tags')
    expect(await manage({ action: 'update', previous, confirmed: true, fields: { ...fields, tags } }))
      .toMatchObject({ issue: 'badInput' })
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })
  it('rejects short, invalid and oversized selections before any upload', async () => {
    for (const files of [[await wav(9)], [await wav(12, 'wrong.txt')], Array.from({ length: 51 }, (_, i) => String(i))]) {
      picker.mockResolvedValueOnce({ canceled: false, filePaths: files })
      expect(await manage({ action: 'pick' })).toMatchObject({ ok: false, issue: 'invalidAudio' })
    }
    expect(mockFetch).not.toHaveBeenCalled()
  })
  it('streams only a confirmed native selection in the same window, once, with the correct version and repeated fields', async () => {
    const request = await trainingRequest()
    expect(await manageMusicFinetunes({} as WebContents, request)).toMatchObject({ issue: 'pickAgain' })
    expect(await manage({ ...request, confirmed: false } as never)).toMatchObject({ issue: 'badInput' })
    expect(await manage({ ...request, fields: { ...fields, name: 'oops' } })).toMatchObject({ issue: 'badInput' })
    expect(mockFetch).not.toHaveBeenCalled()
    mockFetch.mockResolvedValueOnce(reply({ ...raw, status: 'pending' }, 201))
    expect(await manage(request)).toMatchObject({ ok: true, rows: [{ status: 'pending' }] })
    const options = mockFetch.mock.calls[0][1]
    const form = options!.body as FormData
    expect(form.get('model_id')).toBe('music_v2_5')
    expect(form.getAll('tags')).toEqual(fields.tags)
    const files = form.getAll('files') as File[]
    expect(files.map(file => file.name)).toEqual(['demo.wav', '原声.wav'])
    expect((await files[0].arrayBuffer()).byteLength).toBe(160044)
    expect(await manage(request)).toMatchObject({ issue: 'pickAgain' })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
  it('does not upload modified files or retry an uncertain paid operation', async () => {
    const modified = await trainingRequest()
    await fs.appendFile(path.join(folder, 'demo.wav'), 'changed')
    expect(await manage(modified)).toMatchObject({ issue: 'pickAgain' })
    const request = await trainingRequest()
    mockFetch.mockRejectedValueOnce(new Error('connection lost'))
    expect(await manage(request)).toMatchObject({ issue: 'unknownResult' })
    expect(await manage(request)).toMatchObject({ issue: 'pickAgain' })
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
  it('does not send the selection to an account switched after the picker opened', async () => {
    const request = await trainingRequest()
    credential.mockReturnValue('second-credential')
    expect(await manage(request)).toMatchObject({ issue: 'stale' })
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
