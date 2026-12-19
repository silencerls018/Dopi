import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import path from 'node:path'
import { PassThrough } from 'node:stream'

const require = createRequire(import.meta.url)
const io = require('node:fs/promises')
const { createFolderActions } = require('../resources/music-workbench/local-player/folder-actions')
const clip = require('../resources/music-workbench/local-player/file-clipboard')

// Purely virtual folder identities. No real shell, clipboard, filesystem mutation or dialogs.
const root = path.parse(process.cwd()).root
const base = path.join(root,'dopi-virtual','音频样本')
const folder = path.join(base,'空间 & 雨夜')
const target = path.join(base,'轨道.02')
const info = (ino, extra) => ({isDirectory:() => true, dev:12n, ino, birthtimeNs:123n, ctimeNs:456n,mtime:new Date(0), ...extra})
describe('local player folder actions', () => {
  let dirs, player, dialog, shell, clipboard, act, write
  beforeEach(() => {
    dirs = new Map([[root,info(1n)],[path.dirname(base),info(2n)],[base,info(3n)],[folder,info(4n)]])
    vi.spyOn(io,'lstat').mockImplementation(async name => {
      if (!dirs.has(name)) throw Object.assign(new Error('mock not found'),{code:'ENOENT'})
      return dirs.get(name)
    })
    vi.spyOn(io,'realpath').mockImplementation(async name => name)
    vi.spyOn(io,'rename').mockResolvedValue()
    write = vi.spyOn(clip,'writeFolderClipboard').mockResolvedValue(true)
    player = { isDestroyed:vi.fn(() => false) }
    dialog = { showMessageBox:vi.fn(async () => ({response:0})) }
    shell = { trashItem:vi.fn(async () => {}) }
    clipboard = { writeText:vi.fn(), readText:vi.fn() }
    act = createFolderActions({player,dialog,clipboard,shell,protectedPaths:[base]})
  })
  afterEach(() => vi.restoreAllMocks())

  it('requires explicit confirmation with the complete directory before recycling', async () => {
    expect(await act('trash-folder',folder)).toEqual({ok:false,cancelled:true})
    const warning = dialog.showMessageBox.mock.calls[0][1]
    expect(warning).toMatchObject({defaultId:0,cancelId:0,buttons:['取消','移到回收站']})
    expect(warning.detail).toContain(folder)
    expect(warning.detail).toContain('所有子文件夹和文件')
    expect(shell.trashItem).not.toHaveBeenCalled()
    dialog.showMessageBox.mockResolvedValue({response:1})
    expect(await act('trash-folder',folder)).toEqual({ok:true})
    expect(shell.trashItem).toHaveBeenCalledWith(folder)
    shell.trashItem.mockRejectedValue(new Error('offline'))
    expect(await act('trash-folder',folder)).toMatchObject({ok:false,error:expect.stringContaining('未尝试永久删除')})
    expect(io.rename).not.toHaveBeenCalled()
  })

  it('rejects a swapped directory, another pending action and a closed player while the dialog is open', async () => {
    dialog.showMessageBox.mockImplementation(async () => {
      expect((await act('cut-folder',folder)).ok).toBe(false)
      dirs.set(folder,info(5n))
      return {response:1}
    })
    expect((await act('trash-folder',folder)).ok).toBe(false)
    player.isDestroyed.mockReturnValue(true)
    expect((await act('trash-folder',folder)).cancelled).toBe(true)
    expect(shell.trashItem).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('guards roots, special folders and their parents for each mutation, but permits child folders', async () => {
    const system = process.platform === 'win32' ? path.join(root,'Windows','Fonts') : '/usr/bin'
    for (const name of [base,path.dirname(base),root,system]) {
      dirs.set(name,info(12n))
      for (const op of ['trash-folder','rename-folder','cut-folder']) {
        const res = await act(op,name,{name:'other',language:'en'})
        expect(res).toMatchObject({ok:false,error:expect.stringContaining('protected')})
      }
    }
    expect(io.lstat).not.toHaveBeenCalled()
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    expect(io.rename).not.toHaveBeenCalled()
    expect(await act('cut-folder',folder)).toEqual({ok:true})
  })

  it('refuses links, alias parents, mount points and path traversal', async () => {
    dirs.set(folder,info(5n,{isDirectory:() => false}))
    expect((await act('trash-folder',folder)).ok).toBe(false)
    dirs.set(folder,info(6n,{dev:30n}))
    expect((await act('trash-folder',folder)).ok).toBe(false)
    dirs.set(folder,info(7n))
    io.realpath.mockResolvedValueOnce(target)
    expect((await act('trash-folder',folder)).ok).toBe(false)
    expect((await act('trash-folder',base + '/other/../空间 & 雨夜')).ok).toBe(false)
    expect(dialog.showMessageBox).not.toHaveBeenCalled()
    expect(shell.trashItem).not.toHaveBeenCalled()
  })

  it('preserves extensions in folder names and refuses collisions or reserved names', async () => {
    for (const name of ['..','CON','汉字/../path',' ','song.','a:b']) {
      expect((await act('rename-folder',folder,{name})).ok).toBe(false)
    }
    dirs.set(target,info(6n))
    expect((await act('rename-folder',folder,{name:'轨道.02'})).error).toContain('同名')
    expect(io.rename).not.toHaveBeenCalled()
    dirs.delete(target)
    expect(await act('rename-folder',folder,{name:'轨道.02'})).toEqual({ok:true,path:target})
    expect(io.rename).toHaveBeenCalledWith(folder,target)
  })

  it('reads only an explicit local directory path on paste and copies properties on request', async () => {
    expect(clipboard.readText).not.toHaveBeenCalled()
    await act('folder-properties',folder)
    expect(clipboard.writeText).not.toHaveBeenCalled()
    dialog.showMessageBox.mockResolvedValue({response:1})
    await act('folder-properties',folder)
    expect(clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining(folder))
    clipboard.readText.mockReturnValue(' "' + folder + '"\r\n')
    expect(await act('paste-path')).toEqual({ok:true,path:folder})
    dirs.set(target,info(7n,{isDirectory:() => false}))
    for (const value of ['file:///music','//network/share',folder+'\n'+base,target,'./something','']) {
      clipboard.readText.mockReturnValue(value)
      const result = await act('paste-path')
      expect(result.ok).toBe(false)
      expect(Boolean(result.noText)).toBe(value === '')
    }
  })

  it('exports single-folder references for the file manager, without moving any content', async () => {
    expect(await act('copy-folder-item',folder)).toEqual({ok:true})
    expect(write).toHaveBeenLastCalledWith(clipboard,folder,false)
    expect(await act('cut-folder',folder)).toEqual({ok:true})
    expect(write).toHaveBeenLastCalledWith(clipboard,folder,true)
    write.mockResolvedValueOnce(false)
    expect((await act('cut-folder',folder)).error).toContain('文件管理器')
    expect(io.rename).not.toHaveBeenCalled()
    expect(shell.trashItem).not.toHaveBeenCalled()
  })
})

it('uses the native Windows file list with literal paths and no player-local folder paste', async () => {
  const requests = []
  const run = vi.fn((_,args,opts,done) => {
    const stdin = new PassThrough()
    stdin.on('data',data => {
      const request = JSON.parse(data)
      requests.push(request)
      setImmediate(() => done(null,JSON.stringify(request.action === 'read' ? requests[0] : true)))
    })
    return {stdin}
  })
  const options = {platform:'win32',run}
  expect(await clip.writeFolderClipboard(null,folder,true,options)).toBe(true)
  expect(requests[0]).toEqual({action:'write',paths:[folder],cut:true})
  expect(run.mock.calls[0][1].join(' ')).not.toContain(folder)
  expect(await clip.createFileClipboard(null,options).read()).toEqual({paths:[],cut:false})
})
