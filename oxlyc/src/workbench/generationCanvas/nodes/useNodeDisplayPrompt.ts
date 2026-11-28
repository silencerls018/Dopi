import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { projectPromptForDisplay } from '../../assets/promptMentions'
import { referenceNumberingToMentions, resolveReferenceNumbering } from './referenceNumbering'

/**
 * 把持久化 mention 标记按当前有序参考投影成非编辑态的 @ 文本。
 *
 * 编号与措辞都取自**真相源**（referenceNumbering）：画布上这行字写 @图1，
 * 文本框里的 chip 就必须是「图1」，请求里也是 @图1 —— 同一个节点只一种写法。
 * 措辞按档案：6home 认 @图N / @音频N，其余档案沿用 @imageN / @audioN（行为不变）。
 */
export function useNodeDisplayPrompt(node: GenerationCanvasNode): string {
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  return React.useMemo(() => {
    const references = referenceNumberingToMentions(resolveReferenceNumbering(node, nodes, edges))
    // Keep blank lines and spacing identical to the editable document.
    return projectPromptForDisplay(node.prompt || '', references, true)
  }, [edges, node, nodes])
}
