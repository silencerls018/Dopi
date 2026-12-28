import { elevenScope, elevenRequest, ElevenConnectionError, sameElevenAccess, type ElevenAccess } from './elevenAccess'
import { BrowserWindow, dialog, type WebContents } from 'electron'
import { uiText } from '../i18n/uiText'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { openAsBlob, promises as fs } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { ensureExecutable } from '../export/ensureExecutable'
import { probeMediaMetadata, type RunProbeProcess } from '../export/mediaProbe'
import { elevenLabsCredential } from './elevenLabsCatalog'
import { elevenLabsPermissionHint } from './elevenLabsErrors'
import { BUILTIN_MUSIC_MODELS, record } from './elevenLabsSchema'
import type {
  MusicFinetune, MusicFinetuneFields, MusicFinetuneIssue, MusicFinetuneRequest, MusicFinetuneResult,
} from './musicFinetuneContract'

const endpoint = '/v1/music/finetunes'
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)
const audioTypes = new Map(Object.entries({
  mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4',
  aac: 'audio/aac', ogg: 'audio/ogg', opus: 'audio/ogg', aiff: 'audio/aiff', aif: 'audio/aiff',
}))
class Fault extends Error {
  constructor(readonly issue: MusicFinetuneIssue, readonly track?: string) { super(issue) }
}
function credential() {
  try { return elevenLabsCredential() } catch { throw new Fault('credentials') }
}

// Only a native picker can grant access. Never accept renderer-supplied paths or
// move up to 1.5 GB through IPC. openAsBlob also detects changes while streaming.
type Track = { file: string; name: string; blob: Blob; seconds: number; mtime: number }
const fingerprint = (key: ElevenAccess) => createHash('sha256').update(elevenScope(key)).digest('hex')
const pending = new WeakMap<WebContents, { token: string; tracks: Track[]; account: string }>()
const runProbe: RunProbeProcess = async (command, args) => {
  ensureExecutable(command)
  const { stdout, stderr } = await promisify(execFile)(command, [
    '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,wav,flac,mov,aac,ogg,aiff', ...args,
  ], { windowsHide: true, timeout: 15_000, maxBuffer: 1024 * 1024, encoding: 'utf8' })
  return { code: 0, stdout, stderr }
}

async function inspectTrack(file: string): Promise<Track> {
  const name = path.basename(file)
  try {
    const type = audioTypes.get(path.extname(file).slice(1).toLowerCase())
    const stat = await fs.stat(file)
    if (!type || !stat.isFile() || !stat.size || stat.size > 30 * 1024 * 1024) throw new Fault('invalidAudio', name)
    const blob = await openAsBlob(file, { type })
    const meta = await probeMediaMetadata(file, { runProcess: runProbe })
    const seconds = meta.durationSeconds
    if (!meta.hasAudio || !seconds || !Number.isFinite(seconds) || seconds < 10 || seconds > 600)
      throw new Fault('invalidAudio', name)
    return { file, name, seconds, blob, mtime: stat.mtimeMs }
  } catch { throw new Fault('invalidAudio', name) }
}

async function pick(sender: WebContents): Promise<MusicFinetuneResult> {
  const parent = BrowserWindow.fromWebContents(sender)
  if (!parent) throw new Fault('pickAgain')
  const account = fingerprint(credential())
  const selected = await dialog.showOpenDialog(parent, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: uiText('audio'), extensions: [...audioTypes.keys()] }],
  })
  if (selected.canceled) return { ok: true, rows: [] }
  const files = [...new Set(selected.filePaths)]
  if (!files.length || files.length > 50) throw new Fault('invalidAudio')
  const tracks: Track[] = []
  for (const file of files) tracks.push(await inspectTrack(file))
  if (tracks.reduce((sum, t) => sum + t.seconds, 0) > 250 * 60) throw new Fault('totalDuration')
  const token = randomUUID()
  pending.set(sender, { token, tracks, account })
  return { ok: true, rows: [], selection: { token, tracks: tracks.map(({ name, seconds }) => ({ name, seconds })) } }
}

function parseRow(raw: unknown): MusicFinetune {
  const row = record(raw)
  if (!validId(row.id) || typeof row.name !== 'string' || !row.name || typeof row.model_id !== 'string' ||
      !Array.isArray(row.tags) || !row.tags.every(t => typeof t === 'string') ||
      !['self', 'workspace', 'elevenlabs'].includes(String(row.created_by)) ||
      !['private', 'workspace', 'public'].includes(String(row.visibility)) ||
      !['pending', 'in_progress', 'completed', 'failed', 'blocked'].includes(String(row.status)))
    throw new Fault('remote')
  return {
    id: row.id, name: row.name, tags: row.tags, model: row.model_id,
    genre: typeof row.primary_genre === 'string' ? row.primary_genre : '',
    owner: row.created_by as MusicFinetune['owner'], visibility: row.visibility as MusicFinetune['visibility'],
    status: row.status as MusicFinetune['status'], progress: Math.min(1, Math.max(0, Number(row.training_progress) || 0)),
    failure: ['copyright_violation', 'audio_processing_failed', 'training_failed'].includes(String(row.failure_reason))
      ? row.failure_reason as MusicFinetune['failure'] : undefined,
  }
}

async function send(key: ElevenAccess, suffix: string, method = 'GET', body?: string | FormData) {
  if (!sameElevenAccess(credential(), key)) throw new Fault('stale')
  let response: Response
  try {
    response = await elevenRequest(key, endpoint + suffix, {
      method, redirect: 'error', body, signal: AbortSignal.timeout(method === 'POST' ? 20 * 60_000 : 30_000),
      headers: { ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
    })
  } catch (error) {
    if (error instanceof ElevenConnectionError) throw new Fault('credentials')
    throw new Fault(method === 'GET' ? 'remote' : 'unknownResult') }
  if (!response.ok) {
    const detail = record(record(await response.json().catch(() => null)).detail)
    const code = String(detail.code || detail.status)
    if (code.includes('copyright')) throw new Fault('copyright')
    if (['insufficient_credits', 'quota_exceeded'].includes(code)) throw new Fault('quota')
    if (response.status === 401) throw new Fault(elevenLabsPermissionHint(detail) ? 'permission' : 'credentials')
    if (response.status === 403) throw new Fault('permission')
    if (response.status === 404) throw new Fault('missing')
    if (response.status === 429) throw new Fault('busy')
    if ([400, 413, 422].includes(response.status)) throw new Fault('badInput')
    throw new Fault(method === 'GET' ? 'remote' : 'unknownResult')
  }
  if (method === 'DELETE') return {}
  try {
    const data = record(await response.json())
    if (!sameElevenAccess(credential(), key) || (typeof key === 'string' && JSON.stringify(data).includes(key))) throw new Fault('stale')
    return data
  } catch { throw new Fault(method === 'GET' ? 'remote' : 'unknownResult') }
}

async function list(key: ElevenAccess) {
  const rows = new Map<string, MusicFinetune>(), cursors = new Set<string>()
  let cursor = ''
  for (let page = 0; page < 100; page++) {
    const query = new URLSearchParams({ page_size: '150', sort: 'created_at', sort_direction: 'desc' })
    if (cursor) query.set('cursor', cursor)
    const data = await send(key, '?' + query)
    if (!Array.isArray(data.finetunes) || typeof data.has_more !== 'boolean') throw new Fault('remote')
    for (const row of data.finetunes.map(parseRow)) rows.set(row.id, row)
    if (!data.has_more) return [...rows.values()]
    if (typeof data.next_cursor !== 'string' || !data.next_cursor || cursors.has(data.next_cursor)) throw new Fault('remote')
    cursor = data.next_cursor
    cursors.add(cursor)
  }
  throw new Fault('remote')
}

function fields(input: MusicFinetuneFields) {
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  const genre = typeof input?.genre === 'string' ? input.genre.trim() : ''
  if ([...name].length < 5 || [...name].length > 200 || !genre ||
      !Array.isArray(input.tags) || input.tags.some(t => typeof t !== 'string' || !t.trim()) ||
      (input.visibility !== 'private' && input.visibility !== 'workspace')) throw new Fault('badInput')
  return { name, primary_genre: genre, tags: input.tags.map(tag => tag.trim()), visibility: input.visibility }
}

async function perform(sender: WebContents, request: Exclude<MusicFinetuneRequest, { action: 'pick' }>): Promise<MusicFinetune[]> {
  const key = credential()
  if (request.action === 'list') return list(key)
  if (request.action === 'create') {
    const selected = pending.get(sender)
    if (!selected || selected.token !== request.token) throw new Fault('pickAgain')
    if (selected.account !== fingerprint(key)) throw new Fault('stale')
    if (request.confirmed !== true || !BUILTIN_MUSIC_MODELS.includes(request.model)) throw new Fault('badInput')
    const form = new FormData()
    const { tags, ...metadata } = fields(request.fields)
    for (const [name, value] of Object.entries(metadata)) form.append(name, value)
    for (const tag of tags) form.append('tags', tag)
    form.append('model_id', request.model)
    pending.delete(sender) // Single use, including when a paid result is uncertain.
    for (const track of selected.tracks) {
      const stat = await fs.stat(track.file).catch(() => null)
      if (!stat?.isFile() || stat.size !== track.blob.size || stat.mtimeMs !== track.mtime) throw new Fault('pickAgain', track.name)
      form.append('files', track.blob, track.name)
    }
    const created = await send(key, '', 'POST', form)
    try { return [parseRow(created)] } catch { throw new Fault('unknownResult') }
  }
  const id = request.action === 'get' ? request.id : request.previous?.id
  if (!validId(id)) throw new Fault('badInput')
  if (request.action !== 'get' && (request.confirmed !== true || !['update', 'delete'].includes(request.action)))
    throw new Fault('badInput')
  const suffix = '/' + encodeURIComponent(id)
  const row = parseRow(await send(key, suffix))
  if (row.id !== id) throw new Fault('stale')
  if (request.action === 'get') return [row]
  if (row.owner !== 'self' || row.visibility === 'public') throw new Fault('permission')
  const before = request.previous
  if (row.name !== before.name || row.genre !== before.genre || row.model !== before.model ||
      row.visibility !== before.visibility || JSON.stringify(row.tags) !== JSON.stringify(before.tags))
    throw new Fault('stale')
  if (request.action === 'delete') {
    await send(key, suffix, 'DELETE')
    return []
  }
  // POST accepts any tag list. The PATCH limit of five only applies to replacement tags.
  const { tags, ...metadata } = fields(request.fields)
  const changedTags = JSON.stringify(tags) !== JSON.stringify(row.tags)
  if (changedTags && tags.length > 5) throw new Fault('badInput')
  const updated = await send(key, suffix, 'PATCH', JSON.stringify({ ...metadata, ...(changedTags ? { tags } : {}) }))
  try {
    const next = parseRow(updated)
    if (next.id !== id) throw new Fault('unknownResult')
    return [next]
  } catch { throw new Fault('unknownResult') }
}

export async function manageMusicFinetunes(sender: WebContents, request: MusicFinetuneRequest): Promise<MusicFinetuneResult> {
  try {
    if (request?.action === 'pick') return await pick(sender)
    return { ok: true, rows: await perform(sender, request) }
  } catch (error) {
    return error instanceof Fault ? { ok: false, issue: error.issue, track: error.track } : { ok: false, issue: 'remote' }
  }
}
