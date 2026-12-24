import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handleAssistantFile } from './assistantFile'
import { CANVAS_FILE_PREFIX, CANVAS_FILE_EXTENSIONS, isCanvasDeliveryFileName, type AssistantFileRequest } from '../shared/assistantFiles'
import { localAssetUrl } from '../assets/assetPaths'
import { resolveWorkspaceRelativePath } from './workspacePaths'

let base: string, root: string, file: string
const openPath = vi.fn(async (_file: string) => '')
const showItemInFolder = vi.fn()
const act = (filePath: string, action: AssistantFileRequest['action'] = 'open') =>
  handleAssistantFile({ projectId: 'project', path: filePath, action }, () => root, { openPath, showItemInFolder },
    (_, relative) => resolveWorkspaceRelativePath(root, relative))

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-file-'))
  root = path.join(base, 'Project with spaces')
  file = path.join(root, '.oxlyc', 'native-canvas', 'thread', 'workspace', '分镜 #01.MD')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '草稿')
  vi.clearAllMocks()
})
afterEach(() => fs.rmSync(base, { recursive: true, force: true }))

it('opens the actual project artifact for absolute, project-relative and encoded file links', async () => {
  for (const candidate of [file, './' + path.relative(root, file), pathToFileURL(file).href]) {
    expect(await act(candidate)).toEqual({ ok: true })
    expect(openPath).toHaveBeenLastCalledWith(fs.realpathSync.native(file))
  }
  await act(file, 'reveal')
  expect(showItemInFolder).toHaveBeenCalledWith(fs.realpathSync.native(file))
})

it('opens or reveals each supported canvas delivery in the actual project folder', async () => {
  fs.mkdirSync(path.join(root, CANVAS_FILE_PREFIX), { recursive: true })
  for (const ext of CANVAS_FILE_EXTENSIONS) {
    const name = '字幕 #01 (2).' + ext.toUpperCase()
    expect(isCanvasDeliveryFileName(name)).toBe(true)
    const relative = CANVAS_FILE_PREFIX + name, target = path.join(root, relative)
    fs.writeFileSync(target, '样例')
    expect(await act(relative)).toEqual({ ok: true })
    expect(await act(relative, 'reveal')).toEqual({ ok: true })
    expect(openPath).toHaveBeenLastCalledWith(fs.realpathSync.native(target))
    expect(showItemInFolder).toHaveBeenLastCalledWith(fs.realpathSync.native(target))
  }
})

it('limits portable output leaf names by UTF-8 bytes, with extra room for host numbering', () => {
  for (const name of ['../a.srt', 'a\\b.srt', '.srt', 'NUL .srt', 'lpt³.test.txt', 'a.srt.exe', 'x:y.srt',
    'x\r.srt', 'x\u202E.srt', 'x\uD800.srt', 'x\u2028.srt', 'x.srt ', 'x.srt.']) {
    expect(isCanvasDeliveryFileName(name, true)).toBe(false)
  }
  const base = '字'.repeat(65) + 'a'
  expect(isCanvasDeliveryFileName(base + '.srt')).toBe(true)
  expect(isCanvasDeliveryFileName(base + ' (2).srt')).toBe(false)
  expect(isCanvasDeliveryFileName(base + ' (2).srt', true)).toBe(true)
  expect(isCanvasDeliveryFileName('字'.repeat(69) + '.srt', true)).toBe(false)
})

it('previews a project image from a Markdown asset URL or filesystem path without launching an application', async () => {
  const relative = '.oxlyc/drama-media/站位图 #01.PNG'
  const image = path.join(root, relative), url = localAssetUrl('project', relative)
  fs.mkdirSync(path.dirname(image), { recursive: true })
  fs.writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ2kAAAAASUVORK5CYII=', 'base64'))
  for (const candidate of [url, url + '?v=1', image, relative, './' + relative, pathToFileURL(image).href]) {
    expect(await act(candidate, 'preview')).toEqual({ ok: true, url })
  }
  expect(openPath).not.toHaveBeenCalled()
  expect(showItemInFolder).not.toHaveBeenCalled()
})

it('rejects foreign images, unsupported formats and outward symlinks before returning a preview URL', async () => {
  fs.writeFileSync(path.join(root, 'image.svg'), '<svg/>')
  fs.writeFileSync(path.join(root, 'real.png'), '')
  const outside = path.join(base, 'outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'outside.png'), '')
  fs.symlinkSync(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  for (const candidate of [file, 'image.svg', 'missing.png', path.join(outside, 'outside.png'), 'linked/outside.png',
    'https://example.org/real.png', 'oxlyc-local://asset/foreign/real.png', 'oxlyc-local://preview/project/real.png',
    'oxlyc-local://asset/project/linked%2Foutside.png', 'oxlyc-local://asset/project/..%5Coutside.png']) {
    await expect(act(candidate, 'preview')).rejects.toThrow()
  }
  expect(openPath).not.toHaveBeenCalled()
})

it('rejects missing files, directories, scripts, URLs, streams and files outside the project', async () => {
  const directory = path.join(root, 'directory.md')
  const outside = path.join(base, 'outside.md')
  fs.mkdirSync(directory)
  fs.writeFileSync(outside, '')
  fs.writeFileSync(path.join(root, 'script.cmd'), '')
  for (const candidate of [directory, 'missing.md', 'script.cmd', 'https://example.org/prompt.md',
    'file://server/share/prompt.md', outside, '../outside.md', 'script.cmd:preview.md']) {
    await expect(act(candidate)).rejects.toThrow()
    await expect(act(candidate, 'reveal')).rejects.toThrow()
  }
  expect(openPath).not.toHaveBeenCalled()
  expect(showItemInFolder).not.toHaveBeenCalled()
})

it('rejects a project link to an external folder', async () => {
  const outside = path.join(base, 'outside')
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'file.md'), '')
  fs.symlinkSync(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  await expect(act('linked/file.md')).rejects.toThrow()
  expect(openPath).not.toHaveBeenCalled()
})

it('surfaces failures from the default application', async () => {
  openPath.mockResolvedValueOnce('No application found')
  await expect(act(file)).rejects.toThrow('No application found')
})
