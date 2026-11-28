import type { GenerationCanvasNode, GenerationCanvasEdge } from './generationCanvasTypes'
import { elevenLabsPurpose, record, type ElevenLabsCloneResult } from '../../../../electron/catalog/elevenLabsSchema'
import type { VoiceCloneSample } from '../../music/voiceCloneSamples'

export function isElevenLabsVoiceNode(node: GenerationCanvasNode) {
  return node.kind === 'audio' && (node.meta?.modelVendor || node.meta?.vendor) === 'elevenlabs' && elevenLabsPurpose(node.meta) === 'speech' && record(node.meta?.archetype).modeId !== 'conversion'
}
/** Sample edges are consumed by explicit voice creation, never by the TTS request. */
export function isElevenLabsVoiceSampleEdge(source: GenerationCanvasNode, target: GenerationCanvasNode, mode?: GenerationCanvasEdge['mode']) {
  return isElevenLabsVoiceNode(target) && (!mode || mode === 'reference') && (source.result?.type === 'audio' || source.kind === 'audio')
}
export function connectedVoiceSamples(node: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]): VoiceCloneSample[] {
  const byId = new Map(nodes.map(n => [n.id, n])), seen = new Set<string>()
  return edges.filter(e => e.target === node.id).flatMap(e => {
    const source = byId.get(e.source), url = source?.result?.url
    if (!source || !url || !isElevenLabsVoiceSampleEdge(source, node, e.mode) || seen.has(url)) return []
    seen.add(url)
    return [{ id: source.id, name: source.title || '声音样本', url }]
  })
}
export const voiceSamplesKey = (samples: VoiceCloneSample[]) => samples.map(s => s.url).sort().join('\n')
export function needsElevenLabsClone(node: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]) {
  if (!isElevenLabsVoiceNode(node) || node.meta?.elevenLabsVoiceMode === 'existing') return false
  const samples = connectedVoiceSamples(node, nodes, edges)
  if (!samples.length) return false
  const clone = record(node.meta?.elevenLabsClone)
  return clone.requiresVerification === true || clone.sampleKey !== voiceSamplesKey(samples) || clone.voiceId !== node.meta?.voice_id
}
export function cloneResultMeta(meta: Record<string, unknown>, result: ElevenLabsCloneResult, name: string, sampleKey: string) {
  return { ...meta, elevenLabsClone: { voiceId: result.voiceId, name, requiresVerification: result.requiresVerification, sampleKey },
    ...(!result.requiresVerification ? { voice_id: result.voiceId, elevenLabsVoiceMode: 'clone' } : {}) }
}
