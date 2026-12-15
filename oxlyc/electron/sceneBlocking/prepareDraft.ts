import { resolveBlockingColors, type BlockingFrame, type SceneBlockingRecord } from '../shared/sceneBlocking'
import type { BlockingScriptScene } from './scriptCatalog'
import { blockingCastMarkerNote, blockingFacingText, blockingFloorPosition, blockingLineArtPrompt, blockingPenColor } from '../shared/blockingLineArt'
import { blockingIdentityContext, introducedPeople, resolveOnScreenCast, type BlockingRole as Role } from './draftCast'
import { castMentionedIn, suggestDefensivePositions, suggestSceneOpening, type OnScreenBeat } from './suggestPositions'
import { blockingExcerptPositions } from '../shared/blockingExcerptPositions'

const castHeading = /^(?:本场(?:人物|角色)|出场(?:角色|人物)|人物|角色|cast)\s*[:：]\s*(.*)$/iu
const contextLabel = /^(?:(?:本场|故事|拍摄|镜头|画面)?(?:时间(?:线)?|时段|地点|场景|场次|场号|风格|格式|标题|主题|背景|基调|气氛|功能|目标|核心冲突|梗概|字幕|片名|英文片名|中文片名|色调|对白|台词|对话|声音|音效|音乐|旁白)|title(?: card)?|time|location|setting|scene|slugline|sound|music|dialogue|super|sfx|镜号|景别|机位|运镜|剪辑|时长|画幅|注释|备注)$/iu
const actionLabel = /(?:钩子|hook|转折|剧情|动作|行动|场面|调度|开场|收尾|节拍|画面内容|舞台说明|^画面$|^action$|^blocking$|^beat$)/iu
const titleDirection = /(?:片名|字卡|字幕|标题|片头|title card|on[- ]screen text|^SUPER\b)/iu
const spatialBreak = /^(?:(?:画面|镜头)?(?:切入|进入|转入)?闪回(?:画面|开始)?[—－…：:。.\s]*$|(?:画面|镜头)切至(?:另一|其他)|(?:[一二三四五六七八九十百\d]+年后|次日|翌日|多年后)[。.\s]*$|(?:字幕|字卡|SUPER)\s*[:：]\s*(?:[\w -]+ YEARS? LATER|[一二三四五六七八九十百\d]+年后))/iu
const returnCut = /^(?:[（(]\s*)?(?:(?:画面|镜头)\s*)?(?:切回|返回现实)|^(?:cut back to|end of flashback)\b/iu
const depictedScene = /(?:照片|合照|合影|相片|画像|旧录像|相框)(?:里|中|上)(?:[，,:：\s]|是|的|显示|拍着|站着|坐着)|(?:贴着|贴有|挂着|挂有)(?:一张|一幅)?(?:照片|合照|合影|画像)|\b(?:in the (?:photograph|photo|portrait)|the (?:photo|portrait) shows)\b/iu
const lensAction = /^(?:[（(]\s*)?(?:镜头|摄影机|画面)(?:[：:]|慢慢|缓缓|推近|拉远|特写|切至|对准|移向|切入|切出)/u
const timePrefix = /^(?:(?:闪回|回忆)(?:的|[，,：:｜|·—/\s]+)|[\d一二三四五六七八九十百几数多]+年[前后](?:的|[，,：:｜|·—/\s]+)?|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) years? (?:earlier|ago|later)[\s,:—-]+)/iu
const identityNote = /[（(][^）)]*(?:改名|更名|化名|曾用名|原名|又名|别名|现名|formerly known as|also known as)[^）)]*[）)]/giu
const angleDirection = /^(?:FADE|CUT|INT|EXT|SCENE|ANGLE|INSERT|BACK TO|CONTINUOUS|SUPER|TITLE|SMASH CUT|MATCH CUT|CLOSE UP|THE END|END OF|BLACK SCREEN|ON SCREEN)\b/iu
const offscreen = /(?:画外音|画外声|旁白|电话(?:另一端|那头)|voice[- ]over|\b[VO]\.\s*[OS]\.)/iu
const speech = /^([\p{Script=Han}·]{1,12}|[A-Z][\w.'’ -]{0,48})(?:\s*[（(][^）)]{1,30}[）)])?\s*[:：]/u
const reposition = /(?:走|跑|退|移|挪|冲|扑|滑|跨|绕|转移|撤)(?:了?到|至|向|近|进|出|入|离|回|过|开)|交换位置|换位|互换位置|离开(?:房间|座位|现场|门口|球场|冰场|长椅)|挡(?:在|住)(?:门|去路|入口)|(?:落座|起身离席)|\b(?:walks?|walked|runs?|ran|moves?|moved|steps?|stepped|crosses|crossed|retreats?)\s+(?:to|toward[s]?|into|out of|across|away from|over to|behind|past)\b|\b(?:exits?|enters?)\s+(?:the|a)\s+/iu
const nonMovement = /镜头|摄影机|机位|视线|目光|眼神|泪水|汗水|念头|焦点|特写|画面切|想象|闪回到|仿佛|似乎要|(?:[不没未]|想要|准备|打算|试图|将要|即将|别让|不要|如果|假如|希望|打算让).{0,9}(?:走|跑|退|移|挪|冲|扑|滑|跨|换位|离开)|\b(?:camera|gaze|focus|if|would|imagines?|wants? to|about to|never|not)\b/iu
const location = /站|坐|倚|靠|躺|蹲|跪|倒在|倒地|倒卧|地上|冰面上|面对|面向|背对|位于|隔着|门口|旁边|身旁|身后|左侧|右侧|入口|出口|中央|\b(?:stands?|sits?|lies|leans?|faces?|beside|behind|opposite|between|entrance|doorway)\b/iu
const genericSubject = /^(?:他|她|它|他们|她们|两人|众人|自己|随后|这时|接着|此时|有人|大家|从|只见|镜头|摄影机|画面|门|光线|影子|风|球|目光|视线|the|she|he|they|we|then|camera)$/iu
const spatialLead = /^([\p{Script=Han}·]{2,9}?|[A-Z][a-zA-Z'’-]+(?: [A-Z][a-zA-Z'’-]+){0,2})\s*(?:(?:正|仍|独自)?(?:站在|坐在|倚在|蹲在|跪在|走到|退到|跑到|走进|冲进|滑向)|\b(?:stands?|sits?|walks?|runs?|steps?)\b)/u
const movingProp = /(?:冰球|球杆|影子|光斑|水滴|汗珠|泪珠|车灯|烟雾|皮球|道具)(?:慢慢|径直|快速|突然|悄悄)?(?:滑|移|冲|滚|扑|飘)(?:到|至|向|进|过|入)/u
const displayLabel = /(?:屏幕|大屏|字幕|字卡|记分牌|计分牌|比分|screen|scoreboard|title card|supers?)/iu
const screenReport = /^(?:(?:大?屏幕|大屏|记分牌|计分牌)(?:上|正|正在)?(?:显示|亮出|写着|打出|滚动)|(?:最终)?比分(?:为|是|定格|\s*\d)|(?:the )?(?:screen|scoreboard) (?:shows?|reads?|displays?))/iu
const actionChange = /(?:退场|离场|出门|离席|进门|推门而入|回防|走过来|摔倒|倒地|扭打在一起|(?:将|把)两人(?:分开|拉开)|从(?:侧面|正面|背后|[左右]侧)(?:撞击|撞上)|上前(?:封堵|阻挡|拦截|阻拦)|(?:带球|运球)(?:向前|向后|沿边线|沿侧翼)?(?:推进|突破)|(?:侧翼|边线|底线).{0,10}(?:卡住|挡住|封堵)|对.{1,16}(?:身体冲撞|包夹|逼抢))|\b(?:leaves?|exits?)\b(?!\s+(?:a note|a message))/iu
const tacticalFact = /(?:中圈|侧翼|禁区|蓝线|球门|边线|队伍中央|开球|争球|射门|挡出|持球|回防|封堵|防守球员|守门员)/u
const nextPlay = /^(?:第[二三四五六七八九十\d]+(?:次进攻|次交锋|回合)|下一(?:回合|次进攻)|新一轮进攻)(?:开始)?[。！.\s]*$/u
const matchEnd = /^(?:比赛结束|终场哨(?:声)?(?:响起|吹响)|赛后|after the game|the game ends)[。！.\s]*$/iu
function changesPosition(clause: string) {
  const venueChange = /(?:离开|回到)(?:教室|大厅|厨房|球馆|舞台|屋子|卧室|办公室|宴会厅|会议室|房间|冰场)/u
  return (reposition.test(clause) || actionChange.test(clause) || venueChange.test(clause)) && !nonMovement.test(clause) && !movingProp.test(clause)
}

function localSceneFacts(scene: BlockingScriptScene, roster: Role[], identityContext: string, requireBody = true) {
  const cleanLine = (s: string) => s.trim().replace(/^#{1,6}\s*|\*\*/gu, '').replace(/^[-*]\s+/u, '')
    .replace(/^【([^】]{1,30})】\s*[:：]?\s*/u, '$1：')
  const lines = scene.text.split(/\r?\n/u).map(cleanLine)
  const index = lines.indexOf(cleanLine(scene.heading))
  const body = index < 0 ? lines : lines.slice(index + 1)
  if (requireBody && !body.some(Boolean)) throw new Error('本场只有标题，请先补充剧本正文或保存本场绘图提示词。')
  const names: string[] = []
  const teamNames = new Set<string>()
  const readMatchup = (value: string) => {
    const teams = /^(.{1,60}?)\s+(?:vs\.?|对阵)\s+(.{1,60}?)$/iu.exec(value.trim())
    if (teams) for (const team of teams.slice(1)) teamNames.add(team.trim().toLowerCase())
  }
  const unseen = new Set<string>()
  const stage: string[] = []
  const beats: OnScreenBeat[] = []
  let dialogueNext = false
  let screenNext = false
  let context = ''
  for (const [i, original] of body.entries()) {
    let line = original.replace(identityNote, '').trim()
    if (!line) { dialogueNext = false; continue }
    if (screenNext) { screenNext = false; readMatchup(line); continue }
    // One diagram occupies one continuous place and time. Later flashbacks or jumps require
    // their own setup; a return to the rink cannot be combined with a bedroom years later.
    if (stage.length && (spatialBreak.test(line) || returnCut.test(line))) break
    const cast = castHeading.exec(line)
    if (cast) {
      for (const part of cast[1].split(/[、，,;；]/u)) {
        const name = part.replace(/[（(].*$/u, '').trim()
        if (!name) continue
        if (offscreen.test(part)) unseen.add(name)
        else names.push(...name.split(/\s*[/／]\s*/u))
      }
      continue
    }
    const standaloneSpeaker = /^([A-Z][A-Z '’-]{1,38})(?:\s*\(([^)]+)\))?$/u.exec(line)
    if (angleDirection.test(line) || titleDirection.test(line) && !line.includes('：') && !line.includes(':')) continue
    if (standaloneSpeaker && !contextLabel.test(line)) {
      const next = body[i+1]?.trim() || ''
      if (!next || titleDirection.test(body[i-1] || '') || !/^(?:[“"「『(（]|[A-Z]['’a-z]|[\p{Script=Han}]{1,3}[，？！])/u.test(next) ||
        spatialLead.test(next) || introducedPeople(next).length) continue
      if (offscreen.test(line)) unseen.add(standaloneSpeaker[1].trim())
      else { names.push(standaloneSpeaker[1].trim()); beats.push({ speaker: standaloneSpeaker[1].trim() }) }
      dialogueNext = true
      continue
    }
    if (dialogueNext) { dialogueNext = false; continue }
    const label = /^([^:：]{1,34})\s*[:：]\s*(.*)$/u.exec(line)
    if (label && displayLabel.test(label[1])) { screenNext = !label[2].trim(); readMatchup(label[2]); continue }
    if (/^(?:解说员|播音员|旁白|画外音|主持人画外声)(?:[（(][^）)]*[）)])?$/u.test(line) && /^[“"「『（(]/u.test(body[i+1] || '')) {
      dialogueNext = true
      continue
    }
    if (label && contextLabel.test(label[1].trim())) {
      if (!context && /^(?:场景|地点|location|setting)$/iu.test(label[1].trim())) context = label[2].slice(0, 220)
      continue
    }
    if (label && actionLabel.test(label[1].trim())) line = label[2]
    const speaker = speech.exec(line)
    if (speaker) {
      const content = line.slice(speaker[0].length).trim()
      // Free-form field labels are not evidence of a person. A quoted line or an independently
      // identified speaker still supports common "NAME: dialogue" manuscript formats.
      const independent = [...names, ...roster.flatMap(r => [r.name, ...(r.aliases || [])])].includes(speaker[1].trim())
      if (offscreen.test(speaker[0]) || offscreen.test(speaker[1])) unseen.add(speaker[1])
      else if (independent || /^(?:[“"「『]|我|你|咱|别|请|不[要能]|I\b|We\b|You\b|Don't\b)/iu.test(content)) {
        names.push(speaker[1].trim())
        beats.push({ speaker: speaker[1].trim() })
      }
      continue
    }
    if (offscreen.test(line) || /^[“"「『]/u.test(line) || /^[（(].+[）)]$/u.test(line)) continue
    const prose = line.replace(/[“「『"][^”」』"\n]*[”」』"]/gu, '').replace(/^([△▲●\-*]\s*)+|^(?:动作|开场|行动|场面|调度|舞台说明|action)[:：]\s*/giu, '')
    for (const clause of prose.split(/(?<=[。！？!?；;])\s*|(?<=[a-z])\.\s+(?=[A-Z])/u)) {
      if (!clause.trim() || titleDirection.test(clause) || screenReport.test(clause.trim()) || depictedScene.test(clause) || lensAction.test(clause.trim())) continue
      const action = clause.trim().replace(timePrefix, '')
      stage.push(action)
      beats.push({ action })
      const subject = spatialLead.exec(action)?.[1]?.replace(/(?:随后|接着|刚刚|突然|终于|转身|缓缓|匆匆)$/u, '')
      if (subject && !genericSubject.test(subject) && !movingProp.test(action) && !/^(?:一名|几个|几名|一群|两名)/u.test(subject)) names.push(subject)
      names.push(...introducedPeople(action))
      if (/(?:观众席|看台)(?:上|中|内)?(?:座无虚席|坐满|挤满|人山人海)/u.test(clause)) names.push('观众')
      if (/裁判(?:员)?(?:将|把)(?:冰球|球).{0,10}(?:放|置|抛|摆)/u.test(clause)) names.push('裁判')
      for (const match of clause.matchAll(/(守门员|门将|后卫)(?=(?:上前|扑|挡出|封堵|拦截|把守|回防))/gu)) {
        if (!names.some(name => clause.includes(name + match[1]) || clause.includes(match[1] + name))) names.push(match[1])
      }
    }
  }
  const roles = resolveOnScreenCast(names.filter(name => !unseen.has(name) || stage.some(clause => clause.includes(name))), stage, roster, identityContext)
  const changes = stage.flatMap((clause, i) => changesPosition(clause) ? [i] : [])
  return { roles, stage, changes, context, beats, teamNames }
}
export function sceneBlockingPromptCast(scene: BlockingScriptScene, roster: Role[], identityContext = blockingIdentityContext(scene.text)) {
  if (!scene.text.trim() || scene.text.trim() === scene.heading.trim()) return []
  return localSceneFacts(scene, roster, identityContext, false).roles
}

const shortEvidence = (lines: string[]) => lines.slice(0, 8).map(line => line.slice(0, 360)).join(' ').slice(0, 1600)
/** Recognize the exact description stored by the original local writer before offering a replacement. */
export function legacyLocalOpening(scene: BlockingScriptScene, movement: string, requireOriginallyStatic = false) {
  const lines = scene.text.split(/\r?\n/u).map(s => s.trim().replace(/^#{1,6}\s*|\*\*/gu, ''))
  const start = lines.indexOf(scene.heading.replace(/^#{1,6}\s*|\*\*/gu, '').trim())
  const stage: string[] = []
  let dialogue = false
  for (const line of lines.slice(start + 1)) {
    if (!line) { dialogue = false; continue }
    if (castHeading.test(line)) continue
    if (/^([A-Z][A-Z '’-]{1,38})(?:\s*\(([^)]+)\))?$/u.test(line) && !/^(?:FADE|CUT|INT|EXT|SCENE|ANGLE|INSERT|BACK TO|CONTINUOUS)\b/u.test(line)) { dialogue = true; continue }
    if (dialogue || offscreen.test(line) || /^[“"「『]/u.test(line)) continue
    const speaker = speech.exec(line)
    if (speaker && !/^(?:动作|场面|行动|调度|开场|舞台说明|action)$/iu.test(speaker[1])) continue
    const prose = line.replace(/[“「『"][^”」』"\n]*[”」』"]/gu, '').replace(/^([△▲●\-*]\s*)+|^(?:动作|开场|行动|场面|调度|舞台说明|action)[:：]\s*/giu, '')
    stage.push(...prose.split(/(?<=[。！？!?；;])\s*|(?<=[a-z])\.\s+(?=[A-Z])/u).map(s => s.trim()).filter(Boolean))
  }
  const moving = stage.findIndex(s => reposition.test(s) && !nonMovement.test(s) && !movingProp.test(s))
  if (requireOriginallyStatic && moving >= 0) return ''
  const pre = moving < 0 ? stage : stage.slice(0, moving)
  const oldLocation = /站|坐|倚|靠|躺|蹲|跪|面对|面向|背对|位于|隔着|门口|旁边|身旁|身后|左侧|右侧|入口|出口|中央|\b(?:stands?|sits?|lies|leans?|faces?|beside|behind|opposite|between|entrance|doorway)\b/iu
  const anchored = pre.filter(s => oldLocation.test(s) && !nonMovement.test(s))
  return shortEvidence(anchored.length ? anchored : pre) || (movement ? '动作开始前一刻。即将发生的走位：' + movement : '剧本未给出确切位置，按本场出场关系安排建议站位。')
}
function boardNotes(frame: BlockingFrame | undefined, colors: Record<string,string>) {
  if (!frame || !(frame.actors.length || frame.anchors.length)) return ''
  const actors = frame.actors.map(a => a.name + '用' + blockingPenColor(colors[a.id]) + '线，位于' + blockingFloorPosition(a.x, a.y) + '，面向' + blockingFacingText(a.facing))
  const anchors = frame.anchors.map(a => a.label + '位于' + blockingFloorPosition(a.x, a.y))
  return '按站位板布局：' + [...actors,...anchors].join('；')
}

function settingNotes(scene: BlockingScriptScene, context: string, stage: readonly string[]) {
  const slug = /(?:\b(?:INT|EXT)\.|内景|外景)\s*[：:.·—-]?\s*(.+)$/iu.exec(scene.heading)
  const setting = (context || slug?.[1] || scene.locationAsset || '').trim().replace(timePrefix, '')
    .replace(/\s*[(（](?:闪回|回忆|[\d一二三四五六七八九十百几数多]+年[前后])[)）]/gu, '')
    .replace(/\s*[-/—·]\s*(?:白天|夜晚|清晨|黄昏|深夜|日|夜|DAY|NIGHT|DUSK|DAWN)\s*$/iu, '').trim()
  const venue = setting || scene.heading
  const action = stage.join(' ')
  const iceHockeyAction = /冰球|冰上曲棍球|ice hockey|\bpuck\b/iu.test(action) ||
    (/冰场|冰面|ice rink/iu.test(venue) && /带球|运球|射门|进球/u.test(action))
  const rink = /冰球(?:场|馆)|冰上曲棍球场|(?:ice )?hockey (?:rink|arena)/iu.test(venue) ||
    (iceHockeyAction && (/冰场|冰面|球馆|rink|arena/iu.test(venue) ||
      (!setting && /滑入冰场|滑上冰面|中圈争球|skate onto the ice/iu.test(action))))
  const offIce = /更衣室|卧室|办公室|发布会|会议室|停车场|走廊|通道|球馆外|冰球馆外|场馆外|locker room|office|corridor|bedroom|parking/iu.test(venue)
  return [
    setting && '本场地点：' + setting + '。',
    rink && !offIce && '按冰上冰球场画：冰面四角为圆弧，场地由围板和防护玻璃包围，两端设冰球球门，冰面标有中线、蓝线和争球圈。入画的冰球运动员穿冰刀、持冰球杆；比赛用扁平圆盘状冰球。',
  ].filter(Boolean).join('\n')
}

function oldGenericOpening(frame: BlockingFrame | undefined, prefix: string, roles: Role[]) {
  if (frame?.promptOrigin !== 'local' || !frame.prompt.includes('\n开场关系：' + frame.description + '\n')) return false
  const before = prefix + ' 建议站位：', after = '沿另一侧错开，留出中间通路。'
  if (!frame.description.startsWith(before) || !frame.description.endsWith(after)) return false
  const names = frame.description.slice(before.length, -after.length).split('在主要表演区一侧，')
  return names.length === 2 && [names[0], ...names[1].split('、')].every(name => roles.some(role => role.name === name))
}

export function draftBlockingFrames(scene: BlockingScriptScene, roster: Role[], palette: Record<string, string>, previous?: SceneBlockingRecord | null, identityContext = blockingIdentityContext(scene.text)) {
  const { roles, stage, changes, context, beats, teamNames } = localSceneFacts(scene, roster, identityContext)
  const roleIds = [...new Set([...roles.map(role => role.id), ...[...(previous?.A.actors ?? []), ...(previous?.B.actors ?? [])].map(a => a.id)])]
  const colors = resolveBlockingColors(palette, roleIds)
  const continuousAction = changes.length ? stage.slice(changes[0], changes[changes.length-1]+1)
    .filter(clause => changesPosition(clause) || tacticalFact.test(clause) || nextPlay.test(clause)) : []
  const movement = previous?.movement.trim() || (continuousAction.length > 20
    ? [...continuousAction.slice(0,10), ...continuousAction.slice(-10)] : continuousAction).map(line => line.slice(0,240)).join(' ').slice(0,2400)
  const pre = changes.length ? stage.slice(0, changes[0]) : stage
  const post = changes.length ? stage.slice(changes[changes.length - 1] + 1) : []
  const anchored = pre.filter(clause => location.test(clause) && !nonMovement.test(clause))
  const setting = settingNotes(scene, context, stage)
  const rink = setting.includes('按冰上冰球场画')
  const { suggestion, openingCast, closingCast, beforeGroupEntry } = suggestSceneOpening(roles, beats, anchored, rink)
  const carrier = changes.length && /(?:运球|带球)(?:向前)?(?:推进|突破)/u.test(stage[changes[0]]) ? stage[changes[0]] : ''
  const impact = carrier && /^(.*?)(?:突然)?从(侧面|正面|背后|[左右]侧)(?:撞击|撞上)([\p{L} ·-]+)[。！.]?$/iu.exec(stage[changes[0]+1] || '')
  const firstPlay = carrier && [carrier, impact && '建议站位：' + impact[1] + '在' + impact[3] + '的' + impact[2] + '准备拦截，取双方尚未接触的一瞬。'].filter(Boolean).join(' ')
  const priorOpening = previous?.A.description.trim()
  // Only discard the exact generic layout sentence the old local writer generated.
  // Keep all handwritten descriptions, board markers and heading information.
  const prefix = shortEvidence(anchored.length ? anchored : pre)
  const wasLocalSuggestion = firstPlay && oldGenericOpening(previous?.A, prefix, roles)
  const opening = (!wasLocalSuggestion && priorOpening) || [prefix, firstPlay || suggestion].filter(Boolean).join(' ') ||
    (roles.length && !openingCast.length ? '开场先保留场地，人物按剧本顺序入场。' : '本场尚无可辨认的人物站位，仅交代剧本中的场地。')
  const base = [
    '单幅场次站位图，从上向下 45° 斜俯拍全景，人物脚下位置与相对距离清楚可见。',
    setting,
    '每位在场人物只出现一次。画外声音留在画外。',
  ].filter(Boolean).join('\n')
  const pens = (cast: Role[], afterMatch = false) => cast.length ? '人物轮廓用笔（只画该时刻在场者）：' + cast.map(role => role.name +
    (role.coach && rink ? (afterMatch ? '（教练，穿本场教练服装，按赛后动作与位置）' : '（教练，沿用本场教练服装；按剧本动作，未安排上场时在场边空手观察）') :
      teamNames.has(role.name.toLowerCase()) ? '（用球员群像表示，已具名队员只画一次）' : /^(观众|球迷|人群|群众)$/u.test(role.name) ? '（人群作一组）' : '') +
    ' ' + blockingPenColor(colors[role.id]) + '线').join('；') + '。' : '仅标出本场实际入画的人物；空场只画场地与地标。'
  const atOpening = new Set(castMentionedIn(roles, [...pre,carrier].join(' ')).map(role => role.id))
  const activeOpening = firstPlay ? openingCast.filter(role => !(role.coach || role.name === '裁判') ||
    atOpening.has(role.id) || previous?.A.actors.some(actor => actor.id === role.id)) : openingCast
  const openingPrompt = [base, pens(activeOpening), blockingCastMarkerNote(roles, activeOpening, colors), '开场关系：' + opening, boardNotes(previous?.A, colors),
    beforeGroupEntry && !previous?.A.description.trim() && '取集体入场以前的开场瞬间；尚未进场的人留在画外。',
    '只画动作发生前的一个瞬间。剧本没有指定的方位作为建议站位，保持人物与地标易于辨认。'].filter(Boolean).join('\n')
  const finalPositions = post.filter(clause => (location.test(clause) || tacticalFact.test(clause)) && !nonMovement.test(clause))
  const selected = previous?.movement.trim()
  const stop = selected && stage.filter(s => s === selected).length === 1 ? stage.indexOf(selected) : -1
  const lastChange = stop >= 0 ? stop : changes[changes.length-1]
  const afterGame = stage.reduce((last,s,i) => matchEnd.test(s) && i < lastChange ? i : last, -1)
  const latestPlay = stage.reduce((last,clause,i) => nextPlay.test(clause) && i <= lastChange ? i : last,-1)
  const ending = afterGame >= 0 ? stage.slice(afterGame, stop >= 0 ? stop + 1 : undefined) : []
  const closingFacts = afterGame >= 0 ? ending.filter(s => matchEnd.test(s) || changesPosition(s) || location.test(s) || /摘下|看着|望向/u.test(s)) :
    stop >= 0 ? stage.slice(Math.max(0,latestPlay), stop+1).filter(s => changesPosition(s) || location.test(s)) :
    latestPlay >= 0 && latestPlay <= changes[changes.length-1]
    ? stage.slice(latestPlay).filter(clause => nextPlay.test(clause) || changesPosition(clause) || tacticalFact.test(clause) || location.test(clause))
    : changes.length ? [stage[changes[changes.length-1]], ...finalPositions] : []
  const goalSport = /冰球|足球|曲棍球|球门|ice hockey|soccer|football/iu.test([context,scene.heading,...stage].join(' '))
  const endCast = afterGame >= 0 ? castMentionedIn(closingCast, ending.join(' ')) : closingCast
  const selectedEnd = stop >= 0 ? blockingExcerptPositions(closingFacts.join('\n'))?.end : ''
  const after = previous?.B.description.trim() || [selectedEnd || shortEvidence(closingFacts), suggestDefensivePositions(endCast, closingFacts, goalSport)].filter(Boolean).join(' ') || movement
  const afterPrompt = [base, pens(endCast, afterGame >= 0), blockingCastMarkerNote(roles, endCast, colors), '完成时的空间关系：' + after,
    previous?.B.description.trim() === selected && selectedEnd && selectedEnd !== after && '截至这一次走位：' + selectedEnd,
    boardNotes(previous?.B, colors),
    '以开场图为参考，只画上述走位完成后的一瞬。保持相同机位、场地范围、地标和配色。已退场或仅传来声音的人留在画外。'].filter(Boolean).join('\n')
  return { movement, A: { prompt: blockingLineArtPrompt(openingPrompt), description: opening }, B: { prompt: blockingLineArtPrompt(afterPrompt), description: after },
    colors, roleIds }
}

