import fs from 'node:fs'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import type { DramaDraftSnapshot } from '../shared/dramaSkill'
import { readDramaDocument, writeDramaDocument } from './libraryStore'

const draftFile = '.oxlyc/drama-skill-draft.json'

function checkpointFile(root: string, reviewScope?: string) {
  if (reviewScope === undefined) return resolveWorkspaceRelativePath(root, draftFile)
  if (reviewScope !== 'library' && !/^[a-f0-9]{64}$/.test(reviewScope)) throw new Error('写词预览范围无效')
  return resolveWorkspaceRelativePath(root, '.oxlyc/drama-writing-previews/' + reviewScope + '.json')
}

export function readSkillDraft(root: string, projectId: string, reviewScope?: string): DramaDraftSnapshot {
  const file = checkpointFile(root, reviewScope)
  if (!fs.existsSync(file)) return { revision: 0, value: null }
  const row = readJsonFile(file) as DramaDraftSnapshot & { projectId: string }
  if (row?.projectId !== projectId || !Number.isSafeInteger(row.revision) || row.revision < 1) {
    throw new Error('无法读取该项目暂存的 Skill 工作稿')
  }
  return { revision: row.revision, value: row.value }
}

// Keep the revision even after clearing. A late writer must not revive a previous run.
export function saveSkillDraft(root: string, projectId: string, expected: number, value: unknown, reviewScope?: string) {
  const previous = readSkillDraft(root, projectId, reviewScope)
  if (previous.revision !== expected) throw new Error(reviewScope ? '另一窗口已更新写词预览，请重新打开此入口。' : '另一窗口已更新拆解进度，请重新打开此入口。')
  if (value !== null && (typeof value !== 'object' || Array.isArray(value))) throw new Error('工作稿格式无效')
  const revision = expected + 1
  writeJsonFileAtomic(checkpointFile(root, reviewScope), { projectId, revision, value })
  return revision
}

export function readPendingSkillDraft(root: string, projectId: string) {
  const draft = readSkillDraft(root, projectId)
  if (draft.value && readDramaDocument(root, projectId).document?.completedSkillDraftRevision === draft.revision) {
    return { revision: draft.revision, value: null }
  }
  return draft
}

export function publishSkillDraft(root: string, projectId: string, libraryRevision: number, document: unknown, draftRevision: number) {
  const pending = readPendingSkillDraft(root, projectId)
  if (pending.revision !== draftRevision || !pending.value || (document as Record<string, unknown>)?.completedSkillDraftRevision !== draftRevision) {
    throw new Error('拆解进度已变化，请重新打开并预览。')
  }
  const result = writeDramaDocument(root, projectId, libraryRevision, document)
  if (result.ok) {
    // The library receipt already retires this exact draft even if interrupted during cleanup.
    try { saveSkillDraft(root, projectId, draftRevision, null) } catch { /* readPendingSkillDraft honors the receipt. */ }
  }
  return result
}
