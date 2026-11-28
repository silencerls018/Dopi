import { assetFeedbackMode } from '../../../../electron/shared/canvasAssetFeedback'
import type { CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

export function canvasAssetFeedback(text: string, nodes: readonly GenerationCanvasNode[], selected: string[], canvasId: string, previous?: CanvasChatQuestion) {
  const visual = nodes.filter(node => ['image', 'asset', 'character', 'scene', 'keyframe'].includes(node.kind) || node.result?.type === 'image' || selected.includes(node.id) && node.prompt?.trim())
  const question = previous?.directionCanvasId === canvasId ? previous : undefined
  const buttonAnswer = !!question && text.startsWith('关于“' + question.prompt + '”：')
  const mode = buttonAnswer ? 'prompt' : assetFeedbackMode(text, !!visual.length, !!question)
  if (!mode) return
  const names = visual.filter(node => node.title.trim() && text.includes(node.title.trim()))
  const named = names.filter(node => !names.some(other => other.title !== node.title && other.title.includes(node.title)))
  const pinned = visual.find(node => node.id === question?.directionNodeId)
  const family = visual.filter(node => {
    const base = node.title.trim().replace(/[-－]\d+$/, '')
    return !!base && text.includes(base)
  })
  const candidates = named.length ? named : pinned ? [pinned] : family.length ? family : visual.filter(node => selected.includes(node.id))
  // If the user names a character with multiple numbered pictures, prefer the selected version from that family.
  const related = !buttonAnswer && !pinned && family.length > 1 && !named.some(node => /[-－]\d+$/.test(node.title)) ? family : candidates
  const selectedMatches = related.filter(node => selected.includes(node.id))
  const targets = selectedMatches.length === 1 ? selectedMatches : related.length ? related
    : visual.length === 1 && /这[个张版]|原词|我.{0,3}提示词/.test(text) ? visual : []
  const target = targets.length === 1 ? targets[0] : undefined
  const reference = [question && !buttonAnswer && '上一问：' + question.prompt,
    targets.length > 0 && '相关画布节点（按 ID 核实原文和版本）：' + JSON.stringify(targets.slice(0, 12).map(n => ({ nodeId: n.id, title: n.title }))),
    targets.length > 1 && '同名候选不唯一，先让用户点选版本。'].filter(Boolean).join('\n\n')
  return { mode, context: [text, reference].filter(Boolean).join('\n\n'), reference, target, targets }
}

// A provider may answer in prose instead of emitting its question tool. Keep a usable choice card in that case.
export function fallbackDirectionQuestion(canvasId: string, feedback: NonNullable<ReturnType<typeof canvasAssetFeedback>>, haveSource: boolean): CanvasChatQuestion {
  const { target, targets } = feedback
  const base = { id: crypto.randomUUID(), directionCanvasId: canvasId }
  if (targets.length > 1) return { ...base, prompt: '你想调整哪个版本？', options: targets.slice(0, 6).map(node => ({ id: node.id, label: node.title, value: '请先讨论「' + node.title + '」的修改方向，节点 ' + node.id })) }
  if (!haveSource) return { ...base, directionNodeId: target?.id, prompt: '从哪里核对这张图的原设定？', options: [
    { id: 'node', label: '从画布节点找', value: '先帮我定位并读取有原提示词的画布节点' },
    { id: 'paste', label: '我来补充原词', value: '我会在输入框补充原提示词，请等我发来' },
  ] }
  const subject = target ? '「' + target.title + '」' : '这张图'
  const portrait = target?.categoryId === 'cast' || target?.meta?.assetType === 'character' || /人[物像]|角色|她|他/.test(feedback.context + (target?.prompt ?? ''))
  const directions = portrait ? [
    ['清冷克制', '眼神沉静，表情收敛，用柔和侧光勾出面部轮廓'],
    ['温柔鲜活', '眉眼舒展，带一点自然笑意，保留真实肤质和眼里的光'],
    ['坚韧有力量', '目光坚定、下颌放松，用自然明暗表现骨相'],
  ] : [['光线与质感', '保留原有造型，调整光线、材质细节和真实感'], ['构图与层次', '保留原设定，通过视角、构图和背景层次突出主体']]
  return { ...base, ...(target && { directionNodeId: target.id }), prompt: subject + '更接近哪种感觉？',
    options: directions.map(([label, value], i) => ({ id: 'direction-' + i, label, value })) }
}
