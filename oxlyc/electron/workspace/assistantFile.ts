import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { localAssetUrl } from '../assets/assetPaths'
import { isAssistantDocumentPath, isAssistantImagePath, type AssistantFileRequest, type AssistantFileResult } from '../shared/assistantFiles'
import { assertInsideWorkspace } from './workspacePaths'

export function resolveAssistantFile(root: string, rawPath: string): string {
  let file = rawPath.trim()
  if (/^file:/i.test(file)) {
    const url = new URL(file)
    if (url.host) throw new Error('请选择当前项目中的本地文件。')
    file = fileURLToPath(url)
  }
  if (!isAssistantDocumentPath(file) || /\p{Cc}/u.test(file)) throw new Error('不支持打开此类型的文件。')
  const driveRemoved = file.replace(/^[a-z]:[\\/]/i, '')
  if (driveRemoved.includes(':') || /^[\\/]{2}[?.][\\/]/.test(file)) throw new Error('文件路径无效。')
  const candidate = assertInsideWorkspace(root, path.resolve(root, file))
  let realFile: string
  try {
    realFile = fs.realpathSync.native(candidate)
    if (!fs.statSync(realFile).isFile()) throw new Error('请选择文件。')
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) {
      throw new Error('文件已移动或删除。', { cause: error })
    }
    throw error
  }
  assertInsideWorkspace(fs.realpathSync.native(root), realFile)
  if (!isAssistantDocumentPath(realFile)) throw new Error('不支持打开此类型的文件。')
  return realFile
}

function assistantAssetPath(raw: string, projectId: string, resolveRelative: (projectId: string, relative: string) => string): string {
  const url = new URL(raw)
  const [owner, ...parts] = url.pathname.slice(1).split('/').map(decodeURIComponent)
  if (url.host !== 'asset' || url.username || url.password || owner !== projectId || !parts.length
    || parts.some(part => !part || part === '.' || part === '..' || /[\\/:\p{Cc}]/u.test(part))) {
    throw new Error('图片链接必须指向当前项目内的文件。')
  }
  return resolveRelative(projectId, parts.join('/'))
}

export async function handleAssistantFile(
  request: AssistantFileRequest,
  resolveProjectRoot: (projectId: string) => string | null,
  shell: { openPath(file: string): Promise<string>; showItemInFolder(file: string): void },
  resolveProjectAsset: (projectId: string, relative: string) => string,
): Promise<AssistantFileResult> {
  if (!request || typeof request.path !== 'string' || typeof request.projectId !== 'string'
    || !['open', 'reveal', 'preview'].includes(request.action)) throw new Error('无效的文件操作。')
  const root = resolveProjectRoot(request.projectId)
  if (!root) throw new Error('找不到当前项目目录。')
  const filePath = request.path.trim()
  const file = resolveAssistantFile(root, /^oxlyc-local:/i.test(filePath)
    ? assistantAssetPath(filePath, request.projectId, resolveProjectAsset) : filePath)
  if (request.action === 'preview') {
    if (!isAssistantImagePath(file)) throw new Error('此文件不支持图片预览。')
    const relative = path.relative(fs.realpathSync.native(root), file).split(path.sep).join('/')
    return { ok: true, url: localAssetUrl(request.projectId, relative) }
  }
  if (request.action === 'open') {
    const error = await shell.openPath(file)
    if (error) throw new Error(error)
  } else {
    shell.showItemInFolder(file)
  }
  return { ok: true }
}
