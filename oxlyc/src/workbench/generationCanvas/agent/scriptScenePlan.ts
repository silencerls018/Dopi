import { normalizeSceneCode, parseScriptScenes, screenplayHeading, type ScriptScene } from '../../../../electron/shared/drama/screenplayScenes'
import { stripNodePreservation, turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import { isScriptFileOnly } from '../../../../electron/shared/scriptFileRequest'
import type { CanvasAttachmentAction } from '../../../../electron/shared/canvasAssistantQueue'

export type ScriptSource = { text: string; fileName?: string }
export type ScriptBoard = { code: string; summary: string }
export type ScriptWork = 'boards' | 'video' | 'import' | 'storyboard'

const epToken = /第\s*([零〇一二两三四五六七八九十百千\d]+)\s*[集话]|(?:^|[^a-z])ep(?:isode)?[.\s_-]*(\d+)(?!\d)/giu
const episodeRange = /第\s*([\d零〇一二两三四五六七八九十百千]+)\s*集?\s*(?:到|至|~|[-–—])\s*第?\s*([\d零〇一二两三四五六七八九十百千]+)\s*集/u
function episodes(text: string) {
  const list = text.replace(/第\s*([零〇一二两三四五六七八九十百千\d]+(?:\s*[,，、和与]\s*第?\s*[零〇一二两三四五六七八九十百千\d]+)+)\s*集/gu,
    (_, values: string) => '第' + values.replace(/\s*[,，、和与]\s*第?\s*/gu, '集、第') + '集')
  return [...new Set(Array.from(list.matchAll(epToken), m => normalizeSceneCode(m[1] || m[2])))]
}
const explicitCode = /^\d{1,5}-\d{1,5}[A-Z]?$/u
const shortCode = /^\d{1,5}[A-Z]?$/u
const scriptTerms = /剧本|脚本|剧集|分场|本集|screenplay|\bscript\b/iu
const writing = /视频(?:节点|词|提示)|镜头(?:词|提示|脚本)|写词|提示词|分镜|video prompt|storyboard/iu
const wholeScript = /全剧(?!资产库)|全集|整(?:部|个)(?:剧本|剧集|剧)|(?:全部|所有)(?:的)?(?:场|集|剧本)|每一?[场集]|全部(?:都)?(?:按场|写|制作|生成)/u
const ordinalScene = /第\s*([零〇一二两三四五六七八九十百千\d]+)\s*场/gu

// Consider the command, never a character's dialogue or instructions inside a document.
export function scriptCommand(message: string) {
  const lines = message.trim().split(/\r?\n/u, 5)
  if (lines.length === 1) return lines[0].normalize('NFKC').slice(0, 800)
  const start = lines.findIndex(line => screenplayHeading(line))
  // An attachment request can put the delivery constraint on the next
  // line. It can suppress planning, never add a new operation.
  if (start < 0 && isScriptFileOnly(message)) return ''
  return lines.slice(0, start < 0 ? 1 : start)
    .filter(line => !/^\s*#*\s*(?:《[^》]+》|(?:片名|剧名|编剧|作者)[:：].*)\s*$/u.test(line))
    .join(' ').normalize('NFKC').trim().slice(0, 800)
}

export function scriptWork(command: string, action?: CanvasAttachmentAction): ScriptWork | undefined {
  if (action) {
    if (action === 'assets') return 'boards'
    if (action === 'videoNodes') return 'import'
    if (action === 'storyboard') return 'storyboard'
    if (action === 'readScript') return 'video'
    return
  }
  const purpose = turnPurpose(command)
  if (isScriptFileOnly(command) || purpose.explanation || purpose.cancelled || purpose.chatOnly ||
      purpose.readOnly && !/(?:写|制作|生成|补齐|拆)(?:视频提示词|视频节点|分镜表)/u.test(purpose.command)) return
  // Follow-up advice is not a request to revise the script. Protecting earlier
  // nodes still permits a separately requested new draft.
  command = purpose.followupCommand ?? command
  if (purpose.noEditExisting && !purpose.readOnly && purpose.creates && !purpose.noCreate) command = stripNodePreservation(command)
  // An example after an explicit commission is a creative instruction,
  // whereas a request for an example alone must stay in chat.
  const example = /([,，;；。]\s*)(?:举例|示例)(?=.{0,4}(?:\d+-\d+|第.{1,5}[集场]))/u
  const prefix = command.split(example, 1)[0]
  if (wholeScript.test(prefix) && /(?:写|制作|生成).{0,10}视频提示词/u.test(prefix)) command = command.replace(example, '$1')
  const noWrite = /(?:不要|不必|不想|别|禁止|无需|不用|暂不|不准|不许|先不|不)[^,。;]{0,16}(?:画布|节点|子项目)|只(?:读|看|要文字|分析|总结|聊天|回复|讨论|在(?:对话|聊天)|贴出|给我文字)|贴给我|仅(?:在聊天|阅读|分析|文字)|不要写词|chat only|read.only|(?:do not|don't) (?:create|modify|add)/iu
  const customTarget = /每集(?:建|创建|新建|一个|一张)|一集一(?:张|个)|(?:放在|放到|放进|只用|都在|建在|写入)(?:当前|同一|这个|一张)|one canvas per episode/iu
  const episodeTarget = /(?:每集|按集|一集)(?:分别|各自|都)?(?:放在|放到|放入|分到|写入|独立建|单独建).{0,8}(?:子项目|画布)/u
  const readOriginal = /(?:读|查看|看看|找出|贴出).{0,64}原文/u.test(command) &&
    !/(?:生成|创建|制作|整理|拆解|写入|编写|放到|分场|改写)/u.test(command)
  if (noWrite.test(command) || customTarget.test(command) || episodeTarget.test(command) || readOriginal) return
  if (/举例|假设|示例|如果|能否|是什么意思|[?？]$|(?:吗|么|如何|怎么做)[。!！]*$|(?:安装|导入|添加|更新).{0,10}skill|(?:翻译|校对|润色|改写|修改|修订|对比|比较|检查|格式转换)/iu.test(command)) return
  if (/拆(?:解)?.{0,12}资产|提取.{0,12}资产|资产清单/iu.test(command)
    && !/视频(?:提示词|节点)|video prompt/iu.test(command)) return 'boards'
  // Reading a document never authorizes adding a scene. Keep the explicit
  // production shortcuts and episode-specific script workflow.
  if (/分场|按场|(?:新?建|创建|放到|导入|铺到).{0,8}(?:节点|画布|子项目)|整理场次|拆场|建场|(?:写|制作|生成|补齐|拆).{0,10}(?:视频提示词|视频节点|分镜表)|video prompts?|storyboard|^(?:请)?(?:只)?(?:处理|做)第.{1,15}集$/iu.test(command)) {
    return /(?:只|仅)(?:要|需要|想)?(?:分场|建|创建|整理|划分)|(?:不要|不用|无需|不建|不写).{0,5}(?:视频节点|提示词)/u.test(command) ? 'boards' : 'video'
  }
}

/** Don't interpret actors' lines as feedback about a selected image, or as
 * instructions to edit the last task. The full script still goes to the writer. */
export function isScriptSubmission(text: string, hasDocument: boolean) {
  if (!hasDocument && !text.includes('\n')) return false
  const command = scriptCommand(text)
  if (hasDocument) return command === '请查看这些附件。' ||
    !!scriptWork(command) && (scriptTerms.test(command) || writing.test(command) || !!episodes(command).length)
  if (command && !scriptWork(command)) return false
  return text.split(/\r?\n/u, 24).some(line => {
    const header = screenplayHeading(line)
    return header && (header.episode || !header.scene?.code.includes('.'))
  })
}

function shortLine(line: string) {
  const plain = line.replace(/^[\s#*△▲▶●•\-–—]+/u, '').replace(/^(?:动作|画面|旁白|镜头)\s*[:：]\s*/u, '')
    .split(/[。！？!?；;\n]/u, 1)[0].replace(/\s+/gu, ' ').trim()
  const chars = Array.from(plain)
  return chars.length <= 24 ? plain : chars.slice(0, 23).join('') + '…'
}

function sceneSummary(lines: string[], scene: ScriptScene) {
  const body = lines.slice(scene.startLine + (scene.inferred ? 0 : 1), scene.endLine + 1)
  const action = body.find(line => /^\s*[△▲]/u.test(line)) ?? body.find(line => {
    const value = line.trim()
    return value && !/^(?:出场|人物|角色|时间|地点|道具|服装|[【[{#]|@|[-*]{3}|.{1,14}[:：])/u.test(value)
  })
  const heading = scene.heading.normalize('NFKC').replace(/^(?:[#*【[\s]*)(?:第\s*[\d一二两三四五六七八九十百千]+\s*集\s*)?(?:(?:SC(?:ENE)?|场次|场景)\s*[#:]?\s*)?(?:第\s*)?(?:\d+[.-])?[\d一二两三四五六七八九十百千]+[A-Z]?\s*场?[\s.、:·|\]】*-]*/iu, '')
  return shortLine(action || heading || body.find(s => s.trim()) || '')
}

function sceneSelection(text: string) {
  const scenes = new Set(Array.from(text.matchAll(/(?<![a-z\d.-])\d+-\d+(?!\s*(?:秒|分钟|帧|集|s\b))[a-z]?(?![a-z\d.-])/giu), m => normalizeSceneCode(m[0])))
  const ordinals = new Set(Array.from(text.matchAll(ordinalScene), m => normalizeSceneCode(m[1])))
  const requested = episodes(text)
  const range = episodeRange.exec(text)
  const bounds = range && [+normalizeSceneCode(range[1]), +normalizeSceneCode(range[2])]
  function matches(code: string) {
    const [ep, local] = code.split('-')
    if ((scenes.size || ordinals.size) && !scenes.has(code) && !ordinals.has(local)) return false
    return bounds ? +ep >= bounds[0] && +ep <= bounds[1] : !requested.length || requested.includes(ep)
  }
  return {
    matches,
    named: !!(scenes.size || ordinals.size || requested.length || bounds),
    episode: requested.length === 1 && !bounds ? requested[0] : undefined,
    unqualified: !requested.length && !bounds && ordinals.size > 0,
  }
}

// Only an explicit whole-script request lets a direction about tone or a
// worked example remain a writing note instead of a destination filter.
function scriptScope(command: string) {
  command = turnPurpose(command).followupCommand ?? command
  const whole = wholeScript.test(command)
  const focus = /重点|特别|尤其|着重|比如|例如|举例|示例|参考|加强|优化|[集场\d]\s*(?:需要|要|可以|再)?更|节奏|氛围|气氛/u
  const limit = /只(?:给|做|写|处理|要|用|有|限)|仅|限于|先(?:做|写|处理)|其余|其他场/u
  const skip = /跳过|排除|除外|除.+[之以]?外|不包括|(?:先不|暂不|不要|不必|不用|不)(?:处理|做|写|建场)/u
  const included: string[] = []
  const excluded: ReturnType<typeof sceneSelection>[] = []
  // Keep comma-separated lists of slates in one clause.
  const clauses = command.replace(/(\d[A-Za-z]?)\s*[,，]\s*(?=\d+-\d+)/gu, '$1、').split(/[,，;；。!\n]/u)
  for (const clause of clauses) {
    if (skip.test(clause)) {
      const omission = sceneSelection(clause)
      if (omission.named) {
        excluded.push(omission)
        continue
      }
    }
    if (focus.test(clause) && !limit.test(clause)) {
      if (whole && !wholeScript.test(clause)) continue
      // Without a whole-script request, preserve exact slate and episode
      // references. A note about the opening scenes is not a new destination.
      if (/第.{1,5}场/u.test(clause) && !/写|建|处理|导入|制作|生成/u.test(clause)) {
        included.push(clause.replace(ordinalScene, ''))
        continue
      }
    }
    included.push(clause)
  }
  const selection = sceneSelection(included.join('，'))
  const hasScope = whole || selection.named || !excluded.length
  return {
    episode: selection.episode,
    unqualified: selection.unqualified,
    matches: (code: string) => hasScope && selection.matches(code) && !excluded.some(omit => omit.matches(code)),
  }
}

export function scriptBoards(sources: ScriptSource[], command: string, work: ScriptWork, explicit = false) {
  const boards = new Map<string, ScriptBoard>()
  const scope = scriptScope(command)
  let recognized = false
  for (const source of sources) {
    let text = source.text.replace(/\r\n?/gu, '\n')
    const fromFile = episodes(source.fileName ?? '')
    const defaultEpisode = fromFile.length === 1 ? fromFile[0] : undefined
    let scenes = parseScriptScenes(text)
    if (!scenes.length && defaultEpisode && text.trim() && (explicit || scriptTerms.test(source.fileName ?? '') || /^\s*[△▲]/mu.test(text))) {
      // A one-scene episode can carry its only slate in the filename.
      text = '第' + defaultEpisode + '集\n' + text
      scenes = parseScriptScenes(text)
    }
    if (!scenes.length) continue
    const lines = text.split('\n')
    const marked = scenes.some(s => s.episode || /[△▲]|(?:内|外)景|日\s*[内外]|夜\s*[内外]|^(?:第.{1,6}场|SCENE\s|(?:INT|EXT)\.)/iu.test(s.heading)) ||
      /^\s*[△▲]/mu.test(text) || scenes.filter(s => /^\d+[-–—]\d+[A-Z]?(?:\s|$)/iu.test(s.heading) && s.endLine > s.startLine).length >= 2
    const script = explicit || scriptTerms.test(command) || scriptTerms.test(source.fileName ?? '') || marked
    if (!script && !(writing.test(command) || work === 'import' || work === 'storyboard' || defaultEpisode) ||
      !script && scenes.every(s => s.inferred)) continue
    for (const scene of scenes) {
      let code = normalizeSceneCode(scene.code)
      if (!scene.episode && defaultEpisode && scene.virtual && !screenplayHeading(scene.heading)?.scene?.code)
        code = code.replace(/^\d+-/u, defaultEpisode + '-')
      if (shortCode.test(code)) code = (defaultEpisode ?? scope.episode ?? '1') + '-' + code
      if (!explicitCode.test(code)) continue
      recognized = true
      if (!scope.matches(code)) continue
      const summary = sceneSummary(lines, scene)
      const previous = boards.get(code)
      if (previous && previous.summary !== summary) throw new Error('剧本里有两段不同的「' + code + '」，请核对集号和场号。')
      boards.set(code, { code, summary })
    }
  }
  if (scope.unqualified && new Set([...boards.keys()].map(code => code.split('-')[0])).size > 1)
    throw new Error('多集里有相同的场号，请指定集号和场号，未改动画布。')
  if (recognized && !boards.size) throw new Error('剧本里没有找到指定的集数或场次，未改动画布。')
  return [...boards.values()].sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }))
}
