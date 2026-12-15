import type { Shot } from './crewDeliveryContract'
import type { ResolvedWorld } from './crewWorldContinuity'
import { renderWorldChanges, renderWorldState, type CharacterLookCards } from './crewWorldPresentation'
import { CREW_COMPACT_SHOT_GROUPS } from '../shared/crewPromptPresentation'

/** Keep short camera notes on a single editable line. Long authored prose keeps its line breaks. */
function noteLine(notes: string[]) {
  const line = notes.join('　')
  return line.length <= 80 ? line : notes.join('\n')
}

/** A shot's action owns the performance. Camera fields describe what the viewer sees. */
export function compactShot(shot: Shot, number: string, elapsed: number, performance: string,
  boundary: ResolvedWorld | undefined, firstFrame: string | undefined, isFirst: boolean, isLast: boolean,
  looks?: CharacterLookCards, finalActions?: ReadonlySet<string>): string {
  const transition = shot.worldContinuity?.transition
  const levels = [
    ['前景', shot.foreground], ['中景', shot.midground], ['背景', shot.background],
  ].filter(([label, value]) => typeof value === 'string' && value.trim()
    && !/^(?:无|无特殊安排)[。.]?$/u.test(value.trim()) && !shot.framing?.includes(label + '：' + value.trim()))
  const framing = [
    '机位：' + [shot.lens, shot.cameraPosition].filter(Boolean).join('，'),
    '取景：' + shot.framing,
    ...levels.map(([label, value]) => label + '：' + value),
  ]
  const motion = [
    '运镜：' + shot.movement,
    ...(shot.focus ? ['焦点：' + shot.focus] : []),
    ...(shot.endFraming !== shot.framing ? ['落幅：' + shot.endFraming] : []),
  ]
  const picture = [noteLine(framing), noteLine(motion)]
  const light = [...new Set([shot.lighting, shot.lightingChange])].filter(value => typeof value === 'string' && value.trim()
    && value !== boundary?.start.lighting && !/^(?:无|保持|不变|保持不变|无变化)[。.]?$/u.test(value.trim()))
  // At intermediate cuts keep anything not already stated for that subject at that cut.
  if (!isLast && boundary) {
    const change = renderWorldChanges(boundary.start, boundary.end, { finalActions, lighting: light, sound: shot.sound })
    if (change) picture.push('接戏：' + change)
  }
  const [acting, camera, audio] = CREW_COMPACT_SHOT_GROUPS
  return [
    '镜头' + number + '｜' + elapsed + '–' + (elapsed + shot.duration) + '秒',
    ...(transition ? ['- 转场：' + (transition.kind === 'timeJump' ? '时间跳转' : '换场') + '，' + transition.basis] : []),
    ...(transition && !isFirst && boundary ? [renderWorldState(boundary.start, looks)] : []),
    ...(firstFrame ? ['- 首帧素材：' + firstFrame + '（已绑定）'] : []),
    '- ' + acting + '：\n' + (performance || (shot.environmentOnly ? '画面只见环境或物件。' : '【等待表演事件】')),
    '\n- ' + camera + '：\n' + picture.join('\n'),
    '\n- ' + audio + '：\n' + (light.length ? noteLine(['声音：' + shot.sound, '光照：' + light.join('\n')]) : shot.sound),
  ].join('\n')
}
