import { createElement, type ChangeEvent, type DragEvent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCRIPT_FILE_EXTENSIONS } from '../../../../electron/shared/scriptFiles'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { toast } from '../../../ui/toast'
import { initManagedMediaSync } from '../managedMediaSync'
import { categoryUploadAccept } from '../model/categoryCreationPolicy'
import { isScriptCanvasFile, namedScriptFile, SCRIPT_ICON_SIZE, scriptDocumentTitle } from '../model/scriptDocument'
import { scriptReaderPages, searchScript } from '../model/scriptReader'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { resolveNodeLocalFile } from '../nodes/nodeVisualTag'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { planTidyCategory } from '../store/tidyCanvasLayout'
import { addHostedScriptDocument, getProjectScriptFile, importScriptFilesToCanvas } from './canvasScriptDrop'
import { handleCanvasStageDrop } from './canvasStageDrop'
import { useCanvasContextUpload } from './useCanvasContextUpload'

vi.mock('../../../ui/toast', () => ({ toast: vi.fn() }))
const store = useGenerationCanvasStore.getState
const options = { basePosition: { x: 31, y: 114 }, select: true, categoryId: 'shots' }
const url = 'oxlyc-local://asset/p/.oxlyc/media/file.docx'
const document = { fileName: '最新版.docx', url, sizeBytes: 401 }
const organize = vi.fn()
const importFile = vi.fn(async ({ fileName }: { fileName: string }) => ({ name: fileName, data: { url } }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { oxlycDesktop: { assets: { importFile, organize } } })
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'a', canvases: [] })
  store().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
})
afterEach(() => vi.unstubAllGlobals())

describe('canvas scripts', () => {
  it('shares the local parser format table and respects category limits', () => {
    for (const ext of SCRIPT_FILE_EXTENSIONS) {
      expect(isScriptCanvasFile({ name: '剧本.' + ext.toUpperCase() })).toBe(true)
      expect(categoryUploadAccept('shots').split(',')).toContain('.' + ext)
      expect(categoryUploadAccept('cast').split(',')).not.toContain('.' + ext)
    }
    expect(isScriptCanvasFile({ name: 'draft', type: 'application/pdf' })).toBe(true)
    expect(isScriptCanvasFile({ name: 'draft.pdf.exe', type: 'application/pdf' })).toBe(false)
    expect(isScriptCanvasFile({ name: 'image.png' })).toBe(false)
  })

  it.each([
    ['《潮汐邮局》\n编剧 李某', '潮汐邮局'],
    ['编剧 李某\n标题：落雨的时刻', '落雨的时刻'],
    ['Title: First Light\nWritten by Landon', 'First Light'],
    ['新月\n第一集', '新月'],
    ['# 旧月\n编剧 李某', '旧月'],
    ['1-1 夜 内\n标题：忽略', '终稿'],
    ['第一集\n1-2 清晨', '终稿'],
    ['小王：这是剧名吗？', '终稿'],
    ['编剧 张三\n第一集', '终稿'],
    ['# 剧本模板\n编剧 张三', '终稿'],
    ['《剧本里的梦》\n第一场', '剧本里的梦'],
  ])('finds only cover titles in %s', (text, expected) => {
    expect(scriptDocumentTitle('终稿.docx', text)).toBe(expected)
  })

  it('normalizes a MIME-only drag once, preserving bytes and non-document uploads', async () => {
    const input = new File(['测试内容'], '剧本', { type: 'application/pdf' })
    const named = namedScriptFile(input)
    expect(named.name).toBe('剧本.pdf')
    expect(await named.text()).toBe(await input.text())
    expect(namedScriptFile(named)).toBe(named)
    const other = new File(['untouched'], 'other', { type: 'image/png' })
    expect(namedScriptFile(other)).toBe(other)
  })

  it('stores a single managed URL, no body and no duplicate upload on a handoff', async () => {
    const text = '《潮汐邮局》\n1-1 傍晚\n黄铜钥匙'
    const file = new File([text], document.fileName)
    const extract = vi.fn(async () => ({ ok: true, text }))
    vi.stubGlobal('window', { oxlycDesktop: { script: { extract }, assets: { importFile, organize } } })
    const [node] = await importScriptFilesToCanvas([file], options)
    expect(extract).toHaveBeenCalledTimes(1)
    expect(importFile).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p', fileName: document.fileName }))
    expect(node).toMatchObject({ kind: 'text', title: '潮汐邮局', prompt: '', position: options.basePosition,
      meta: { source: 'script-file', fileName: document.fileName, scriptUrl: url, scriptSizeBytes: file.size, scriptFormat: 'DOCX' } })
    expect(store().selectedNodeIds).toEqual([node.id])
    expect(resolveNodeVisualSize(node)).toEqual(SCRIPT_ICON_SIZE)
    expect(resolveNodeLocalFile(node)).toEqual({ projectId: 'p', relativePath: '.oxlyc/media/file.docx' })
    const snapshot = JSON.stringify(store().readDocumentSnapshot())
    expect(snapshot).not.toContain('黄铜钥匙')
    store().restoreSnapshot(JSON.parse(snapshot))
    expect(store().nodes[0].meta?.scriptUrl).toEqual(url)
    const stop = initManagedMediaSync()
    try {
      store().updateNode(node.id, { title: '重命名' }, { canvasTitleEdit: true })
      expect(organize).not.toHaveBeenCalled()
      const copy = addHostedScriptDocument(document, options)
      expect(copy.position).not.toEqual(node.position)
      expect(copy.meta?.scriptUrl).toBe(url)
      expect(importFile).toHaveBeenCalledTimes(1)
    } finally { stop() }
  })

  it('refuses unrelated URLs and restricted groups before reading or uploading', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const uri of ['https://example.com/item.docx', 'oxlyc-local://asset/other/file.docx', 'oxlyc-local://asset/p/../file.docx']) {
      expect(() => addHostedScriptDocument({ ...document, url: uri }, options)).toThrow()
      await expect(getProjectScriptFile(uri, document.fileName)).rejects.toThrow()
    }
    await importScriptFilesToCanvas([new File(['text'], '稿.txt')], { ...options, categoryId: 'prop' })
    expect(fetch).not.toHaveBeenCalled()
    expect(importFile).not.toHaveBeenCalled()
    expect(store().nodes).toHaveLength(0)
  })

  it('keeps valid documents during partial failure and reports skipped ones', async () => {
    const [node] = await importScriptFilesToCanvas([new File([''], '空稿.txt'), new File(['你好'], '新剧本.txt')], options)
    expect(node.title).toBe('新剧本')
    expect(importFile).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('空稿.txt'), 'error')
  })

  it('uses script icon dimensions and leaves no gaps for failed files in the batch', async () => {
    const files = Array.from({ length: 9 }, (_, i) => new File([i === 2 ? '' : '场景'], `剧本${i}.txt`))
    const imported = await importScriptFilesToCanvas(files, options)
    expect(imported.map(n => n.meta?.fileName)).toEqual(files.filter(f => f.size).map(f => f.name))
    expect(imported[0].position).toEqual(options.basePosition)
    const { positions, summary } = planTidyCategory(store(), { mode: 'flow', targetAspect: 1.6 })
    const first = positions.get(imported[0].id)!
    expect(summary.beforeOverlapCount).toBe(0)
    for (const node of imported) {
      const point = positions.get(node.id)!
      expect(node.position).toEqual({ x: point.x - first.x + options.basePosition.x, y: point.y - first.y + options.basePosition.y })
    }
  })

  it('does not add a late result to another canvas', async () => {
    importFile.mockImplementationOnce(async () => {
      useProjectCanvasStore.setState({ activeCanvasId: 'b' })
      return { name: '迟到.txt', data: { url } }
    })
    expect(await importScriptFilesToCanvas([new File(['内容'], '迟到.txt')], options)).toEqual([])
    expect(store().nodes).toHaveLength(0)
  })

  it('keeps documents clear of every media row when dropping mixed files', async () => {
    const files = [
      ...Array.from({ length: 9 }, (_, i) => new File(['pixels'], `图${i}.png`, { type: 'image/png' })),
      new File(['# 第一场'], '分镜.md'), new File(['剧本'], '剧本.txt'),
    ]
    handleCanvasStageDrop({
      clientX: 200, clientY: 200,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
      dataTransfer: { getData: () => '', files },
      preventDefault: vi.fn(), stopPropagation: vi.fn(),
    } as unknown as DragEvent<HTMLDivElement>, {
      readOnly: false, offset: { x: 0, y: 0 }, zoom: 1, activeCategoryId: 'shots',
    })
    await vi.waitFor(() => expect(store().nodes).toHaveLength(files.length))
    expect(store().nodes.filter(n => n.kind === 'text')).toHaveLength(2)
    expect(planTidyCategory(store(), { mode: 'flow', targetAspect: 1.6 }).summary.beforeOverlapCount).toBe(0)
  })
})

describe('canvas context menu uploads', () => {
  function openPicker() {
    let upload!: ReturnType<typeof useCanvasContextUpload>
    function Picker() {
      upload = useCanvasContextUpload('shots')
      return null
    }
    renderToStaticMarkup(createElement(Picker))
    upload.inputRef.current = { click: vi.fn() } as unknown as HTMLInputElement
    upload.open({ stageX: 0, stageY: 0, canvasX: 31, canvasY: 114 })
    return (files: File[]) => upload.onChange({ currentTarget: { files } } as unknown as ChangeEvent<HTMLInputElement>)
  }

  const image = () => new File(['pixels'], '分镜.png', { type: 'image/png' })
  const script = () => new File(['正文'], '剧本.txt')

  it('keeps the single media anchor and places mixed uploads around document icons', async () => {
    await openPicker()([image()])
    expect(store().nodes[0].position).toEqual(options.basePosition)
    await openPicker()([image(), script()])
    expect(store().nodes.map(n => n.kind)).toEqual(['asset', 'text', 'asset'])
    expect(planTidyCategory(store(), { mode: 'flow', targetAspect: 1.6 }).summary.beforeOverlapCount).toBe(0)
  })

  it('ignores a file selection from a previous canvas', async () => {
    const select = openPicker()
    useProjectCanvasStore.setState({ activeCanvasId: 'b' })
    await select([image(), script()])
    expect(importFile).not.toHaveBeenCalled()
    expect(store().nodes).toHaveLength(0)
  })

  it('does not start a media batch after switching projects during a document import', async () => {
    importFile.mockImplementationOnce(async () => {
      useProjectCanvasStore.setState({ projectId: 'another' })
      return { name: '剧本.txt', data: { url } }
    })
    await openPicker()([script(), image()])
    expect(importFile).toHaveBeenCalledTimes(1)
    expect(store().nodes).toHaveLength(0)
  })
})

describe('script reader', () => {
  it('preserves all content while navigating and wrapping between scenes', () => {
    const text = '潮汐邮局\r\n1-1 海滩 日 外\r\n钥匙\r\n1-2 邮局 夜 内\n黄铜钥匙'
    const pages = scriptReaderPages(text)
    expect(pages.map(page => page.label)).toEqual(['1-1 海滩 日 外', '1-2 邮局 夜 内'])
    expect(pages.map(page => text.slice(page.start, page.end)).join('')).toBe(text)
    const first = searchScript(text, pages, '钥匙', 0)!
    const last = searchScript(text, pages, '钥匙', first.offset + 2)!
    expect(last.page).toBe(1)
    expect(searchScript(text, pages, '钥匙', first.offset - 1, true)).toEqual(last)
    expect(searchScript(text, pages, '钥匙', last.offset + 2)).toEqual(first)
    expect(searchScript(text, pages, '.*', 0)).toBeNull()
  })
  it('handles a very long line without breaking a Unicode pair', () => {
    const text = 'a'.repeat(6199) + '🌼'.repeat(12300)
    const pages = scriptReaderPages(text)
    expect(pages.every(p => p.end - p.start <= 6200)).toBe(true)
    expect(pages.map(page => text.slice(page.start, page.end)).join('')).toBe(text)
    expect(text.slice(pages[1].start, pages[1].start + 2)).toBe('🌼')
  })
})
