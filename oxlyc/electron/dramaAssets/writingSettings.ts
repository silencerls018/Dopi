import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { canonicalWritingSkillId, getWritingDirectory, isDirectoryWritingSkill, listDirectoryWritingSkills, removeDirectoryWritingSkill, wasDirectoryWritingSkillRemoved } from './writingDirectory'
import { readWritingSkillPackage } from './skillBinding'
import { getSettingsRoot } from '../settings/settingsRoot'
import type { DramaWritingSkillInventory } from '../shared/dramaSkill'
import { readDramaDocument } from './libraryStore'

const settingsFile = '.oxlyc/drama-writing.json'
const hiddenFile = () => path.join(getSettingsRoot(), 'writing-skills-hidden-imports.json')

export function hiddenInstalledWritingSkills(): string[] {
  const filename = hiddenFile()
  if (!fs.existsSync(filename)) return []
  const ids = readJsonFile(filename)
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id.startsWith('user:'))) throw new Error('已移除写词 Skill 的配置无效。')
  return ids
}

export function getProjectPromptSkill(root: string, projectId: string): string | undefined {
  const file = resolveWorkspaceRelativePath(root, settingsFile)
  if (!fs.existsSync(file)) return undefined
  const value = readJsonFile(file) as { projectId?: string; skillId?: string } | null
  if (value?.projectId !== projectId || typeof value.skillId !== 'string') throw new Error('项目写词设置无效')
  return value.skillId
}

export function setProjectPromptSkill(root: string, projectId: string, id: string): void {
  if (typeof id !== 'string') throw new Error('请选择项目提示词 Skill')
  getProjectPromptSkill(root, projectId)
  if (id) {
    if (id.startsWith('user:') && hiddenInstalledWritingSkills().includes(id)) throw new Error('所选写词 Skill 已移除。')
    readWritingSkillPackage(id)
  }
  writeJsonFileAtomic(resolveWorkspaceRelativePath(root, settingsFile), { projectId, skillId: canonicalWritingSkillId(id) })
}

export function projectWritingSelection(root: string, projectId: string): {
  projectDefault: string | undefined; hasWritingSelection: boolean; unavailable?: boolean; inheritedFromImport?: true
} {
  const saved = getProjectPromptSkill(root, projectId)
  if (saved !== undefined) {
    const removed = wasDirectoryWritingSkillRemoved(saved) || (saved.startsWith('user:') && hiddenInstalledWritingSkills().includes(saved))
    return { projectDefault: removed ? '' : canonicalWritingSkillId(saved), hasWritingSelection: true, ...(removed && { unavailable: true }) }
  }
  const source = readDramaDocument(root, projectId, { readOnly: true }).document?.skillSource
  if (source && typeof source === 'object' && 'promptSkillId' in source && typeof source.promptSkillId === 'string' && source.promptSkillId) {
    return { projectDefault: canonicalWritingSkillId(source.promptSkillId), hasWritingSelection: true, inheritedFromImport: true }
  }
  // The director is an optional, editable starter. Its presence on disk is never a project choice.
  return { projectDefault: '', hasWritingSelection: false }
}

export function effectiveProjectPromptSkill(root: string, projectId: string) {
  return projectWritingSelection(root, projectId).projectDefault
}

export function projectWritingInventory(root: string, projectId: string): DramaWritingSkillInventory {
  const entries = listDirectoryWritingSkills().map(({ source, ...row }) => ({ ...row, sourceType: source }))
  const hiddenInstalledIds = hiddenInstalledWritingSkills()
  const selection = projectWritingSelection(root, projectId)
  const id = selection.projectDefault
  const missing = id && ((isDirectoryWritingSkill(id) && !entries.some(entry => entry.id === id)) || hiddenInstalledIds.includes(id))
  return { directory: getWritingDirectory(), entries, ...selection, ...(missing && { unavailable: true }),
    ...(hiddenInstalledIds.length && { hiddenInstalledIds }) }
}

export function removeProjectWritingSkill(root: string, projectId: string, skillId: string) {
  if (typeof skillId !== 'string') throw new Error('请选择要移除的写词 Skill。')
  const id = canonicalWritingSkillId(skillId)
  const wasDefault = effectiveProjectPromptSkill(root, projectId) === id
  if (isDirectoryWritingSkill(id)) removeDirectoryWritingSkill(id)
  else {
    if (!id.startsWith('user:')) throw new Error('只能移除写词库中的 Skill。')
    readWritingSkillPackage(id)
    const hidden = hiddenInstalledWritingSkills()
    if (!hidden.includes(id)) writeJsonFileAtomic(hiddenFile(), [...hidden, id])
  }
  if (wasDefault) setProjectPromptSkill(root, projectId, '')
}
