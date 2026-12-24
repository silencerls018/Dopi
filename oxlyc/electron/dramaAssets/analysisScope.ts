import { resolveManualScene } from '../shared/drama/manualSceneInput'
import { isScriptHeading, type BreakdownUnit } from '../shared/drama/originalBreakdownUnits'
import { normalizeSceneCode, screenplayHeading } from '../shared/drama/screenplayScenes'

/** Only author-supplied numbers are valid for production tasks. Never use a virtual outline index. */
function explicitSlate(label: string) {
  const code = screenplayHeading(label)?.scene?.code
  if (!code) return
  const key = normalizeSceneCode(code)
  if (/^(?:\d+-)?\d+[A-Z]?$/u.test(key)) return key
}

function sceneNumber(label: string) {
  const match = /^(?:(?:SC(?:ENE)?\.?\s*[-#]?\s*)|第\s*|场(?:次|景)\s*[：:]?\s*)?(\d+(?:[-－]\d+)?[a-z]?)(?:场|\b|(?=[\s：:·.、—–-]))/iu.exec(label)
  return match?.[1].toLowerCase().replace(/－/gu, '-').replace(/(^|-)0+(?=\d)/gu, '$1')
}

// Keep the original lookup order for existing tools, including partial titles and saved unit IDs.
function selectUnits(all: BreakdownUnit[], args: Record<string, unknown>) {
  const episode = typeof args.episode === 'string' ? args.episode.trim() : ''
  const episodes = [...new Set(all.map(u => u.episode).filter(Boolean))]
  const exact = episodes.find(e => e === episode)
  const matches = exact ? [exact] : episodes.filter(e => e.includes(episode))
  if (episode && matches.length !== 1) throw new Error('集名不明确，请选择：' + episodes.join('、'))
  const inEpisode = episode ? all.filter(u => u.episode === matches[0]) : all
  if (args.scenes === undefined) return inEpisode
  if (!Array.isArray(args.scenes) || !args.scenes.length) throw new Error('scenes 需要一个或多个场次名称')
  const ids = new Set<string>()
  for (const name of args.scenes) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('场名不能为空')
    const s = name.trim()
    const num = explicitSlate(s) ?? sceneNumber(s)?.toUpperCase()
    let found = inEpisode.filter(u => u.label === s || u.id === s)
    if (!found.length && num) found = inEpisode.filter(u => (explicitSlate(u.label) ?? sceneNumber(u.label)?.toUpperCase()) === num)
    if (!found.length && !num) found = inEpisode.filter(u => u.label.includes(s))
    if (found.length !== 1)
      throw new Error('无法唯一确定场次「' + s + '」，可用场次：' + inEpisode.map(u => u.label).join('、'))
    ids.add(found[0].id)
  }
  return inEpisode.filter(u => ids.has(u.id))
}

const normalize = (s: string) => s.normalize('NFKC').replace(/[–—]/gu, '-').toUpperCase()
const episodePattern = /第\s*(\d+|[零〇一二两三四五六七八九十百千]+)\s*[集话]|(?<![A-Z])EP(?:ISODE)?\.?\s*#?\s*(\d+[A-Z]?)(?=SC|[^A-Z\d]|$)/gu
const scenePattern = /(?:第|(?<=[集话]))\s*(\d+[A-Z]?|[零〇一二两三四五六七八九十百千]+)\s*场|(?:(?<![A-Z])SC(?:ENE)?\.?\s*[-#]?|场(?:次|景)\s*:?)\s*(\d+(?:\s*-\s*\d+)?[A-Z]?)|(?<![A-Z\d])(\d+\s*-\s*\d+[A-Z]?)/gu

// Share Chinese ordinals and zero-padding rules with manual scene entry.
function numbers(text: string, pattern: RegExp, heading = false) {
  const ids = new Set<string>()
  for (const match of normalize(text).matchAll(pattern)) {
    if (heading && match.index !== 0) break
    const number = match[1] || match[2] || match[3]
    ids.add(resolveManualScene(number.includes('-') ? number : '第' + number + '场', []).scene.id)
    if (heading) break
  }
  return [...ids]
}

function identify(unit: BreakdownUnit) {
  const label = unit.label.replace(/^#{1,6}\s*|\*{2}|__/gu, '').trim()
  const number = label === unit.episode ? undefined
    : explicitSlate(label) ?? numbers(label, scenePattern, true)[0] ?? sceneNumber(normalize(label))?.toUpperCase()
  const [first, second] = number?.split('-') ?? []
  const episode = unit.episode ? numbers(unit.episode, episodePattern, true)[0] : second && first
  return { unit, episode, scene: second && first !== episode ? undefined : second ?? first }
}

/** The trusted command is separate from both model arguments and the script body. */
export function selectBreakdownScope(all: BreakdownUnit[], args: Record<string, unknown>, command?: string):
  { units: BreakdownUnit[]; isWhole: boolean } {
  const text = normalize(command ?? '')
  const episodes = numbers(text, episodePattern)
  const scenes = numbers(text, scenePattern)
  const thisScene = /(?:这|本|当前)(?:一|个)?场(?!景)/u.test(text)
  const thisEpisode = /(?:这|本|当前)(?:一|个)?集/u.test(text)
  if (/第\s*[\d零〇一二两三四五六七八九十百千]+\s*[、,和至到~]\s*第?[\d零〇一二两三四五六七八九十百千]|[集场话]\s*[至到~-]\s*第?[\d零〇一二两三四五六七八九十百千]/u.test(text)
      || (episodes.length > 1 && scenes.length)) throw new Error('请明确要拆解的集号和场号。')
  if (!episodes.length && !scenes.length && !thisScene && !thisEpisode) {
    if (/全剧(?!资产库)|整部剧|所有场次/u.test(text)) return { units: all, isWhole: true }
    return { units: selectUnits(all, args), isWhole: args.scenes === undefined && !args.episode }
  }

  let rows = all.map(identify)
  // Only deictic references need model-supplied context. A numeric lookup must never
  // fall through to a partial title (e.g. SC2 matching SC20).
  const current = thisScene && !scenes.length && args.scenes !== undefined
  if (current) {
    if (!Array.isArray(args.scenes) || args.scenes.length !== 1 || typeof args.scenes[0] !== 'string')
      throw new Error('无法确定当前场次，请指定场号。')
    const name = normalize(args.scenes[0].trim())
    const number = numbers(name, scenePattern, true)[0] ?? sceneNumber(name)?.toUpperCase()
    if (number) scenes.push(number)
  }
  if ((thisEpisode || current) && !episodes.length && typeof args.episode === 'string')
    episodes.push(...numbers(args.episode.trim(), episodePattern, true))
  if (thisEpisode && !episodes.length && (!rows[0]?.episode || new Set(rows.map(row => row.episode)).size !== 1))
    throw new Error('无法确定当前集，请指定集号。')
  if (episodes.length) {
    for (const episode of episodes) {
      const found = rows.filter(row => row.episode === episode)
      if (!found.length || new Set(found.map(row => row.unit.episode)).size !== 1)
        throw new Error('无法唯一确定第' + episode + '集，请核对剧本集号。')
    }
    rows = rows.filter(row => episodes.includes(row.episode))
  }
  if (scenes.length) {
    const ids = new Set<string>()
    for (const number of scenes) {
      const [first, second] = number.split('-')
      const found = rows.filter(row => row.scene === (second ?? first) && (!second || row.episode === first))
      if (found.length !== 1) throw new Error('无法唯一确定场次「' + number + '」，请核对集号和场号。')
      ids.add(found[0].unit.id)
    }
    rows = rows.filter(row => ids.has(row.unit.id))
  } else if (thisScene) {
    const available = rows.map(row => row.unit)
    const selected = args.scenes === undefined ? available
      : selectUnits(available, { scenes: args.scenes, episode: episodes.length ? undefined : args.episode })
    if (selected.length !== 1 || selected[0].label === selected[0].episode || !isScriptHeading(selected[0].label))
      throw new Error('无法确定当前场次，请指定场号。')
    return { units: selected, isWhole: false }
  }
  return { units: rows.map(row => row.unit), isWhole: false }
}
