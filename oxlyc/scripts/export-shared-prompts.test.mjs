import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { exportSharedPrompts } from './export-shared-prompts.mjs'

let root, input, output
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-export-'))
  input = path.join(root, 'prompt-library-user.json')
  output = path.join(root, 'published/prompts.json')
  fs.mkdirSync(path.join(root, 'prompt-library-covers'))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
const row = (id, overrides = {}) => ({ id, title: '示例', prompt: '提示词', promptType: 'video', mediaType: 'video', ...overrides })

it('exports real image/video bytes once and strips private paths and source metadata', () => {
  fs.writeFileSync(path.join(root, 'prompt-library-covers/video.mp4'), 'video')
  fs.writeFileSync(path.join(root, 'prompt-library-covers/image.png'), 'image')
  const url = 'oxlyc-local://prompt-cover/video.mp4'
  fs.writeFileSync(input, JSON.stringify([
    row('one', { mediaUrl: url, referenceImages: [{ url: 'oxlyc-local://prompt-cover/image.png', sourceUrl: 'https://private.example/?token=private' }] }),
    row('two', { mediaUrl: url }),
  ]))
  expect(exportSharedPrompts({ input, output })).toEqual({ prompts: 2, media: 2, bytes: 10 })
  const bundle = JSON.parse(fs.readFileSync(output, 'utf8'))
  expect(bundle.schema).toBe('oxlyc-prompt-bundle/v2')
  expect(bundle.prompts[0].cover.file).toBe(bundle.prompts[1].cover.file)
  expect(fs.readdirSync(path.join(root, 'published/media'))).toHaveLength(2)
  expect(fs.readFileSync(output, 'utf8')).not.toMatch(/oxlyc-local|private\.example|sourceUrl/)
  const previous = fs.readFileSync(output, 'utf8')
  exportSharedPrompts({ input, output })
  expect(fs.readFileSync(output, 'utf8')).toBe(previous)
})

it('resolves registered project covers and explicitly located originals for moved projects', () => {
  const project = path.join(root, 'project')
  fs.mkdirSync(project)
  fs.writeFileSync(path.join(project, 'image.png'), 'image')
  fs.writeFileSync(path.join(root, 'recent-workspaces.json'), JSON.stringify([{ id: 'project', rootPath: project }]))
  fs.writeFileSync(input, JSON.stringify([
    row('one', { mediaUrl: 'oxlyc-local://asset/project/image.png', mediaType: 'image' }),
    row('two', { mediaUrl: 'oxlyc-local://asset/old-project/missing.png', mediaType: 'image' }),
  ]))
  expect(exportSharedPrompts({ input, output, mediaMap: {
    'oxlyc-local://asset/old-project/missing.png': path.join(project, 'image.png'),
  } })).toEqual({ prompts: 2, media: 1, bytes: 5 })
})

it('does not publish a partial manifest when referenced media is missing', () => {
  fs.mkdirSync(path.dirname(output))
  fs.writeFileSync(output, 'previous bundle')
  fs.writeFileSync(input, JSON.stringify([row('one'), row('two', { mediaUrl: 'oxlyc-local://prompt-cover/missing.mp4' })]))
  expect(() => exportSharedPrompts({ input, output })).toThrow('Cannot export media')
  expect(fs.readFileSync(output, 'utf8')).toBe('previous bundle')
})

it('refuses project traversal and external URL downloads', () => {
  for (const mediaUrl of ['oxlyc-local://asset/project/%2e%2e%2fsecret.png', 'https://example.com/private.mp4']) {
    fs.writeFileSync(input, JSON.stringify([row('one', { mediaUrl })]))
    expect(() => exportSharedPrompts({ input, output })).toThrow('Cannot export media')
    expect(fs.existsSync(output)).toBe(false)
  }
})
