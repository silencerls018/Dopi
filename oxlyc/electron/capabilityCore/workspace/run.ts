import { digest, lastDelivery, publishWorkspaceFile } from './deliveries'
import fs from 'node:fs/promises'
import { readBoundedZip } from '../../ai/nativeCanvas/skillZip'
import { isCanvasArchiveName } from '../../shared/assistantFiles'
import { WORKSPACE_METHOD, type WorkspaceRequest } from '../../shared/canvasWorkspace'
import { canvasFileTurn, resolveCanvasAssistantAttachment } from '../canvasAssistantScope'
import { resolveCanvasAttachmentFile } from '../canvasAttachmentReader'
import { canvasFileContent } from '../canvasSubtitleDelivery'
import { workspaceAccess } from './access'
import { textFile, WorkspaceDrafts } from './drafts'
import { runWorkspaceCode } from './compute'

type State = { drafts: WorkspaceDrafts; pending?: Promise<unknown> }
const states = new WeakMap<AbortSignal, State>()

async function projectRoot(params: Record<string,unknown>) {
  const { projectDirById } = await import('../../projects/repository')
  const root = projectDirById(String(params.projectId))
  if (!root) throw new Error('找不到当前项目。')
  return root
}

async function loadFiles(input: WorkspaceRequest, params: Record<string,unknown>, signal: AbortSignal) {
  const { owner, skillId } = workspaceAccess(signal)
  if (input.source === 'selectedSkill') {
    if (!skillId?.startsWith('user:')) throw new Error('本轮未选中用户 Skill。')
    const { readInstalledNativeSkillPackage } = await import('../../ai/nativeCanvas/skills')
    return readInstalledNativeSkillPackage(skillId).pkg.files
  }
  let path: string, fileName: string, expected: string | undefined
  if (input.source === 'lastExport') {
    const last = lastDelivery(owner)
    if (!last) throw new Error('当前会话暂无可继续修改的工作区交付。可附上已有文件。')
    const { resolveAssistantFile } = await import('../../workspace/assistantFile')
    path = resolveAssistantFile(await projectRoot(params), last.receipt.path)
    fileName = last.receipt.fileName
    expected = last.digest
  } else {
    const { attachment } = resolveCanvasAssistantAttachment({ ...params, attachmentId:input.attachmentId }, 'read')
    path = await resolveCanvasAttachmentFile(attachment, String(params.projectId))
    fileName = attachment.fileName
  }
  if ((await fs.stat(path)).size > (expected ? 32 : 8) * 1024 * 1024) throw new Error('工作区仅可导入 8 MB 内的文件。大文档请用附件工具分页读。')
  const bytes = await fs.readFile(path, { signal })
  if (expected && digest(bytes) !== expected) throw new Error('上一份交付在本机已改变，请重新附上要处理的版本。')
  return /\.(zip|skill)$/iu.test(fileName) && bytes.subarray(0,2).toString() === 'PK' ? readBoundedZip(bytes) :
    [{ relativePath: fileName, bytes }]
}

async function execute(params: Record<string,unknown>, signal: AbortSignal, state: State) {
  const input = params.request as WorkspaceRequest
  const { drafts } = state
  const active = () => { signal.throwIfAborted(); canvasFileTurn(params, WORKSPACE_METHOD) }
  active()
  switch (input.action) {
    case 'list': return drafts.list()
    case 'read': {
      const text = drafts.read(input.path)
      const offset = input.offset ?? 0
      if (offset > text.length) throw new Error('读取偏移量超过正文长度。')
      const end = Math.min(text.length, offset + 16000)
      return { text:text.slice(offset,end), complete:end === text.length, ...(end < text.length && { nextOffset:end }) }
    }
    case 'import': {
      const files = await loadFiles(input, params, signal)
      active()
      drafts.merge(files, false)
      if (input.source === 'lastExport' || input.source === 'selectedSkill') {
        const grant = workspaceAccess(signal)
        grant.allowExport ||= grant.allowRevision
      }
      return drafts.list()
    }
    case 'write':
      if (!input.files) throw new Error('请提供要写入工作区的 files 数组。')
      drafts.merge(input.files.map(file => textFile(file.path, file.content)), true)
      return drafts.list()
    case 'move':
      if (!input.destination) throw new Error('移动草稿需要新的相对路径 destination。')
      return drafts.relocate(input.path, input.destination)
    case 'remove': return drafts.relocate(input.path)
    case 'run': {
      if (!input.code) throw new Error('请提供 JavaScript 函数体 code。')
      const { result, files } = await runWorkspaceCode(input.code, drafts.inputs(), signal)
      active()
      if (files) drafts.merge(Object.entries(files).map(([name,text]) => textFile(name,text)), true)
      return { result, ...drafts.list() }
    }
    case 'export': {
      const { allowExport, recovery } = workspaceAccess(signal)
      if (!allowExport && !recovery) throw new Error('本轮未确认导出需求，未保存文件。')
      const name = input.fileName
      if (!name || input.skill && !isCanvasArchiveName(name)) throw new Error('交付时请传 fileName，Skill 需使用 .zip。')
      const root = await projectRoot(params)
      active()
      const bundle = isCanvasArchiveName(name) ? drafts.archive(input.skill) : undefined
      const content = bundle ? '' : await canvasFileContent(params, { fileName:name, content:drafts.read(input.path) })
      return publishWorkspaceFile(signal, root, name, bundle ?? { content }, active)
    }
  }
}

export function runWorkspace(params: Record<string,unknown>) {
  const signal = canvasFileTurn(params, WORKSPACE_METHOD)
  const state: State = states.get(signal) ?? { drafts: new WorkspaceDrafts() }
  states.set(signal, state)
  const run = () => execute(params, signal, state)
  const result = state.pending ? state.pending.then(run, run) : run()
  state.pending = result.then(() => undefined, () => undefined)
  return result
}
