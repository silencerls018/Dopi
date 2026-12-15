export type BlockingExcerptPositions = { start?: string; end: string }

// Only physical actions of an on-screen subject count. Keep the words from the shot:
// "walks towards the door" does not establish that the actor reached the door.
const at = /(?:站|坐|蹲|跪|躺|趴|倚|靠|守|立|停|留|等|伏|倒|挡|卡|落)(?:在|于)|(?:站|坐|停|守|跪|靠)着|位于|身处|面向|面朝|背对|相对而立|隔(?:桌|网|窗|门|栏)相望|出现在|在(?=[^，。；]{0,20}(?:门口|入口|出口|场边|场上|侧翼|中圈|中央|中间|附近|对面|角落|之[间外内]|[上下左右前后旁边内外侧端]))|\b(?:stands?|sits?|kneels?|lies|remains?|faces?)\b/iu
const travel = /(?:退|走|跑|移|滑|冲|跨|扑|转移|绕|挪|爬|蹭)(?:了?到|至|向|入|进|出|开|回|近|过|远)|(?:折|退|回)到|来到|抵达|到达|靠近|离开|离去|退场|离场|进场|入场|出门|进门|落座|起身离席|起身|站起|坐下|蹲下|跪下|倒下|停下|停住|换位|回防|上前封堵|带球向前推进|包夹|逼抢|对(?=[\p{L} ]{1,20}(?:的)?(?:身体冲撞|包夹|逼抢))|被(?:抬|拖|带)(?:走|出)|\b(?:walks?|walked|runs?|ran|skates?|skated|moves?|moved|steps?|stepped|backs?|slides?|slid|turns?|retreats?|crosses|crossed|returns?|arrives?|reaches?|enters?|exits?|leaves|left|stops?)\b/iu
const adverb = /(?:正在|已经|仍然|依旧|一直|继续|慢慢|缓缓|迅速|突然|悄悄|终于|这才|马上|随即|立刻|径直|不断|开始加强|转身|独自|分别|一同|一起|先后|陆续|同时|随后|接着|原先|先是|正|先|仍|也|又|才)+$/u
const ignored = /(?:镜头|摄影机|摄像机|机位|旁白|画外|电话那头|电话另一端|目光|眼神|视线|焦点|倒影|影子|灯光|想象|仿佛|好像|听说|提到|提起|想起|要求|命令|如果|假如|或许|可能|假装|试图|想要|准备|打算|即将|将要|希望|本来|本想|尚未|还没|[未没不](?:有|曾|敢|肯)?(?:走|跑|去|退|离|滑|站|坐|在|到|动|起|入)|\b(?:camera|focus|gaze|imagines?|asks?|tells?|would|could|might|if|never|not|wants? to|about to|voice[\s-]*over)\b)/iu
const nonPerson = /(?:屏幕|场地|球场|房间|比分|车子|车辆|冰球$|皮球$|篮球$|足球$|球杆$|车灯|声音|画面|原文|字幕|照片|念头|泪水|汗珠|玻璃|风$|冰刀$|^球$|^门$|^光$|^它|的|把|将|让|被|说|看见|看到|看着|听到|以为|等待|请|别|不要|只有|the puck|the ball|sound|the car)/iu
const speaker = /^(?:[\p{L} .’'-]{1,45})(?:[（(][^）)]*[）)])?\s*[：:]/u
const directionPrefix = /^(?:动作|舞台说明|行动|画面|action|blocking)\s*[：:]\s*/iu
const discourse = /^(?:(?:紧接着|接下来|接着|随后|之后|然后|最后|最终|此时|这时|旋即|同时|开场时|开场|收尾时|片刻后|起初|原本|先是|原先|先|又|再)[，,\s]*)+/u
const locationPrefix = /^(?:冰面上|场边|屋内|门口|看台上|走廊里|舞台上|人群中)$/u
const pronoun = /^(?:他|她|他们|她们|两人|两个人|双方|he|she|they)$/iu
const pairPronoun = /^(?:两人|两个人|二人)(?=\p{Script=Han})/u
const resetsSpace = /^(?:(?:画面|镜头)?(?:切入|转入)?闪回(?:开始|结束)?|多年后|次日|翌日|(?:INT|EXT)\.)/iu
const activePlay = /带球突破|摔倒|跌倒|倒地|逼近|退防|扭打在一起|推搡|推了[^，。；]{1,12}一把|反推回来/u
const gaze = /看着|望向|注视着/u
const physicalSubject = /^[\p{L}][\p{L}· 、'’-]{0,45}$/u
const joinNames = /(?:、|和|与|及|\s+and\s+)/u

type Observation = { actor: string; text: string; moving: boolean; origin?: string; openingAction?: boolean }

// Explicit "from X to Y" describes both ends even if it is the shot's only action.
function observe(clause: string, previous: string | undefined): Observation | undefined {
  if (ignored.test(clause)) return
  const line = clause.replace(discourse, '').trim()
  const contact = activePlay.exec(line)
  const predicate = [at.exec(line), travel.exec(line), gaze.exec(line), contact]
    .filter((m): m is RegExpExecArray => m !== null).sort((a,b) => a.index - b.index)[0]
  if (!predicate) return
  if (/(?:还没|没有|未曾?|不再|别|不要|能否|是否|可能|差点|险些|避免)(?:向前|相互|用力)?$/u.test(line.slice(0, predicate.index))) return
  let prefix = line.slice(0, predicate.index)
  const from = prefix.match(/从([^，。；]{1,24})$/u)
  if (from) prefix = prefix.slice(0, from.index)
  const name = prefix.replace(/(?:愤怒地|静静地|紧紧地|默默地|还|正|仍)$/u, '').replace(adverb, '').trim()
  // Restrict the subject to a name or role. Conjunctions between named subjects are fine.
  if (name && (!physicalSubject.test(name) || nonPerson.test(name) ||
    /(?:说完|问起|拿着|沿着|然后|而是|打算|本以为|就要|不能|愿意|应该|必须|好让|正在)$/u.test(name))) return
  const inherited = !name || pronoun.test(name)
  const actor = inherited ? previous : name
  if (!actor) return
  const action = line.slice(from ? predicate.index : name.length).trim()
  return { actor, text: actor + (/^[a-z]/iu.test(action) ? ' ' : '') + action,
    moving: travel.test(predicate[0]) || predicate === contact || !!from, openingAction: predicate === contact && /突破|推了|扭打/u.test(predicate[0]),
    ...(from && { origin: actor + '在' + from[1] }) }
}

/** Use only evidence inside the supplied node excerpt, in screenplay order. Keep the
 * latest witnessed position for each actor, without importing the scene's final setup. */
export function blockingExcerptPositions(excerpt: string): BlockingExcerptPositions | undefined {
  const opening = new Map<string, string>(), closing = new Map<string, string>()
  let previous: string | undefined, firstAction: string | undefined, moving = false
  // Blank quoted subtitles and dialogue before punctuation splitting, including multiline speech.
  const script = excerpt.replace(/[“「『][\s\S]*?[”」』]|"[^"]*"/gu, ' ').replace(/[*_\\]/gu, '')
  for (let line of script.split(/\r?\n/u)) {
    line = line.trim().replace(/^[△▲●•*-]\s*/u, '').replace(directionPrefix, '')
    if (!line || speaker.test(line) || /^[（(]|^[A-Z][A-Z '’-]{1,32}$/.test(line)) { previous = undefined; continue }
    for (const sentence of line.split(/[。！？!?；;]|\.(?=\s|$)/u)) {
      if (resetsSpace.test(sentence.trim())) { opening.clear(); closing.clear(); previous = undefined; firstAction = undefined; moving = true; continue }
      if (/(?:如果|假如|要是|if\s|imagines?\b)[^，,]*[，,]/iu.test(sentence)) { previous = undefined; continue }
      let localActor = previous
      const clauses = sentence.replace(/(?<=[\p{L}])(?:紧接着|随后|接着|然后|继而|而后|最后|再)(?=(?:转身)?(?:走|跑|滑|退|移|冲|跨|进|出|抵|坐|停|离|回))/gu, '，').split(/[，,]/u)
      for (const [index, raw] of clauses.entries()) {
        const clause = raw.trim()
        if (!clause) continue
        // A referee/teacher etc. can intervene after a pair's action. Their separation supersedes the scuffle.
        const separated = /^(.*?)(?:将|把)(?:他们|她们|两人|双方)(?:拉开|隔开|分开)$/u.exec(clause)
        if (separated && !ignored.test(clause) && !/没|未|不|别/u.test(separated[1])) {
          const actor = separated[1].replace(adverb, '').trim() || localActor
          if (actor && physicalSubject.test(actor) && !nonPerson.test(actor)) {
            const pair = [...closing.keys()].filter(p => /推了|扭打|反推|推搡/u.test(closing.get(p)!))
            const text = actor + '将' + (pair.length === 2 ? pair.join('与') : '两人') + '分开'
            if (pair.length === 2) for (const p of pair) closing.delete(p)
            closing.set(actor, text)
            moving = true
            localActor = actor
            continue
          }
        }
        if (index && localActor && /^(?:封堵|封住|卡住|挡住)(?:对方|对手|防守球员|.{1,8}(?:路线|去路|入口))/u.test(clause)) {
          const known = closing.get(localActor)
          if (known) closing.set(localActor, known + '，' + clause)
          continue
        }
        const subject = pairPronoun.test(clause) ? (closing.size === 2 ? [...closing.keys()].join('与') : undefined) : localActor
        const fact = observe(clause, subject)
        if (!fact) {
          if (!subject && /^(?:他|她|两人|双方|he |she |they )/iu.test(clause) && observe(clause, '该人物')?.moving) {
            // A clearly witnessed move, but no reliable identity. Earlier positions
            // alone no longer prove who was left standing where at the end.
            closing.clear()
            moving = true
          }
          // Carry the subject of a gesture across its comma, without treating a whistle or removing a helmet as a location.
          const gesture = /^([\p{L}· '’-]{1,45}?)(?:立刻|随即|缓缓)?(?:吹哨|摘下|脱下|放下)[^，。；]*$/u.exec(clause)
          if (!locationPrefix.test(clause)) localActor = gesture && !ignored.test(clause) && !nonPerson.test(gesture[1]) ? gesture[1].trim() : undefined
          continue
        }
        const { actor } = fact
        const members = actor.split(joinNames).map(s => s.trim()).filter(Boolean)
        if (fact.openingAction && !closing.size && !moving) firstAction = fact.text
        for (const member of members) {
          const action = fact.text.slice(actor.length)
          const text = members.length > 1 && /对峙|扭打|相对而立/u.test(action) ? fact.text : member + action
          if (!moving && !opening.has(member) && (fact.origin || !fact.moving))
            opening.set(member, fact.origin ? member + fact.origin.slice(actor.length) : text)
          const known = closing.get(member)
          const refine = /^(?:转身)?(?:停下|停住|面向|面朝|背对)|^\s+(?:stops?|faces?)\b/iu.test(action) ||
            (gaze.test(action) && !fact.moving && !at.test(action))
          closing.set(member, known && refine ? known + '，' + action.trim() : text)
        }
        if (fact.moving) moving = true
        localActor = actor
      }
      previous = localActor
    }
  }
  if (!closing.size) return
  const end = [...new Set(closing.values())].join('；')
  const start = [...new Set(opening.values())].join('；') || (firstAction && ![...closing.values()].includes(firstAction) ? firstAction : '')
  return { ...(start && { start }), end }
}
