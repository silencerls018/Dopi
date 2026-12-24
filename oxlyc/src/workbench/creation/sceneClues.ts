/** Find evidence only in the current scene. Never manufacture a cast list from names mentioned in dialogue. */
export type SceneClue = { name: string; line: number }
export type SceneClues = { lines: SceneClue[]; props: SceneClue[]; cues: SceneClue[] }

const directions = /^(?:[△▲]\s*)?(?:【|\[)?(?:镜头\s*\d+[A-Za-z]?|第[一二三四五六七八九十\d]+镜|大?特写|中近景|近景|全景|中景|大?远景|俯拍|仰拍|空镜|跟拍|推镜|摇镜|慢推|主观镜头|POV|CLOSE[- ]?UP|CLOSE ON|INSERT|WIDE SHOT|ECU|CU|OTS|MS|WS)(?=$|[】\]：:，, ·、—-])/iu
const nonSpeaker = /^(?:[△▲【[（(]|人物|出场|角色|道具|时间|地点|场景|场次|内景|外景|画面|字幕|环境|音乐|音效|动作|说明|镜头|时长|旁白|对白|旁述|画外音|切[至到]|切换|转场|黑场|黑屏|淡入|淡出|闪回|景别|摄影|机位|运镜|光线|构图|焦距|焦段|焦点|光圈|快门|帧率|色温|灯光|画幅|导演|SCENE|INT\.|EXT\.|SFX|CUT TO|FADE )/iu
const actionSuffix = /(?:猛地|连忙|微微|突然|缓缓|轻轻|声音|转身|瞪大|双眼|闭眼|闭了|走向|举起|看向|冲着|望着|抬头|摇头|摆手|低下|忍不住|说着|一边|拿出|拿起|的话|自言自语)/u
const propWords = /手机|对讲机|耳机|钥匙|雨伞|手电筒|怀表|手表|项链|戒指|照片|相机|拍立得|酒杯|信封|行李箱|文件夹|手提箱|录音机|录音笔|打火机|门卡|银行卡|护照|证件|开关|扳手|望远镜|笔记本|手枪|长剑|匕首/gu

function speaker(raw: string) {
  if (raw.length > 40 || nonSpeaker.test(raw)) return
  const name = raw.trim().replace(/^@/u, '')
    .replace(/\s*[（(][^（）()]*[）)]\s*$/u, '')
    .replace(/(?:画外音|内心独白|旁白|(?<![a-z])(?:V\.?O|O\.?S)\.?)$/iu, '').trim()
    .replace(/(?:冷漠|喃喃|兴奋|贪财|嘟囔|无语|惊讶|紧张|犹豫|低声|轻声|大喊|放声|疑惑|激动|愤怒|哽咽|小声|笑道|怒道|说道)+$/u, '')
  if (actionSuffix.test(name) || nonSpeaker.test(name)) return
  if (/^[\p{Script=Han}][\p{Script=Han}·0-9]{0,5}$/u.test(name)) return name
  if (/^[A-Za-z][A-Za-z.' -]{0,27}$/u.test(name)) return name.trim()
}

export function collectSceneClues(text: string): SceneClues {
  const lines = new Map<string, number>()
  const props = new Map<string, number>()
  const cues: SceneClue[] = []
  const rows = text.split('\n')
  let spokenLine = -1
  rows.forEach((raw, line) => {
    const part = raw.trim()
    if (!part || line === spokenLine) return
    const direction = directions.test(part)
    if (direction) cues.push({ name: part.slice(0, 64), line })
    const dialog = !direction && /^([^：:]{1,40})[：:]\s*\S/u.exec(part)
    const cue = !direction && rows[line + 1]?.trim() &&
      /^(?:[A-Z][A-Z .'-]{1,24}(?:\s*\([^)]+\))?|[\p{Script=Han}·0-9]{1,6}(?:[（(][^）)]+[）)]|[：:]))$/u.test(part)
    if (dialog || cue) {
      const name = speaker(dialog ? dialog[1] : part.replace(/[：:]$/u, ''))
      if (name && !lines.has(name)) lines.set(name, line)
      if (name && cue && !/[：:]/u.test(rows[line + 1]) && !directions.test(rows[line + 1].trim())) spokenLine = line + 1
      if (name || (!/^道具[：:]/u.test(part) && !part.startsWith('△'))) return
    }
    if (/^(?:[“「‘"]|字幕|旁白|画外音)/u.test(part)) return
    for (const item of part.matchAll(propWords)) if (!props.has(item[0])) props.set(item[0], line)
  })
  const items = (list: Map<string, number>) => [...list].map(([name, line]) => ({ name, line }))
  return { lines: items(lines), props: items(props), cues }
}
