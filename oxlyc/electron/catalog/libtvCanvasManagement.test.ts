import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mock = vi.hoisted(() => ({ home: '', run: vi.fn() }))
vi.mock('node:os', async importOriginal => {
  const original = await importOriginal<typeof import('node:os')>()
  return { ...original, default: { ...original.default, homedir: () => mock.home } }
})
vi.mock('./libtvProcess', () => ({ resolveLibtvBin: () => 'fixture-libtv', runLibtvCli: mock.run }))

let account = 1
let rows: { uuid: string; name: string }[] = []
const bindingsFile = () => path.join(mock.home, '.libtv', 'oxlyc-canvases.json')
const seed = (bindings: unknown) => { fs.mkdirSync(path.dirname(bindingsFile()), { recursive: true }); fs.writeFileSync(bindingsFile(), JSON.stringify(bindings)) }
const result = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: '' })
beforeEach(() => {
  vi.resetModules(); mock.run.mockReset()
  mock.home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-libtv-test-'))
  account = 1; rows = [{ uuid: 'one', name: '旧画布' }, { uuid: 'two', name: '第二张' }]
  mock.run.mockImplementation(async (args: string[]) => {
    if (args[0] === 'account') return result({ activeAccount: { accountId: account } })
    if (args[1] === 'list') { const page = Number(args[args.indexOf('--page') + 1]); return result({ projectMetaList: rows.slice((page - 1) * 100, page * 100) }) }
    if (args[1] === 'create') { const canvas = { uuid: 'created', name: args[2] }; rows.push(canvas); return result(canvas) }
    if (args[1] === 'update') { rows.find(row => row.uuid === args[2])!.name = args[4]; return result({ ok: true }) }
    throw new Error(`Unexpected command ${args.join(' ')}`)
  })
})
afterEach(() => { fs.rmSync(mock.home, { recursive: true, force: true }) })

describe('LibTV canvas management through official CLI', () => {
  it('opening settings preserves a legacy binding and never creates a canvas', async () => {
    seed({ 'account:1': { uuid: 'one', name: '旧名称' } })
    const before = fs.readFileSync(bindingsFile(), 'utf8')
    const api = await import('./libtvCanvasBinding')
    expect(await api.getLibtvCanvasState()).toMatchObject({ current: { uuid: 'one', name: '旧画布' }, missing: false })
    expect(fs.readFileSync(bindingsFile(), 'utf8')).toBe(before)
    expect(mock.run.mock.calls.some(([args]) => args[1] === 'create')).toBe(false)
  })
  it('selects, renames and generates on the same persisted canvas while retaining download history', async () => {
    seed({ 'account:1': { uuid: 'one', name: '旧画布' }, 'account:2': { uuid: 'other', name: 'Other account' } })
    const api = await import('./libtvCanvasBinding')
    await api.changeLibtvCanvas('select', { scope: 'account:1', uuid: 'two' })
    await api.changeLibtvCanvas('rename', { scope: 'account:1', uuid: 'two', name: '  第一幕  ' })
    expect(await api.ensureLibtvCanvas()).toBe('two')
    expect(await api.libtvDownloadCanvases('https://example.test/image.png')).toEqual(['two', 'one'])
    expect(JSON.parse(fs.readFileSync(bindingsFile(), 'utf8'))).toMatchObject({ 'account:1': { uuid: 'two', name: '第一幕' }, 'account:2': { uuid: 'other' } })
    expect(await api.libtvCurrentCanvasUrl({ scope: 'account:1', uuid: 'two' })).toBe('https://www.liblib.tv/canvas?projectId=two')
    await expect(api.libtvCurrentCanvasUrl({ scope: 'account:1', uuid: 'one' })).rejects.toThrow('当前画布')
  })
  it('creates with the provided name in the root and binds the returned UUID', async () => {
    const api = await import('./libtvCanvasBinding')
    expect((await api.changeLibtvCanvas('create', { scope: 'account:1', name: '短片 A' })).current).toEqual({ uuid: 'created', name: '短片 A' })
    expect(mock.run).toHaveBeenCalledWith(['project', 'create', '短片 A', '--workspace', '0'], expect.anything())
    expect(await api.ensureLibtvCanvas()).toBe('created')
  })
  it('paginates before deciding that a binding is unavailable', async () => {
    rows = Array.from({ length: 101 }, (_, i) => ({ uuid: `canvas-${i}`, name: `Canvas ${i}` }))
    seed({ 'account:1': rows[100] })
    const api = await import('./libtvCanvasBinding')
    expect((await api.getLibtvCanvasState()).canvases).toHaveLength(101)
    expect(await api.ensureLibtvCanvas()).toBe('canvas-100')
  })
  it('rejects missing canvases, empty names and account changes without writing', async () => {
    seed({ 'account:1': { uuid: 'deleted', name: 'Deleted' } })
    const api = await import('./libtvCanvasBinding')
    expect((await api.getLibtvCanvasState()).missing).toBe(true)
    await expect(api.ensureLibtvCanvas()).rejects.toThrow('不可用')
    await expect(api.changeLibtvCanvas('create', { scope: 'account:1', name: ' ' })).rejects.toThrow('画布名称')
    await expect(api.changeLibtvCanvas('select', { scope: 'account:1', uuid: 'unknown' })).rejects.toThrow('列表')
    account = 2
    await expect(api.changeLibtvCanvas('create', { scope: 'account:1', name: 'Wrong account' })).rejects.toThrow('账户已切换')
    expect(mock.run.mock.calls.some(([args]) => args[1] === 'create')).toBe(false)
  })
  it('coalesces concurrent first generations into one canvas creation', async () => {
    const api = await import('./libtvCanvasBinding')
    expect(await Promise.all([api.ensureLibtvCanvas(), api.ensureLibtvCanvas()])).toEqual(['created', 'created'])
    expect(mock.run.mock.calls.filter(([args]) => args[1] === 'create')).toHaveLength(1)
  })
  it('preserves bindings when the remote mutation fails', async () => {
    seed({ 'account:1': { uuid: 'one', name: '旧画布' } })
    const before = fs.readFileSync(bindingsFile(), 'utf8')
    const implementation = mock.run.getMockImplementation()!
    mock.run.mockImplementation(async (...args) => args[0][1] === 'create' ? { code: 1, stdout: '', stderr: 'fixture failure' } : implementation(...args))
    const api = await import('./libtvCanvasBinding')
    await expect(api.changeLibtvCanvas('create', { scope: 'account:1', name: 'New' })).rejects.toThrow('fixture failure')
    expect(fs.readFileSync(bindingsFile(), 'utf8')).toBe(before)
  })
  it('does not replace a damaged binding file or create a replacement canvas', async () => {
    seed({}); fs.writeFileSync(bindingsFile(), '{damaged')
    const api = await import('./libtvCanvasBinding')
    await expect(api.ensureLibtvCanvas()).rejects.toThrow('已保留原文件')
    expect(fs.readFileSync(bindingsFile(), 'utf8')).toBe('{damaged')
  })
})
