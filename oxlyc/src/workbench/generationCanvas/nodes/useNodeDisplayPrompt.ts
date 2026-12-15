import React from 'react'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { hasMentions, projectPromptForDisplay, type PromptMentionReference } from '../../assets/promptMentions'
import { referenceNumberingToMentions, resolveReferenceNumbering } from './referenceNumbering'

type Graph = { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] }
const EMPTY: PromptMentionReference[] = []

// Prompt references can include historical results from nodes outside the direct
// incoming edges. Recheck the graph when it changes, but notify the preview only
// when the ordered references actually changed.
export function createPromptMentionSelector(node: GenerationCanvasNode | undefined): (state: Graph) => PromptMentionReference[] {
  if (!node || !hasMentions(node.prompt || '')) return () => EMPTY
  let previousNodes: Graph['nodes'] | undefined
  let previousEdges: Graph['edges'] | undefined
  let mentions = EMPTY
  return ({ nodes, edges }) => {
    if (nodes === previousNodes && edges === previousEdges) return mentions
    const entries = resolveReferenceNumbering(node, nodes, edges)
    const same = entries.length === mentions.length && entries.every(({ url, kind, index, label }, i) => {
      const old = mentions[i]
      return old.url === url && old.kind === kind && old.index === index && old.label === label
    })
    if (!same) mentions = referenceNumberingToMentions(entries)
    previousNodes = nodes
    previousEdges = edges
    return mentions
  }
}

export function useNodePromptMentions(node: GenerationCanvasNode | undefined): PromptMentionReference[] {
  const select = React.useMemo(() => createPromptMentionSelector(node), [node])
  return useGenerationCanvasStore(select)
}

/**
 * 把持久化 mention 标记按当前有序参考投影成非编辑态的 @ 文本。
 *
 * 编号与措辞都取自**真相源**（referenceNumbering）：画布上这行字写 @图1，
 * 文本框里的 chip 就必须是「图1」，请求里也是 @图1 —— 同一个节点只一种写法。
 * 措辞按档案：6home 认 @图N / @音频N，其余档案沿用 @imageN / @audioN（行为不变）。
 */
export function useNodeDisplayPrompt(node: GenerationCanvasNode | undefined): string {
  const prompt = node?.prompt || ''
  const references = useNodePromptMentions(node)
  return React.useMemo(() => projectPromptForDisplay(prompt, references, true), [prompt, references])
}
