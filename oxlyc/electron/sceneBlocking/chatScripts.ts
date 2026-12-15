import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'

export const chatScriptFolder = '.oxlyc/blocking-scripts'
const keyPattern = /^[a-f0-9]{64}$/
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
type Script = { projectId: string; title: string; script: string; revision: string }

export function readChatScript(root: string, projectId: string, sourceKey: string) {
  if (!keyPattern.test(sourceKey)) throw new Error('剧本来源编号无效。')
  const file = resolveWorkspaceRelativePath(root, chatScriptFolder + '/' + sourceKey + '.json')
  if (!fs.existsSync(file)) throw new Error('原聊天剧本已移走，请重新登记原文。')
  const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as Script
  if (
    doc?.projectId !== projectId ||
    typeof doc.title !== 'string' ||
    digest(doc.title) !== sourceKey ||
    typeof doc.script !== 'string' ||
    digest(doc.script) !== doc.revision
  )
    throw new Error('已保存的剧本与来源记录不一致。')
  return doc
}

export function listChatScripts(root: string, projectId: string) {
  const dir = resolveWorkspaceRelativePath(root, chatScriptFolder)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((file) => /^[a-f0-9]{64}\.json$/.test(file))
    .map((file) => {
      const sourceKey = file.slice(0, -5)
      const { title, revision } = readChatScript(root, projectId, sourceKey)
      return { title, sourceKey, revision }
    })
}

export function registerChatScript(
  root: string,
  projectId: string,
  title: string,
  script: string,
  expectedSourceRevision?: string,
) {
  if (!script.trim()) throw new Error('需要剧本原文。')
  const sourceKey = digest(title)
  const file = resolveWorkspaceRelativePath(root, chatScriptFolder + '/' + sourceKey + '.json')
  const revision = digest(script)
  const current = fs.existsSync(file) ? readChatScript(root, projectId, sourceKey) : undefined
  if (current?.revision !== revision) {
    if (current?.revision !== expectedSourceRevision)
      throw new Error(
        '同名剧本版本已变化，请用 sources 核对来源；只有用户明确要替换此稿时才带 expectedSourceRevision 更新。',
      )
    writeJsonFileAtomic(file, { projectId, title, script, revision } satisfies Script)
  }
  return { sourceKey, title, revision }
}
