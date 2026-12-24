import { isTextPromptEdge } from '../agent/referenceEdgeCapability'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { sortEdgesByOrder } from '../model/graphOps'
import { docToPlainText } from './textActions'
import { linkedMarkdownPromptForTarget, selectedLinkedMarkdownPrompt } from '../model/linkedMarkdownPrompts'
import { elevenLabsPurpose } from '../../../../electron/catalog/elevenLabsSchema'
import { elevenAudioMode } from '../../../../electron/catalog/elevenLabsMusicPlan'

type TextPromptContext = {
  nodes?: readonly GenerationCanvasNode[]
  edges?: readonly GenerationCanvasEdge[]
}

/** Keep spend estimates and execution consistent. Arrangement and extraction have no prompt input. */
export function withMusicTextPrompts(node: GenerationCanvasNode, context?: TextPromptContext) {
  if (elevenLabsPurpose(node.meta) !== 'music') return node
  const mode = elevenAudioMode(node.meta, 'music')
  return ['music', 'reference_music', 'inpaint', 'video_music'].includes(mode)
    ? withConnectedTextPrompts(node, context) : { ...node, prompt: '' }
}

function textNodePlainContent(node: GenerationCanvasNode, target?: GenerationCanvasNode): string {
  const linkedPrompt = target
    ? linkedMarkdownPromptForTarget(node, target)
    : selectedLinkedMarkdownPrompt(node)
  if (linkedPrompt?.text.trim()) return linkedPrompt.text.trim()
  const docText = docToPlainText(node.contentJson)
  if (docText) return docText
  const resultText = typeof node.result?.text === 'string' ? node.result.text.trim() : ''
  if (resultText) return resultText
  return (node.prompt || '').trim()
}

export function collectConnectedTextPromptParts(
  node: GenerationCanvasNode,
  context: TextPromptContext = {},
): string[] {
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind !== 'image' && executionKind !== 'video' && executionKind !== 'audio') return []

  const nodes = context.nodes || [node]
  const edges = context.edges || []
  if (edges.length === 0) return []

  const nodesById = new Map(nodes.map((candidate) => [candidate.id, candidate]))
  const seenSources = new Set<string>()
  const parts: string[] = []
  for (const edge of sortEdgesByOrder([...edges])) {
    if (edge.target !== node.id || seenSources.has(edge.source)) continue
    const source = nodesById.get(edge.source)
    if (!source || !isTextPromptEdge(source, node, edge.mode)) continue
    // MD 是显式同步的提示词来源，生成请求不得再隐式拼接原文。
    if (Array.isArray(source.meta?.markdownPromptOptions)) continue
    const text = textNodePlainContent(source, node)
    if (!text) continue
    seenSources.add(source.id)
    parts.push(text)
  }
  return parts
}

export function withConnectedTextPrompts(
  node: GenerationCanvasNode,
  context: TextPromptContext = {},
): GenerationCanvasNode {
  const basePrompt = (node.prompt || '').trim()
  const textParts = collectConnectedTextPromptParts(node, context).filter((part) => part.trim() !== basePrompt)
  if (textParts.length === 0) return node
  const prompt = [basePrompt, ...textParts].filter(Boolean).join('\n\n')
  return prompt === (node.prompt || '') ? node : { ...node, prompt }
}
