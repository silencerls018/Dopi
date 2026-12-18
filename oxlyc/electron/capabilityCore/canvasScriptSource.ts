import fs from 'node:fs'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { canvasPromptVersion } from './canvasReadView'
import { canvasNodeText } from './canvasNodeText'
import { archiveDirectorInput } from './crewHandoff'
import type { ProjectGateway } from './gateway'

/** Freeze one explicitly selected text node, including the lines outside the scene
 * so the director's line numbers still refer to a readable original. */
export async function canvasScriptSource(root: string, gateway: ProjectGateway, input: Record<string, unknown>) {
  const { nodeId, targetCanvasId, version } = input
  if (typeof nodeId !== 'string' || !nodeId.trim()) throw new Error('请指定原剧本文本节点的 nodeId')
  if (targetCanvasId !== undefined && (typeof targetCanvasId !== 'string' || !targetCanvasId.trim())) throw new Error('请选择有效的 targetCanvasId')
  const target = targetCanvasId ?? await gateway.locateNode?.(nodeId)
  const canvas = await gateway.readDoc(target)
  if (target && target !== canvas.capabilityCanvasId) throw new Error('原文所在画布已变化，请核对目标画布')
  const matches = canvas.nodes.filter(node => node.id === nodeId)
  if (matches.length !== 1 || matches[0].kind !== 'text') throw new Error('请核对本项目剧本所在的画布及唯一文本节点 ID')
  const { title } = matches[0]
  const prompt = canvasNodeText(matches[0])
  if (!prompt.trim() || Buffer.byteLength(prompt) > 4 * 1024 * 1024) {
    throw new Error('请指定有正文且不超过4MiB的剧本文本节点')
  }
  if (version !== undefined && version !== canvasPromptVersion(prompt)) throw new Error('剧本节点已变化，请重新读取节点并核对原文与行号')
  const key = JSON.stringify(['canvas', canvas.capabilityCanvasId, nodeId])
  const path = archiveDirectorInput(root, key, prompt)
  if (!path || fs.readFileSync(resolveWorkspaceRelativePath(root, path), 'utf8') !== prompt) {
    throw new Error('画布原文快照已变化，请核对后再开始制作')
  }
  return { path, title: title?.trim() || nodeId }
}
