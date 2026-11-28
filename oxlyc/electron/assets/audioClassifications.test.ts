import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getAudioClassifications, patchAudioClassifications, setAudioClassificationResolverForTests } from './audioClassifications'
let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-audio-tags-')); setAudioClassificationResolverForTests(id => id === 'p' ? root : null) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
describe('project audio classifications', () => {
  it('persists by file independently of canvas nodes and merges separate edits', () => {
    fs.writeFileSync(path.join(root, 'voice.wav'), 'audio fixture')
    patchAudioClassifications({ projectId: 'p', updates: { 'voice.wav': 'voice' } })
    patchAudioClassifications({ projectId: 'p', updates: { 'music.wav': 'music' } })
    expect(getAudioClassifications({ projectId: 'p' })).toEqual({ 'voice.wav': 'voice', 'music.wav': 'music' })
    expect(fs.readFileSync(path.join(root, 'voice.wav'), 'utf8')).toBe('audio fixture')
    expect(() => getAudioClassifications({ projectId: 'another' })).toThrow()
  })
  it('backfills legacy tags without resurrecting a cleared or newer classification', () => {
    patchAudioClassifications({ projectId: 'p', updates: { a: null, b: 'sound' } })
    patchAudioClassifications({ projectId: 'p', updates: { a: 'voice', b: 'music', c: 'voice' }, onlyMissing: true })
    expect(getAudioClassifications({ projectId: 'p' })).toEqual({ a: null, b: 'sound', c: 'voice' })
  })
  it('preserves corrupt metadata instead of replacing it with an empty file', () => {
    fs.mkdirSync(path.join(root, '.oxlyc'))
    const file = path.join(root, '.oxlyc/audio-classifications.json')
    fs.writeFileSync(file, '{broken')
    expect(() => patchAudioClassifications({ projectId: 'p', updates: { a: 'voice' } })).toThrow()
    expect(fs.readFileSync(file, 'utf8')).toBe('{broken')
  })
})
