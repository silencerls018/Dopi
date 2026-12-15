import type { CrewRole, Issue } from './crewDeliveryContract'
import type { ResolvedWorld } from './crewWorldContinuity'

// The project default applies to pictures, never to the length of a line or a node.
const regularShotSeconds = 4
const takeKinds = ['action', 'reaction', 'user'] as const
export type ContinuousTake = { kind: typeof takeKinds[number]; basis: string }

const cutGuide = '多人戏先排完整声音和并行反应，再定画面切点。通常每镜3～4秒，有效短反应可更短。信息落到谁就切谁的反应镜头（Reaction shot）。L-cut 先切听者，原说话人声音在画外接着走。J-cut 下一位的声音先入，再切到声源。按戏选择，听者不对他人口型。内心旁白无人听见，沿视线切向目标、关系细节或已成立的动作，再按需要接回。保留原声速、停顿、位置与动作进度，切画面不重说、不加时。'
const holdGuide = `现场接戏有多人时，人物镜头超过${regularShotSeconds}秒须拆出有信息的画面。仅不可中断的动作、必须完整看见的持续反应或用户明确指定长镜可例外，分别用 shots[].continuousTake={kind:"action"|"reaction"|"user",basis:"切开会丢失的具体变化或用户原要求"}。台词、旁白时长、缓推或气氛不能作为依据。此项仅内部使用。`

export function crewShotRhythmGuide(role: CrewRole, chained: boolean): string {
  if (role === 'director') return '多人戏在原有分镜意图里交代谁能听见、看见什么，信息何时改变谁。区分内心旁白与现场画外声，交给表演和摄影落实反应与切点。'
  if (role === 'acting') return '多人对白首轮就把有剧情依据的关键反应写成正式事件，交代触发、反应者、可见变化和与原声重叠的时段。仅备选动作放 reactionSuggestion。内心旁白不能触发旁人反应。estSeconds 是表演用时，不指定单镜长度。'
  if (role !== 'cinematography') return ''
  return cutGuide + (chained ? holdGuide : '')
}

// Use the actual cut states, including off-camera characters, rather than names
// mentioned in dialogue or the whole cast list. The editor supplies the reason.
export function checkShotRhythm(shot: Record<string, unknown>, world: ResolvedWorld | undefined, path: string): Issue[] {
  const hold = shot.continuousTake
  const required = world && shot.environmentOnly !== true && Number.isSafeInteger(shot.duration)
    && Number(shot.duration) > regularShotSeconds && Math.max(world.start.characters.length, world.end.characters.length) > 1
  if (!required && hold === undefined) return []
  if (hold && typeof hold === 'object' && !Array.isArray(hold) && 'kind' in hold && takeKinds.some(kind => kind === hold.kind)
    && 'basis' in hold && typeof hold.basis === 'string' && hold.basis.trim()) return []
  return [{ path: path + (required ? '.duration' : '.continuousTake'), message: required
    ? `本镜${shot.duration}秒。保留原表演时长，按触发切反应镜或视线目标，用 performanceTimeline 让声音跨镜，eventIds 只归属一次。请同步调整切点接戏和分组。${holdGuide}`
    : 'continuousTake 仅在有依据的长镜使用，请提供有效 kind 和非空 basis，或省略。' }]
}
