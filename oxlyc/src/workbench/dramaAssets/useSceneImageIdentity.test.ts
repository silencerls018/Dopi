import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { buildOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { readSceneImageIdentity } from './useSceneImageIdentity'

const project = '项目 A'
const url = (path: string) => buildOxlycLocalAssetUrl(project, path)
const original = (content: string) => url('.oxlyc/drama-media/' + createHash('sha256').update(content).digest('hex') + '.png')
const canvas = url('.oxlyc/media/a38428a5-3e80-427c-97fa-7dee52718913.png')
const library = original('portrait')
const compare = (urls: string[], signal = new AbortController().signal) => readSceneImageIdentity(project, urls, signal)
const response = (content: string, length = content.length) => new Response(content, {
  headers: { 'Content-Type': 'image/png', 'Content-Length': String(length) },
})
afterEach(() => vi.unstubAllGlobals())

it('matches a managed copy and legacy import to a verified original without reading unrelated originals', async () => {
  const other = original('different')
  const legacy = url('assets/imported/2026-12-12/影像 2.png')
  const read = vi.fn(async () => response('portrait'))
  vi.stubGlobal('fetch', read)
  const same = await compare([library, legacy, canvas, other, canvas])
  expect(same(canvas, library)).toBe(true)
  expect(same(library, canvas)).toBe(true)
  expect(same(legacy, canvas)).toBe(true)
  expect(same(library, other)).toBe(false)
  expect(same('', '')).toBe(false)
  expect(read).toHaveBeenCalledTimes(3)
  expect(read).not.toHaveBeenCalledWith(other, expect.anything())
})

it('matches project-tree drops and repaired .bin image aliases while ignoring arbitrary binary files', async () => {
  const alias = url('1-1/images/原图.bin')
  const file = url('全剧资产原图/人物.png')
  const binary = url('.oxlyc/media/unknown.bin')
  vi.stubGlobal('fetch', vi.fn(async (key: string) => key === binary
    ? new Response('portrait', { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '8' } })
    : response('portrait')))
  const same = await compare([alias, file, binary, library])
  expect(same(alias, library)).toBe(true)
  expect(same(file, library)).toBe(true)
  expect(same(binary, library)).toBe(false)
})

it('keeps missing, replaced, incomplete or oversized files distinct', async () => {
  for (const unavailable of [
    new Response(null, { status: 404 }), response('changed!'), response('portrait', 33),
    response('portrait', 64 * 1024 * 1024 + 1), new Response('portrait'),
  ]) {
    vi.stubGlobal('fetch', vi.fn(async (value: string) => value === canvas ? response('portrait') : unavailable))
    const same = await compare([canvas, library])
    expect(same(canvas, library)).toBe(false)
    expect(same(canvas, canvas)).toBe(true)
  }
})

it('never fetches remote, malformed, non-image, private or cross-project addresses', async () => {
  const read = vi.fn(async () => response('portrait'))
  vi.stubGlobal('fetch', read)
  const untrusted = [
    'https://example.com/portrait.png', 'data:image/png;base64,AA', 'file:///portrait.png',
    buildOxlycLocalAssetUrl('other', '.oxlyc/media/a.png'), url('.oxlyc/project.json'), url('.oxlyc/private.png'),
    url('.oxlyc/media/a.mp4'), url('.oxlyc/media/a:private.png'), url('.oxlyc/media/test.png') + '?v=1',
    canvas.replace('/media/', '/%2e%2e/'), canvas.replace('/media/', '/media%2F'),
  ]
  const same = await compare([library, ...untrusted])
  for (const item of untrusted) expect(same(item, library)).toBe(false)
  expect(read).not.toHaveBeenCalled()
})

it('stops reading on a shot switch and does not publish partial matches', async () => {
  const controller = new AbortController()
  const read = vi.fn(async () => {
    controller.abort()
    return response('portrait')
  })
  vi.stubGlobal('fetch', read)
  const same = await compare([canvas, library, url('1-1/images/原图.png')], controller.signal)
  expect(read).toHaveBeenCalledTimes(1)
  expect(same(library, canvas)).toBe(false)
})
