import { libraryDialog } from './libraryDialogText'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { dramaDialogParent } from '../window/dramaLibraryWindow'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseDataUrl } from '../assets/assetBytes'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { findProjectAssetPathByOriginalUrl } from '../assets/projectAssetStore'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { FetchIdleTimeout, hardenedFetch } from '../hardenedFetch'
import { projectDirById } from '../projects/repository'
import { assertInsideWorkspace, resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { maxDramaImageBytes, readDramaDocument, saveDramaImage, writeDramaDocument } from './libraryStore'
import { prepareNamedDramaImage } from './namedImage'
import { recoverDramaOriginal } from './recoverOriginal'
import { broadcastAssetsUpdated } from '../assets/assetEvents'
import { readDramaDirectoryState } from './videoAssetDirectory'
import { mayHaveShotBoard } from '../sceneBlocking/store'
import { archiveByteLimit, buildDramaBackup, restoreDramaBackup } from './libraryBackup'
import { readWritingSkillResource, resolveDramaPromptSkill, resolveDramaSkill } from './skillBinding'
import { bindWritingSkillPackage } from './writingSkillBinding'
import { effectiveProjectPromptSkill, projectWritingInventory, removeProjectWritingSkill, setProjectPromptSkill } from './writingSettings'
import { getWritingDirectory, importDirectoryWritingSkill, isDirectoryWritingSkill, setWritingDirectory } from './writingDirectory'
import { WritingDirectoryWatch } from './writingDirectoryWatch'
import { analysisEvents } from './analysisEvents'
import { saveDramaPromptFile } from './promptFile'
import { renderOriginalMasterTable } from './originalSkill'
import { publishSkillDraft, readPendingSkillDraft, readSkillDraft, saveSkillDraft } from './draftStore'
import { activeDramaDraftOwner, beginDramaDraft, endDramaDraft, requireActiveDramaDraft, reserveDramaDraftSegment } from './draftLease'
import { detail, requireAnalysis } from './projectAnalysis'
import { publishAnalysisCards } from './analysisPublication'
import { assertAnalysisImport, listProjectAnalyses, prepareAnalysisImport, saveAnalysisPrompts } from './analysisReview'
import type { AnalysisImportGuard } from '../shared/drama/projectAnalysis'
import { projectIdFromUrl } from '../ai/canvasProjectWindow'
import type { CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { listDramaExecutionApis, runPrivateDramaApi } from './executionApis'

function projectRoot(id: string): string {
  const root = typeof id === 'string' && id && projectDirById(id)
  if (!root || !fs.existsSync(root)) throw new Error(libraryDialog('找不到项目目录'))
  return root
}

async function readLocalImage(root: string, file: string): Promise<Buffer> {
  const safeFile = assertInsideWorkspace(root, file)
  if ((await fs.promises.stat(safeFile)).size > maxDramaImageBytes) throw new Error(libraryDialog('单张资产图片不能超过 64 MB'))
  return fs.promises.readFile(safeFile)
}

async function imageBytes(root: string, projectId: string, url: string): Promise<Buffer> {
  if (typeof url !== 'string') throw new Error(libraryDialog('缺少图片地址'))
  if (url.startsWith('oxlyc-local://')) {
    const file = absolutePathFromLocalAssetUrl(url, projectId)
    if (!file) throw new Error(libraryDialog('当前项目中找不到这张图片'))
    return readLocalImage(root, file)
  }
  if (url.startsWith('data:image/')) {
    if (url.length > maxDramaImageBytes * 1.4) throw new Error(libraryDialog('单张资产图片不能超过 64 MB'))
    return parseDataUrl(url).bytes
  }
  if (!/^https?:\/\//i.test(url)) throw new Error(libraryDialog('无法读取图片地址'))
  const cached = findProjectAssetPathByOriginalUrl(projectId, url)
  if (cached) {
    try {
      const bytes = await readLocalImage(root, cached)
      if (sniffMediaContentType(bytes.subarray(0, 1024))?.startsWith('image/')) return bytes
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  const options = { maxBytes: maxDramaImageBytes, timeoutMs: 15 * 60_000, idleTimeoutMs: 60_000 }
  const deadline = Date.now() + options.timeoutMs
  const response = await hardenedFetch(url, options).catch(error => {
    // Retry only the result download if the connection went idle, within the same overall budget.
    const remaining = deadline - Date.now()
    if (remaining <= 0 || !(error instanceof FetchIdleTimeout)) throw error
    return hardenedFetch(url, { ...options, timeoutMs: remaining })
  })
  if (response.truncated) throw new Error(libraryDialog('图片下载不完整'))
  return response.bytes
}

// Export only project-owned images. All user text and markup has already been escaped by the view exporter.
export function embedDramaImages(html: string, projectId: string): string {
  const urls = new Map<string, string>()
  return html.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])(oxlyc-local:\/\/asset\/[^"'<>]+)\2/gi, (_match, prefix, quote, url: string) => {
    let encoded = urls.get(url)
    if (!encoded) {
      const file = absolutePathFromLocalAssetUrl(url, projectId)
      if (!file) throw new Error(libraryDialog('导出图片丢失，请重新绑定或移除该图片'))
      if (fs.statSync(file).size > maxDramaImageBytes) throw new Error(libraryDialog('导出图片过大'))
      const bytes = fs.readFileSync(file)
      const mime = sniffMediaContentType(bytes.subarray(0, 1024))
      if (!mime?.startsWith('image/') || mime === 'image/svg+xml') throw new Error(libraryDialog('导出文件包含不支持的图片'))
      encoded = 'data:' + mime + ';base64,' + bytes.toString('base64')
      urls.set(url, encoded)
    }
    return prefix + quote + encoded + quote
  })
}

function broadcastPublishedCards(projectId: string) {
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      if (window.isDestroyed()) continue
      const sender = window.webContents
      if (!sender.isDestroyed() && projectIdFromUrl(sender.getURL()) === projectId)
        sender.send('oxlyc:drama-assets:analysis-cards-published', projectId)
    } catch (error) {
      // A closing renderer cannot invalidate a committed import or block other project windows.
      console.warn('[Dopi] 资产卡已入库，窗口刷新通知发送失败', error)
    }
  }
}

export function registerDramaLibraryIpc(): void {
  analysisEvents.off('published', broadcastPublishedCards).on('published', broadcastPublishedCards)
  const writingWatch = new WritingDirectoryWatch()
  const checkExecutionProject = (event: Electron.IpcMainInvokeEvent, id: string, draftToken?: string) => {
    if (!id || event.senderFrame?.parent) throw new Error(libraryDialog('只能访问当前窗口的项目拆解连接'))
    if (draftToken !== undefined) requireActiveDramaDraft(id, event.sender.id, draftToken)
    else if (projectIdFromUrl(event.sender.getURL()) !== id) throw new Error(libraryDialog('只能访问当前窗口的项目拆解连接'))
    return projectRoot(id)
  }
  ipcMain.handle('oxlyc:drama-assets:execution-apis', (event, id: string, draftToken?: string) =>
    listDramaExecutionApis(id, checkExecutionProject(event, id, draftToken)))
  const writingCalls = new Map<string, AbortController>()
  ipcMain.handle('oxlyc:drama-assets:bind-writing-skill', (event, id: string, skillId: string, fingerprint?: string, draftToken?: string) => {
    checkExecutionProject(event, id, draftToken)
    return bindWritingSkillPackage(skillId, fingerprint)
  })
  ipcMain.handle('oxlyc:drama-assets:read-writing-file', (event, id: string, boundId: string, file: string, draftToken?: string) =>
    readWritingSkillResource(boundId, file, { projectId: id, root: checkExecutionProject(event, id, draftToken) }))
  function writingCallKey(event: Electron.IpcMainInvokeEvent, id: string, requestId: string) {
    if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) throw new Error(libraryDialog('写词请求编号无效'))
    return JSON.stringify([event.sender.id, id, requestId])
  }
  ipcMain.handle('oxlyc:drama-assets:write-with-api', async (event, id: string, requestId: string, api: string, prompt: string, attachments?: CanvasAssistantAttachment[]) => {
    const root = checkExecutionProject(event, id)
    const key = writingCallKey(event, id, requestId)
    if (writingCalls.has(key)) throw new Error(libraryDialog('该写词请求正在执行'))
    const controller = new AbortController()
    const abort = () => controller.abort()
    writingCalls.set(key, controller)
    event.sender.once('destroyed', abort)
    try { return await runPrivateDramaApi(id, root, api, prompt, attachments, controller.signal) }
    finally { event.sender.off('destroyed', abort); writingCalls.delete(key) }
  })
  ipcMain.handle('oxlyc:drama-assets:cancel-writing-api', (event, id: string, requestId: string) => {
    checkExecutionProject(event, id)
    writingCalls.get(writingCallKey(event, id, requestId))?.abort()
  })
  ipcMain.handle('oxlyc:drama-assets:run-api', async (event, id: string, token: string, api: string, prompt: string, attachments?: CanvasAssistantAttachment[]) => {
    if (event.senderFrame?.parent) throw new Error(libraryDialog('只能访问当前窗口的项目拆解连接'))
    const signal = requireActiveDramaDraft(id, event.sender.id, token)
    const root = projectRoot(id)
    const release = reserveDramaDraftSegment(signal)
    try { return await runPrivateDramaApi(id, root, api, prompt, attachments, signal) }
    finally { release() }
  })
  ipcMain.handle('oxlyc:drama-assets:analyses', (_e, id: string) => listProjectAnalyses(projectRoot(id), id))
  ipcMain.handle('oxlyc:drama-assets:video-directory', (_event, id: string, mode?: boolean | 'library') => {
    const root = projectRoot(id)
    const state = readDramaDirectoryState(root, id)
    return mode === true ? { ...state, mayHaveShotBoard: mayHaveShotBoard(root) } : mode === 'library' ? state : state.cards
  })
  ipcMain.handle('oxlyc:drama-assets:analysis', (_e, id: string, task: string) => detail(requireAnalysis(projectRoot(id), id, task)))
  ipcMain.handle('oxlyc:drama-assets:analysis-prompts', (_e, id: string, task: string, revision: number, raw: Record<string, unknown>) =>
    saveAnalysisPrompts(projectRoot(id), id, task, revision, raw))
  ipcMain.handle('oxlyc:drama-assets:analysis-import', (_e, id: string, task: string) => prepareAnalysisImport(projectRoot(id), id, task))
  ipcMain.handle('oxlyc:drama-assets:publish-analysis-cards', async (event, id: string, taskId: string, revision: number,
    mode?: import('../shared/drama/publicationMode').AnalysisPublicationMode, expected?: number) => {
    if (mode !== undefined && mode !== 'append' && !Number.isSafeInteger(expected))
      throw new Error(libraryDialog('请重新打开清单，核对当前资产库再替换。'))
    const { task: _task, ...receipt } = await publishAnalysisCards(checkExecutionProject(event, id), id, taskId, revision, undefined, mode, expected)
    return receipt
  })
  ipcMain.handle('oxlyc:drama-assets:list-writing-skills', (event, id: string) => {
    const root = checkExecutionProject(event, id)
    writingWatch.observe(event.sender, id, getWritingDirectory())
    return projectWritingInventory(root, id)
  })
  ipcMain.handle('oxlyc:drama-assets:open-writing-directory', async (event, id: string) => {
    checkExecutionProject(event, id)
    const directory = getWritingDirectory()
    if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(libraryDialog('当前写词目录已移走，请更换目录。'))
    }
    const error = await shell.openPath(directory)
    if (error) throw new Error(libraryDialog('打开写词目录失败：') + error)
  })
  ipcMain.handle('oxlyc:drama-assets:import-writing-skill', async (event, id: string, kind: unknown) => {
    checkExecutionProject(event, id)
    if (kind !== 'file' && kind !== 'directory') throw new Error(libraryDialog('无效的写词 Skill 导入类型。'))
    const parent = dramaDialogParent(event.sender)
    const options: Electron.OpenDialogOptions = kind === 'directory'
      ? { title: libraryDialog('添加写词 Skill 文件夹'), properties: ['openDirectory'] }
      : { title: libraryDialog('添加写词 Skill 文件'), properties: ['openFile'], filters: [{ name: libraryDialog('写词 Skill 文件或压缩包'), extensions: ['md', 'zip', 'skill', 'json'] }] }
    const chosen = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (chosen.canceled || !chosen.filePaths[0]) return null
    const root = checkExecutionProject(event, id)
    const skillId = importDirectoryWritingSkill(chosen.filePaths[0])
    writingWatch.notify()
    return { id: skillId, inventory: projectWritingInventory(root, id) }
  })
  ipcMain.handle('oxlyc:drama-assets:delete-writing-skill', (event, id: string, skillId: string) => {
    const root = checkExecutionProject(event, id)
    removeProjectWritingSkill(root, id, skillId)
    writingWatch.notify()
    return projectWritingInventory(root, id)
  })
  ipcMain.handle('oxlyc:drama-assets:choose-writing-directory', async (event, id: string) => {
    const root = checkExecutionProject(event, id)
    const parent = dramaDialogParent(event.sender)
    const options: Electron.OpenDialogOptions = { title: libraryDialog('选择存放提示词 Skill 的目录'), properties: ['openDirectory'] }
    try { options.defaultPath = getWritingDirectory() } catch { /* A new selection can repair invalid stored settings. */ }
    const chosen = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    if (chosen.canceled || !chosen.filePaths[0]) return null
    checkExecutionProject(event, id)
    setWritingDirectory(chosen.filePaths[0])
    writingWatch.select(getWritingDirectory())
    return projectWritingInventory(root, id)
  })
  ipcMain.handle('oxlyc:drama-assets:writing-default', (_event, projectId: string) =>
    effectiveProjectPromptSkill(projectRoot(projectId), projectId))
  ipcMain.handle('oxlyc:drama-assets:set-writing-default', (_event, projectId: string, id: string) => {
    setProjectPromptSkill(projectRoot(projectId), projectId, id)
    // The project setting lives outside the watched Skill directory.
    writingWatch.notify()
  })
  ipcMain.handle('oxlyc:drama-assets:begin-draft', (event, projectId: string, revision: number) => {
    const root = checkExecutionProject(event, projectId)
    if (readPendingSkillDraft(root, projectId).revision !== revision) throw new Error(libraryDialog('暂存进度已变化，请重新打开拆解入口。'))
    return beginDramaDraft(projectId, event.sender)
  })
  ipcMain.handle('oxlyc:drama-assets:end-draft', (event, projectId: string, token: string) => {
    endDramaDraft(projectId, event.sender.id, token)
  })
  ipcMain.handle('oxlyc:drama-assets:skill-info', (_event, projectId: string, skillId: string, readPromptMaterials?: boolean) => {
    return resolveDramaSkill(skillId, readPromptMaterials, { root: projectRoot(projectId), projectId })
  })
  ipcMain.handle('oxlyc:drama-assets:prompt-skill', (event, projectId: string, skillId: string) =>
    resolveDramaPromptSkill(skillId, { root: isDirectoryWritingSkill(skillId) ? checkExecutionProject(event, projectId) : projectRoot(projectId), projectId }))
  ipcMain.handle('oxlyc:drama-assets:save-prompt-file', (event, projectId: string, title: string, markdown: string, draftToken?: string) =>
    saveDramaPromptFile(checkExecutionProject(event, projectId, draftToken), title, markdown))
  ipcMain.handle('oxlyc:drama-assets:render-skill', (_event, projectId: string, raw: unknown, script?: string) => {
    projectRoot(projectId)
    return renderOriginalMasterTable(raw, script)
  })
  ipcMain.handle('oxlyc:drama-assets:read-draft', (_event, projectId: string) => readPendingSkillDraft(projectRoot(projectId), projectId))
  ipcMain.handle('oxlyc:drama-assets:has-pending-draft', (_event, projectId: string) => !!readPendingSkillDraft(projectRoot(projectId), projectId).value)
  ipcMain.handle('oxlyc:drama-assets:read-writing-preview', (event, id: string, scope: string) =>
    readSkillDraft(checkExecutionProject(event, id), id, String(scope)))
  ipcMain.handle('oxlyc:drama-assets:save-writing-preview', (event, id: string, scope: string, revision: number, value: unknown) =>
    saveSkillDraft(checkExecutionProject(event, id), id, revision, value, String(scope)))
  ipcMain.handle('oxlyc:drama-assets:save-draft', (event, projectId: string, revision: number, value: unknown) => {
    const owner = activeDramaDraftOwner(projectId)
    if (owner !== undefined && owner !== event.sender.id) throw new Error(libraryDialog('另一窗口正在拆解该项目的剧本。'))
    return saveSkillDraft(projectRoot(projectId), projectId, revision, value)
  })
  ipcMain.handle('oxlyc:drama-assets:backup', async (_event, projectId: string, restore: boolean) => {
    const root = projectRoot(projectId)
    if (restore === true) {
      const chosen = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: libraryDialog('Dopi 全剧资产备份'), extensions: ['zip'] }] })
      if (chosen.canceled || !chosen.filePaths[0]) return { canceled: true }
      const file = chosen.filePaths[0]
      if (!file.toLowerCase().endsWith('.dopi-assets.zip')) throw new Error(libraryDialog('请选择 .dopi-assets.zip 资产库备份'))
      if (fs.statSync(file).size > archiveByteLimit) throw new Error(libraryDialog('资产备份超过 384 MB'))
      const bytes = await fs.promises.readFile(file)
      restoreDramaBackup(projectRoot(projectId), projectId, bytes)
      return { canceled: false }
    }
    const chosen = await dialog.showSaveDialog({
      defaultPath: resolveWorkspaceRelativePath(root, libraryDialog('exports/全剧资产库.dopi-assets.zip')),
      filters: [{ name: libraryDialog('Dopi 全剧资产备份'), extensions: ['zip'] }],
    })
    if (chosen.canceled || !chosen.filePath) return { canceled: true }
    if (!chosen.filePath.toLowerCase().endsWith('.dopi-assets.zip')) throw new Error(libraryDialog('文件名请以 .dopi-assets.zip 结尾'))
    await writeExport(chosen.filePath, buildDramaBackup(projectRoot(projectId), projectId))
    return { canceled: false, path: chosen.filePath }
  })
  ipcMain.handle('oxlyc:drama-assets:read', (_event, projectId: string) =>
    readDramaDocument(projectRoot(projectId), projectId))
  ipcMain.handle('oxlyc:drama-assets:write', (_event, projectId: string, expectedRevision: number, data: unknown, finishDraftRevision?: number, analysis?: AnalysisImportGuard) => {
    const root = projectRoot(projectId)
    if (analysis) assertAnalysisImport(root,projectId,analysis)
    return finishDraftRevision === undefined ? writeDramaDocument(root, projectId, expectedRevision, data)
      : publishSkillDraft(root, projectId, expectedRevision, data, finishDraftRevision)
  })
  ipcMain.handle('oxlyc:drama-assets:image', async (_event, projectId: string, name: string, input: string | ArrayBuffer) => {
    const root = projectRoot(projectId)
    const bytes = typeof input === 'string' ? await imageBytes(root, projectId, input) : Buffer.from(input)
    if (root !== projectRoot(projectId)) throw new Error(libraryDialog('项目位置已变更，请重新绑定图片'))
    return saveDramaImage(root, projectId, String(name || '资产图'), bytes)
  })
  ipcMain.handle('oxlyc:drama-assets:prepare-named-image', (_event, projectId: string, mediaKey: string, name: string) =>
    prepareNamedDramaImage(projectRoot(projectId), mediaKey, name))
  ipcMain.handle('oxlyc:drama-assets:recover-original', async (event, projectId: string, mediaKey: string) => {
    const result = await recoverDramaOriginal(projectId, mediaKey, () => {
      if (event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame || projectIdFromUrl(event.sender.getURL()) !== projectId)
        throw new Error(libraryDialog('请在原项目中找回图片。'))
      return projectRoot(projectId)
    })
    if (result === 'restored') broadcastAssetsUpdated(projectId)
    return result
  })
  ipcMain.handle('oxlyc:drama-assets:export', async (_event, projectId: string, suggestedName: string, contents: string) => {
    const root = projectRoot(projectId)
    const name = path.basename(suggestedName)
    const extension = path.extname(name).toLowerCase().slice(1)
    if (!['html', 'json', 'csv', 'md'].includes(extension) || typeof contents !== 'string') {
      throw new Error(libraryDialog('此导出格式暂不支持'))
    }
    const result = await dialog.showSaveDialog({
      defaultPath: resolveWorkspaceRelativePath(root, 'exports/' + name),
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const output = extension === 'html' ? embedDramaImages(contents, projectId) : contents
    await writeExport(result.filePath, output)
    return { canceled: false, path: result.filePath }
  })
}

async function writeExport(file: string, output: Uint8Array | string) {
  const temp = path.join(path.dirname(file), '.drama-export-' + randomUUID() + '.tmp')
  try {
    await fs.promises.writeFile(temp, output, { flag: 'wx' })
    await fs.promises.rename(temp, file)
  } finally {
    await fs.promises.rm(temp, { force: true })
  }
}
