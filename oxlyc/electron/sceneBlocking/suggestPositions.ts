import type { BlockingRole } from './draftCast'

export type OnScreenBeat = { speaker: string } | { action: string }

function namePattern(role: BlockingRole, roles: readonly BlockingRole[]) {
  const first = role.name.split(/\s+/u)[0]
  const uniqueFirst = /^[a-z]/iu.test(first) && !roles.some(r => r.id !== role.id && r.name.split(/\s+/u)[0] === first)
  const forms = [...new Set([role.name, ...(role.aliases || []), ...(uniqueFirst ? [first] : [])])]
  return forms.filter(Boolean).map(value => {
    const literal = value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    return /^[a-z]/iu.test(value) ? '(?<![a-z0-9])' + literal + '(?![a-z0-9])' : literal
  }).join('|')
}

export function castMentionedIn(roles: readonly BlockingRole[], text: string) {
  return roles.filter(role => new RegExp('(?:' + namePattern(role, roles) + ')', 'iu').test(text))
}

const arrival = /^(?:[，,\s]*(?:此时|随后|这时|才|突然|匆匆|缓缓|从[^，。；]{1,14})?\s*(?:才|刚|又|重新)?(?:进门|推门而入|进场|入场|进屋|登场|赶到|回到(?:大厅|教室|屋内|球场|球馆|冰场|室内|房间|舞台)|(?:推开门|推门|开门)(?:进来|进入)|(?:走|跑|冲|滑|跨)(?:进|入)|enters?\b|arrives?\b|walks?\s+in\b))/iu
const interaction = /递给|递过|递出|交给|交接|接过|接住|握手|拥抱|扶起|搀扶|对视|对峙|对话|交谈|hands?\s+(?:her|him|over)|passes?\b|shakes?\s+hands|embraces?|faces?\s+off/iu
const contact = /递|交给|交接|接过|接住|握手|拥抱|扶起|搀扶|hands?\s|passes?\b|embraces?/iu
const groupEntry = /(?:两队|双方|整队|队员们|球员们?|同学们|学生们|人群|一群|众人|全体|队伍|players|teams|students|crowd).{0,20}(?:(?:走|冲|跑|滑|涌|鱼贯|陆续|依次)(?:进|入)|进场|入场|登场|进屋|进入|enter|arrive)/iu
const emptySpace = /空无一人|空荡无人|四下无人|尚未有人入场|no one (?:is )?(?:inside|present)|empty (?:room|court|rink|stage)/iu
const leaves = /^[，,\s]*(?:此时|随后|这时|才|突然|匆匆|缓缓|转身|最终|终于|悄悄)*\s*(?:离开(?!一步|几步)|退场|离场|退出(?:房间|大厅|场地|房门)|(?:走|跑|滑)出(?!一步|几步|阴影|重围)|出门|exits?\b|leaves?\b(?!\s+(?:a note|a message))|walks? out\b)/iu
const mentioned = /(?:提到|提及|念出|想起|说起|呼唤|等待|盼着|屏幕显示|mentions?|remembers?|waits? for)\s*$/iu
const indirect = /^(?:的(?:声音|来信|名字|照片|消息|球衣号码)|['’]s (?:voice|photo|message))/iu

/** Translate the final play into drawable relative positions; suggested distances are editorial choices. */
export function suggestDefensivePositions(roles: readonly BlockingRole[], facts: readonly string[], hasGoal: boolean) {
  const proposed: string[] = []
  for (const role of roles) {
    const actor = '(?:' + namePattern(role,roles) + ')'
    const pressure = new RegExp('(?:对|向)' + actor + '(?:实施|形成|进行|的)?(?:身体冲撞|包夹|逼抢)', 'iu')
    if (facts.some(line => pressure.test(line))) proposed.push(role.name + '与对方逼抢球员保持近身对抗距离')
    const covers = new RegExp(actor + '(?:正|持续|不断|迅速|立即|主动)*回防', 'iu')
    if (facts.some(line => covers.test(line) && /封堵|堵住|封住|拦截/u.test(line)))
      proposed.push(role.name + (hasGoal ? '在进攻方与己方球门之间封住推进通道' : '占据对手的推进通道'))
  }
  return proposed.length ? '建议站位：' + proposed.join('；') + '。' : ''
}

/** Make only the missing opening choices. Explicit placement and later entrances always take precedence. */
export function suggestSceneOpening(roles: readonly BlockingRole[], beats: readonly OnScreenBeat[], anchored: string[], rink = false) {
  const gate = beats.findIndex(beat => 'action' in beat && groupEntry.test(beat.action))
  const empty = beats.findIndex(beat => 'action' in beat && emptySpace.test(beat.action))
  // Apply shared verbs to both named subjects in “林岚和程野走出大厅”.
  const actorNames = roles.map(role => namePattern(role, roles)).filter(Boolean).join('|')
  const coSubjects = actorNames ? new RegExp('^(?:\\s*(?:和|与|及|、|and)\\s*(?:' + actorNames + '))+\\s*', 'iu') : null
  const cast = roles.map(role => {
    const name = new RegExp('(?:' + namePattern(role, roles) + ')', 'iu')
    let firstEvidence = -1, firstPhysical = -1, firstIsArrival = false, gone = false
    beats.forEach((beat,index) => {
      const action = 'action' in beat
      const line = action ? beat.action : beat.speaker
      const match = name.exec(line)
      if (!match) return
      const before = line.slice(0, match.index), after = line.slice(match.index + match[0].length)
      if (action && (mentioned.test(before) || indirect.test(after))) return
      const predicate = coSubjects ? after.replace(coSubjects, '') : after
      const arrives = action && arrival.test(predicate)
      if (firstEvidence < 0) {
        firstEvidence = index
        firstIsArrival = arrives && !/(?:场边|冰面上|屋内|室内|房间里|桌旁|人群中)[，,、\s]/u.test(before)
      }
      if (!action) return
      if (firstPhysical < 0) firstPhysical = index
      if (arrives) gone = false
      else if (leaves.test(predicate)) gone = true
    })
    const beforeGate = gate < 0 || firstPhysical >= 0 && firstPhysical < gate
    const afterEmptyOpening = empty >= 0 && (firstEvidence < 0 || firstEvidence > empty)
    return { role, name, entersLater: firstIsArrival || !beforeGate || afterEmptyOpening,
      inClosing: !gone && (gate < 0 || firstPhysical >= 0), placed: anchored.some(s => name.test(s)) }
  })
  const closingCast = cast.filter(person => person.inClosing).map(person => person.role)
  const present = cast.filter(person => !person.entersLater)
  // A coach's line can be heard on the ice without putting the coach among the skaters.
  const missing = present.filter(person => !person.placed && !(rink && person.role.coach))
  if (!missing.length) return { suggestion: '', openingCast: present.map(person => person.role), closingCast, beforeGroupEntry: gate >= 0 }
  const actions = beats.flatMap(beat => 'action' in beat ? [beat.action] : [])
  const exchange = actions.find(line => interaction.test(line) && present.filter(person => person.name.test(line)).length === 2)
  const speakers = [...new Set(beats.flatMap(beat => 'speaker' in beat ?
    present.filter(person => person.name.test(beat.speaker)).map(person => person.role.id) : []))]
  const pair = exchange ? present.filter(person => person.name.test(exchange)) :
    speakers.length === 2 ? speakers.map(id => present.find(person => person.role.id === id)!) : []
  const proposed: string[] = []
  if (pair.length === 2) {
    const [left, right] = pair
    const object = exchange?.match(/(?:把|将)([^，。；]{1,16}?)(?:递给|递到|交给)/u)?.[1]
    const approach = exchange && actions.slice(0, actions.indexOf(exchange)).some(line =>
      pair.some(person => person.name.test(line)) && /(?:走|滑|移|跑|靠)(?:到|向|近)|approaches?|walks? (?:up )?to/iu.test(line))
    const spacing = approach ? '，两人之间留出稍后靠近的路线' :
      exchange && contact.test(exchange) ? '，间距以伸手能' + (object ? '递接' + object : '接触') + '为准' : '，彼此保持视线畅通'
    if (!left.placed && !right.placed) proposed.push(left.role.name + '与' + right.role.name + '分在两侧、相向略微错开' + spacing)
    else if (left.placed !== right.placed) proposed.push((left.placed ? right : left).role.name + '面向' + (left.placed ? left : right).role.name +
      spacing)
  }
  const background = missing.filter(person => !pair.includes(person) && /观众|球迷|听众|旁观者|围观群众|spectators?|audience|crowd/iu.test(person.role.name))
  if (background.length) proposed.push(background.map(person => person.role.name).join('、') +
    (actions.some(s => /看台|观众席|stands\b/iu.test(s)) ? '留在观众席内，视线朝向场内' : '置于围观区边缘，面向主要动作'))
  const remaining = missing.filter(person => !pair.includes(person) && !background.includes(person))
  if (remaining.length) {
    const names = remaining.map(person => person.role.name)
    if (present.length === 1) proposed.push(names[0] + '先置于主要表演区，一侧留出后续动作空间')
    else if (remaining.length === present.length) proposed.push(names[0] + '在主要表演区一侧，' +
      names.slice(1).join('、') + (names.length === 2 ? '在另一侧，与其保持视线畅通' : '沿另一侧错开，留出中间通路'))
    else proposed.push(names.join('、') + '沿表演区侧边错开，留出主要人物之间的动作通路')
  }
  return { openingCast: present.map(person => person.role), closingCast, beforeGroupEntry: gate >= 0, suggestion: proposed.length ? '建议站位：' + proposed.join('；') + '。' : '' }
}
