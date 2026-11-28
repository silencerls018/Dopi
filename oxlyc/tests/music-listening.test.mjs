import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createMusicListening, registerListeningActions, listeningId } = require('../resources/music-workbench/music-listening')
const { createMusicFavorites } = require('../resources/music-workbench/music-favorites')

function withListening(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-listening-'))
  try {
    const store = createMusicListening(root), favorites = createMusicFavorites(root)
    const track = { provider: 'chosic', id: 'song-1', title: 'Piano', audioUrl: 'https://example.com/1.mp3' }
    const sessions = new Map([['search', { tracks: [track] }]])
    const handlers = new Map()
    registerListeningActions({ ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, store, sessions, favorites })
    run({ root, store, favorites, sessions, track, invoke: (name, input) => handlers.get(`music:listening-${name}`)({}, input) })
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}

describe('persisted listening markers', () => {
  it('does not infer listening from search or favorites, and survives reload with stable track identity', () => withListening(h => {
    const favorite = h.favorites.add(h.track)
    expect(h.invoke('list').entries).toEqual({})
    const first = h.invoke('mark', { sessionId: 'search', index: 0 })
    expect(first.ok).toBe(true)
    expect(h.invoke('mark', { favoriteId: favorite.id })).toEqual(first)
    h.sessions.set('new-search', { tracks: [{ ...h.track, title: 'Renamed title', audioUrl: 'https://example.com/1.mp3?new-token' }] })
    expect(h.invoke('mark', { sessionId: 'new-search', index: 0 })).toEqual(first)
    expect(createMusicListening(h.root).list()).toEqual({ [first.id]: first.listenedAt })
    h.favorites.remove(favorite.id)
    h.sessions.clear()
    expect(createMusicListening(h.root).list()[first.id]).toBe(first.listenedAt)
    expect(listeningId({ ...h.track, provider: 'pixabay' })).not.toBe(first.id)
  }))

  it('uses the original favorite identity even when local audio is copied or a generated favorite is reopened', () => withListening(h => {
    const local = { provider: 'local', title: 'Local', filePath: path.join(h.root, 'original.wav') }
    h.sessions.set('local', { tracks: [local] })
    const first = h.invoke('mark', { sessionId: 'local', index: 0 })
    const favorite = h.favorites.add(local)
    h.favorites.complete(favorite.id, { ...local, filePath: path.join(h.root, 'favorites', 'copied.wav') })
    expect(h.invoke('mark', { favoriteId: favorite.id })).toEqual(first)
    h.sessions.set('queue', { tracks: [{ ...h.favorites.get(favorite.id).track, favoriteId: favorite.id }] })
    expect(h.invoke('mark', { sessionId: 'queue', index: 0 })).toEqual(first)
    const generated = h.favorites.add({ provider: 'generated', title: 'Generated', filePath: path.join(h.root, 'generated.wav') }, 'generated')
    expect(h.invoke('mark', { favoriteId: generated.id }).ok).toBe(true)
    expect(Object.keys(createMusicListening(h.root).list())).toHaveLength(2)
  }))

  it('rejects missing tracks and preserves a corrupt record instead of replacing it', () => withListening(h => {
    expect(h.invoke('mark', { sessionId: 'search', index: 9 }).ok).toBe(false)
    expect(h.invoke('mark', { favoriteId: '../arbitrary' }).ok).toBe(false)
    expect(h.invoke('list').entries).toEqual({})
    const filename = path.join(h.root, 'music-listening.json')
    fs.writeFileSync(filename, '{incomplete')
    expect(h.invoke('list').ok).toBe(false)
    expect(h.invoke('mark', { sessionId: 'search', index: 0 }).ok).toBe(false)
    expect(fs.readFileSync(filename, 'utf8')).toBe('{incomplete')
  }))
})
