import type { ShotBlockingCue } from './shotBlockingDraft'

type Phase = 'start' | 'end' | 'both' | 'moment'

// Older cues sometimes mixed a spatial anchor with a second clause about acting.
// Keep the anchor and spatial directions (including "右手边"), only drop identifiable gestures.
export function spatialText(value?: string) {
  return (value || '').split(/[，,；;]/u).map(part => part.trim()).filter(part =>
    part && !/^(?:(?:仅|只)?(?:左手|右手|双手|手指|指尖)(?!边|侧)(?:在|放|平放|搁|攥|收紧|发抖|颤|握|交|按|轻)|双腿交叠|目光|视线|先看|低头不看|身体前倾)/u.test(part)
  ).join('，').replace(/[。；，]+$/u, '')
}

export function locationPhrase(location: string, prefix: '在' | '移至') {
  const verb = /^(?:站在|坐在|跪在|蹲在|靠在|倚在|位于|在|从|向|沿|起身|绕过|走[到向出进过]|移[向至动到]|离开|进入|退[到后至]|停在|跟[到在随]|转[向身]|保持|留在|出门|穿过|跑[向到出进]|滑[向到出进]|抵达)/u
  return location && !verb.test(location) ? prefix + location : location
}

function actorDescription(actor: ShotBlockingCue['actors'][number], phase: Phase, fromEditedImage: boolean) {
  const start = spatialText(actor.position)
  const end = spatialText(actor.endPosition)
  const moved = !!end && end !== start && !/^(?:原位|原座位|位置|站位)(?:不动|不变|未变|保持)/u.test(end)
  const atDestination = moved && (phase === 'end' || fromEditedImage)
  const facing = spatialText(actor.facing)
  const orientation = facing && !atDestination ? (/^(?:朝|面向|面朝|正对|背对|向)/u.test(facing) ? facing : '面向' + facing) : ''
  const motion = moved && !atDestination && (phase === 'both' || phase === 'moment') ?
    '，' + (phase === 'both' ? '结束时' : '随后') + locationPhrase(end,'移至') : ''
  const location = atDestination ? end : start
  const lineColor = actor.color.endsWith('线') ? actor.color : actor.color+'线'
  return actor.name + '（' + lineColor + '）' + locationPhrase(location,'在') + (orientation ? '，' + orientation : '') + motion
}

export function describeShotBlockingImage(cue: ShotBlockingCue, phase: Phase, fromEditedImage = false) {
  if (!cue.actors.length) return '画面中无人。'
  return cue.actors.map(actor => actorDescription(actor, phase, fromEditedImage)).join('；') + '。'
}
