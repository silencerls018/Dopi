import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { writeTextFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import type { DramaPromptFile } from '../shared/drama/promptMarkdown'

/** A task keeps its location across writing passes. Standalone results are immutable snapshots. */
export function saveDramaPromptFile(root: string, title: string, markdown: string, taskId?: string): DramaPromptFile {
  try {
    if (typeof markdown !== 'string' || !markdown || typeof title !== 'string') throw new Error('提示词文件内容无效')
    const tag = createHash('sha256').update(taskId ?? markdown).digest('hex').slice(0, 16)
    const name = Array.from(title.replace(/[.<>:"/\\|?*\p{Cc}]/gu, ' ').replace(/\s+/gu, ' ').trim()).slice(0, 40).join('')
    const relativePath = 'exports/剧本分析/' + (name || '全剧') + '-' + tag + '/资产提示词.md'
    const file = resolveWorkspaceRelativePath(root, relativePath)
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== markdown) writeTextFileAtomic(file, markdown)
    return { relativePath }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}
