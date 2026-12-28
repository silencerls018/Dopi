import type { DramaAsset } from './model'
import type { DramaVisualProfile, VisualKey } from './visualProfile'
import { inspectDramaPromptText, portraitSubject, type DramaPromptLanguage } from './promptLanguage'
import { defaultAssetAspect } from './assetFraming'
import { filmColorText, plainHex, splitFilmPalette } from './filmPalette'

export const filmWritingRule = [
  '内置结构化写词按项目实际题材创作连续的成品段落。默认英文，用户指定语言时沿用用户语言。不要照搬示例中的世界观、族群、器材或配色。',
  '顺序为影像形式（film still. 或 Cinematic stop-motion movie still. 等）→一句题材风格→英文直双引号内仅放可见主体→引号外写构图、美术设计和材质→Color palette: 色号与英文色名、Color grading: 色彩作用→光源、反差、介质、镜头、颗粒、景深与最终质感→--ar 宽:高 --v 9。禁止占位符、链接、章节说明或重复描述。',
  '按 visualDesign 的已确认设定统一时代、材质和摄影语言，英文稿将中文设定转述为英文。定格动画保留手工木偶、微缩布景与材质特征，勿套真人皮肤与实拍要求。按项目色板写 #RRGGBB (English Name)，无色板时据题材选协调的五色并明确阴影、中间调、过渡、点缀、高光。保留主体固有色。',
  '场景默认相机向下俯拍40°、无人、21:9。人物默认单人纯灰背景定妆照9:16，群像按实际人数。实物道具默认纯灰空间16:9，旁置右手臂或人体模型作尺寸参照，勿遮挡道具。平面图稿正视满幅。尊重用户指定的背景、画幅和构图。',
  '同一资产跨时期沿用原有身份与版本。基于图1的换装、场景时段变化、道具新旧破损等只交代相对底图的改动和应保留的特征，不另写基础文生图模板。独立的各状态分别成稿。',
].join('\n')

const heading = /^(film still|(?:cinematic )?(?:stop[- ]motion |animated |live[- ]action |hand[- ]drawn |cinematic )?(?:film|movie) still|(?:定格动画|动画|真人)?电影剧照)[.。]\s*([^"\n“[]+?)[.。]\s*(?:"([^"]+)"|“([^”]+)”|\[([^\]]+)\])/iu
const suffix = /(?:^|\s)--[a-z][a-z-]*\b|\n[ \t]*(?:negative prompt|负向提示词|反向提示词)\s*[:：]/iu
const ratioFlag = /(?:^|\s)--(?:ar|aspect)\s+\d+(?:\.\d+)?\s*:\s*\d+(?:\.\d+)?\b/iu
const version = /(?:^|\s)--(?:v|version|niji)\s+[\d.]+/iu

export function filmParts(text: string) {
  const full = text.trim()
  const match = heading.exec(full)
  if (!match) return
  const remainder = full.slice(match[0].length)
  const at = remainder.search(suffix)
  return {
    medium: match[1], genre: match[2].trim(), subject: (match[3] || match[4] || match[5]).trim(),
    body: (at < 0 ? remainder : remainder.slice(0, at)).replace(/^[\s,，.。]+/u, '').trim(),
    flags: at < 0 ? '' : remainder.slice(at).trim(),
  }
}

/** Only callers that own the structured writer may update the generated aspect. */
export function withFilmAspect(text: string, ratio?: string) {
  if (!ratio || !/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/u.test(ratio)) return text
  const flags = filmParts(text)?.flags
  if (!flags || !ratioFlag.test(flags)) return text
  const index = text.lastIndexOf(flags)
  return text.slice(0, index) + flags.replace(ratioFlag, match => match.replace(/\d.*$/u, ratio)) + text.slice(index + flags.length)
}

function field(profile: DramaVisualProfile | undefined, key: VisualKey, zh: boolean) {
  const item = profile?.fields?.[key]
  const value = zh ? item?.value : item?.en || item?.value
  if (!value || !zh && /\p{Script=Han}/u.test(value)) return ''
  return value.replace(/[。.\s]+$/u, '')
}

function framing(asset: DramaAsset, prose: string, zh: boolean) {
  const extra: string[] = []
  const add = (en: string, cn: string) => extra.push(zh ? cn : en)
  if (asset.category === 'scene') {
    if (!/(?:\d+\s*(?:°|度|[- ]degrees?)|eye[- ]level|low[- ]angle|正视|仰拍|平视)/iu.test(prose))
      add('wide establishing view, camera angled 40° downward', '广角全景，机位向下俯拍40°')
    if (!/\b(?:unpopulated|empty of people|no (?:people|characters|figures)|without people)\b|无人|不出现人物/iu.test(prose))
      add('no people', '无人')
  } else if (asset.category === 'character') {
    const ensemble = /群像|群演|多人|人群|一群|集体|\b(?:group|crowd|ensemble)\b|\b(?:several|two|three|four|five|six|seven|eight|nine|ten|\d{1,2})\s+(?:[\w-]+\s+){0,3}(?:men|women|people|children|workers|soldiers|figures|characters|persons|[a-z]+(?:ers|ors|ists|ians))\b/iu
    if (!ensemble.test(asset.canonicalName + ' ' + prose) && !/single[- ](?:character|subject|figure|person|full-length|portrait)|one character|单人|仅一人/iu.test(prose))
      add('single-character studio portrait', '单人定妆照')
    if (!/(?:gr[ae]y|white|black) (?:studio )?(?:background|backdrop)|(?:纯|纯色)?[灰白黑]色?背景|[灰白黑]底/iu.test(prose))
      add('solid neutral gray background', '纯灰色背景')
  } else {
    if (/正视平面原稿|无透视变形|\b(?:flat artwork|full[- ]bleed|orthographic artwork)\b/iu.test(prose)) return ''
    if (!/gr[ae]y (?:studio )?(?:space|background|backdrop|environment)|纯灰|灰色空间/iu.test(prose))
      add('fully visible in a seamless solid gray space', '纯灰色空间，实物完整入镜')
    if (!/right (?:human )?(?:fore)?arm|(?:human|life)[- ](?:size[d]? |scale )?(?:figure|mannequin|model)|右(?:手|前)?臂|人体模型/iu.test(prose)) {
      const large = /车厢|列车|货车|机车|起重|巨型|飞机|大型|巨轮|电车|马车|\b(?:locomotive|tram|train|carriage|truck|aircraft|oversized|life-size|vehicle)\b/iu.test(asset.canonicalName + ' ' + prose)
      if (large) add('a life-size human mannequin beside it for scale, clear of its silhouette', '旁置等身人体模型作尺寸参照，不遮挡主体')
      else add('a human right forearm beside it for scale, without overlap', '旁置右手臂作尺寸参照，不遮挡主体')
    }
  }
  return extra.join(zh ? '，' : ', ')
}

function flagsFor(asset: DramaAsset, source: string) {
  const parts = source.split(/(?=(?:^|\n)[ \t]*(?:negative prompt|负向提示词|反向提示词)\s*[:：])/iu)
  const flags = parts[0]?.trim() ?? ''
  const ratio = ratioFlag.test(flags) ? '' : '--ar ' + defaultAssetAspect(asset.category)
  const model = version.test(flags) ? '' : '--v 9'
  return [[ratio, flags, model].filter(Boolean).join(' '), ...parts.slice(1)].join('\n')
}

function withoutOldPrefix(asset: DramaAsset, text: string) {
  if (asset.category === 'character' && !filmParts(text)) return portraitSubject(text)
  const name = asset.canonicalName + '。'
  if (!text.startsWith(name)) return text
  const prefix = '真人实拍质感，细节清晰不过度锐化,最佳质量，杰作，超精细细节，8K分辨率,真实电影质感,高视角俯视，广角镜头'
  const old = asset.category === 'scene' ? prefix + '，无人物。' : prefix + '。背景为纯白色。'
  return text.startsWith(name + old) ? text.slice(name.length + old.length).trim() : text
}

function sentence(text: string, zh: boolean) {
  return !text || /[。.!?！？]$/u.test(text) ? text : text + (zh ? '。' : '.')
}

/** A saved film prompt is already composed. Reading it must not reapply default
 * camera directions or change a hand-edited subject, suffix or historic receipt. */
export function renderFilmText(asset: DramaAsset, text: string, profile?: DramaVisualProfile) {
  const parts = filmParts(text)
  if (!parts) return
  const { before, after, palette } = splitFilmPalette(parts.body)
  const zh = parts.medium.includes('剧照')
  const extra = (['era', 'world', 'art', 'wardrobe', 'architecture', 'camera', 'avoid'] as const)
    .filter(key => (key !== 'wardrobe' || asset.category === 'character') && (key !== 'architecture' || asset.category === 'scene'))
    .map(key => {
      const value = field(profile, key, zh)
      if (!value || text.includes(value)) return ''
      return sentence(key === 'avoid' ? (zh ? '避免' : 'Avoid ') + value : value, zh)
    }).filter(Boolean)
  const normalized = plainHex(text)
  if (!profile?.palette && !profile?.noPalette && !extra.length) return normalized
  const color = profile?.noPalette ? '' : profile?.palette || palette ? filmColorText(parts.genre, profile?.palette || palette) : ''
  if (!extra.length && (color && normalized.includes(color) || !color && !palette)) return normalized
  const prefix = sentence(parts.medium, zh) + ' ' + sentence(parts.genre, zh)
  return [prefix, '"' + parts.subject + '"' + (before ? zh ? '，' : ',' : zh ? '。' : '.'),
    sentence(before, zh), ...extra, color, after, parts.flags].filter(Boolean).join(' ')
}

/** Newly written base assets only. Never run on history, edits, references or plain Skills. */
export function buildFilmPrompt(asset: DramaAsset, source: string, profile?: DramaVisualProfile, language?: DramaPromptLanguage): string {
  const text = withoutOldPrefix(asset, plainHex(source.trim()))
  if (!text || asset.dependencies.length) return source
  if (!language) {
    const parsed = inspectDramaPromptText(text)
    if (parsed.kind === 'pair') {
      return '中文：' + buildFilmPrompt(asset, parsed.zh, profile, 'zh') + '\nEnglish: ' + buildFilmPrompt(asset, parsed.en, profile, 'en')
    }
    if (parsed.kind === 'ambiguous' && !filmParts(text)) return source
  }
  if (/\byour subject here\b/iu.test(text)) throw new Error('写词结果仍有主体占位符，请重写当前资产。')
  const parts = filmParts(text)
  const at = text.search(suffix)
  const blocks = splitFilmPalette(parts?.body ?? (at < 0 ? text : text.slice(0, at)))
  const subject = parts?.subject ?? blocks.before.replace(/^["“]([\s\S]*)["”]$/u, '$1').trim()
    .replace(/"([^"]+)"/gu, '“$1”')
  if (!subject) throw new Error('写词结果缺少主体描述，请重写当前资产。')
  const zh = language === 'zh' || (!parts && /\p{Script=Han}/u.test(subject) && !/[a-z]{4,}/iu.test(subject)) ||
    !!parts?.medium.includes('剧照')
  const style = (key: VisualKey) => field(profile, key, zh)
  const genre = parts?.genre || style('genre') || style('art') || (zh ? '电影叙事' : 'Cinematic drama')
  const stopMotion = /stop[- ]motion|定格动画/iu.test([parts?.medium, genre, style('art')].join(' '))
  const medium = parts?.medium ?? (zh ? stopMotion ? '定格动画电影剧照' : '电影剧照' :
    stopMotion ? 'Cinematic stop-motion movie still' : 'film still')
  const format = framing(asset, text, zh)
  const styleKeys: VisualKey[] = ['era', 'world', 'art']
  if (asset.category === 'scene') styleKeys.push('architecture')
  if (asset.category === 'character') styleKeys.push('wardrobe')
  const details = styleKeys.map(style).filter(value => value && !text.includes(value) && value !== genre)
  const material = parts && blocks.before || (stopMotion
    ? zh ? '手工微缩布景与可见的材料纹理' : 'handcrafted miniature design and tactile surface textures'
    : zh ? '可信的尺度与细腻的材质纹理' : 'believable proportions, detailed material textures and deliberate composition')
  const light = blocks.after || (zh ? '柔和定向光，自然景深，细腻的胶片颗粒' :
    'Soft directional lighting, natural depth of field, delicate film grain and smooth highlight roll-off')
  const camera = style('camera')
  const avoid = style('avoid')
  const art = [format, ...new Set(details), material].filter(Boolean).join(zh ? '，' : ', ')
  const tail = [light, camera && !text.includes(camera) ? camera : '', avoid && !text.includes(avoid) ?
    (zh ? '避免' : 'Avoid ') + avoid : ''].filter(Boolean).map(s => sentence(s, zh))
  const colors = profile?.noPalette ? '' : filmColorText(genre, profile?.palette || blocks.palette)
  const flags = flagsFor(asset, parts?.flags ?? (at < 0 ? '' : text.slice(at)))
  return [sentence(medium, zh), sentence(genre, zh), '"' + subject + '"' + (zh ? '，' : ','),
    sentence(art, zh), colors, ...tail, flags].filter(Boolean).join(' ')
}
