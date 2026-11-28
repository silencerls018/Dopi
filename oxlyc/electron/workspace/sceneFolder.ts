import { sceneMediaFolderName, indexMedia, usesMediaLayout } from '../assets/managedMedia'
import { resolveWorkspaceRelativePath } from './workspacePaths'
import fs from 'node:fs'
import path from 'node:path'
import { projectDirById, sanitizeName } from '../projects/repository'

export type SceneFolderInfo = {
  name: string
  absolutePath: string
  relativePath: string
}

const activeSceneByProject = new Map<string, string>()

function projectRoot(projectId: string): string {
  const root = projectDirById(String(projectId || '').trim())
  if (!root) throw new Error('Project not found')
  return path.resolve(root)
}

export function normalizeSceneFolderName(name: unknown): string {
  const sanitized = sanitizeName(name, '未命名场次').replace(/[. ]+$/g, '') || '未命名场次'
  const reserved = new Set(['.oxlyc', 'assets', 'exports', 'con', 'prn', 'aux', 'nul', 'com1', 'lpt1'])
  return reserved.has(sanitized.toLowerCase()) ? `${sanitized}-scene` : sanitized
}

export function resolveSceneFolder(projectId: string, name: unknown): SceneFolderInfo {
  const root = projectRoot(projectId)
  const normalized = normalizeSceneFolderName(name)
  if (usesMediaLayout(root)) {
    const relativePath = '成果/' + sceneMediaFolderName(normalized)
    return { name: normalized, absolutePath: resolveWorkspaceRelativePath(root, relativePath), relativePath }
  }
  const absolutePath = path.resolve(root, normalized)
  if (path.dirname(absolutePath) !== root) throw new Error('Unsafe scene folder path')
  return { name: normalized, absolutePath, relativePath: normalized }
}

export function ensureSceneFolder(projectId: string, name: unknown): SceneFolderInfo {
  const info = resolveSceneFolder(projectId, name)
  const folders = info.relativePath.startsWith('成果/') ? ['图片', '视频'] : ['images', 'videos']
  for (const folder of folders) fs.mkdirSync(resolveWorkspaceRelativePath(projectRoot(projectId), info.relativePath + '/' + folder), { recursive: true })
  const marker = path.join(info.absolutePath, '.oxlyc-scene.json')
  fs.writeFileSync(marker, JSON.stringify({ name: info.name }))
  return info
}

export function activateSceneFolder(projectId: string, name: unknown): SceneFolderInfo {
  const id = String(projectId || '').trim()
  const info = ensureSceneFolder(id, name)
  activeSceneByProject.set(id, info.name)
  return info
}

export function activeSceneFolderName(projectId: string): string {
  return activeSceneByProject.get(String(projectId || '').trim()) || ''
}

export function renameSceneFolder(projectId: string, oldName: unknown, newName: unknown): {
  oldName: string
  name: string
  oldRelativePath: string
  relativePath: string
} {
  const previous = resolveSceneFolder(projectId, oldName)
  const next = resolveSceneFolder(projectId, newName)
  if (previous.absolutePath !== next.absolutePath && fs.existsSync(next.absolutePath)) {
    throw new Error(`Scene folder already exists: ${next.name}`)
  }
  if (previous.absolutePath !== next.absolutePath && fs.existsSync(previous.absolutePath)) {
    if (previous.relativePath.startsWith('成果/')) {
      // A reader can resolve either location even if the directory move is interrupted.
      const root = projectRoot(projectId)
      for (const entry of fs.readdirSync(previous.absolutePath, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.meta')) continue
        const sidecar = path.join(entry.parentPath, entry.name)
        const source = sidecar.slice(0, -5)
        const { mediaKey } = JSON.parse(fs.readFileSync(sidecar, 'utf8'))
        if (typeof mediaKey === 'string' && fs.existsSync(source)) {
          indexMedia(root, mediaKey, path.join(next.absolutePath, path.relative(previous.absolutePath, source)), source)
        }
      }
    }
    fs.renameSync(previous.absolutePath, next.absolutePath)
  }
  ensureSceneFolder(projectId, next.name)
  const id = String(projectId || '').trim()
  if (activeSceneByProject.get(id) === previous.name) activeSceneByProject.set(id, next.name)
  return {
    oldName: previous.name,
    name: next.name,
    oldRelativePath: previous.relativePath,
    relativePath: next.relativePath,
  }
}

export function deleteSceneFolder(projectId: string, name: unknown): SceneFolderInfo {
  const info = resolveSceneFolder(projectId, name)
  if (fs.existsSync(info.absolutePath)) fs.rmSync(info.absolutePath, { recursive: true, force: true })
  const id = String(projectId || '').trim()
  if (activeSceneByProject.get(id) === info.name) activeSceneByProject.delete(id)
  return info
}
