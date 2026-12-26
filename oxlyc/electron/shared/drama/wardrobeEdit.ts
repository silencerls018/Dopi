import type { DramaAsset } from './model'
import { builtinPortraitText } from './promptLanguage'
import { isUserPromptTemplate } from './importedPromptProfile'
import { isVisualWriter } from './visualProfile'

// Explicit edit_kind is the source of truth on new master tables. For old tables only
// infer a wardrobe edit from the actual change instructions, never from the character's name.
const garment = /衣|衫|衬|袖|领口|肩线|背心|外套|夹克|马甲|卫衣|西装|套装|便装|制服|球服|运动服|家居服|礼服|裤|裙|球袜|袜|鞋|靴|赤足|光脚|赤脚|拖鞋|头盔|帽|护具|手套|围巾|腰带|配饰|首饰|球衣号码|T恤/i
const change = /换(?:上|成|为|穿|装|衣)|改穿|改成|改为|穿上|脱下|脱掉|戴上|摘下/
const sheet = /主体三视图|三视图从左到右|【左侧】|白圆挡住|全身[：:][\s\S]*?(?:脸部|面部|五官)[：:]/
const nonWardrobe = /额发|发丝|发色|发型|头发|短发|长发|发髻|马尾|胡须|胡茬|五官|眼睛|眼眶|眼妆|唇色|面部|脸部|脸颊|肤色|伤口|伤痕|疤痕|淤青|血迹|妆容|身材|体型|年龄/
const unchanged = /^(?:(?:其[他余]|其它).*(?:不变|照旧)|保持|保留|沿用|维持)|(?:不变|照旧)$/
const generic = /^(?:请)?(?:把|为|给)?(?:图\s*1(?:中|的)?(?:的)?|当前|参考图(?:中|的)?)?(?:这个)?人物(?:换上|换成|换穿)(?:这套|该套|目标)(?:衣服|服装|造型)[：:]?$/

function clauses(text: string) {
  return text.trim().replace(/[：:]\s*(?=主体三视图)/g, '；').split(/[，,。；;\n]+/u).map(part => part.trim()).filter(Boolean)
}

function omitClause(part: string) {
  return generic.test(part) || unchanged.test(part) && !garment.test(part)
}

function wardrobeOnlyInstruction(text: string) {
  const template = sheet.exec(text)
  if (template) {
    // Old writers appended a portrait sheet to the real change request. The
    // actor description in the sheet is not evidence about what was requested.
    return wardrobeOnlyInstruction(text.slice(0, template.index))
  }
  const parts = clauses(text).filter(part => !omitClause(part))
  if (!change.test(text) || !garment.test(text)) return false
  if (!parts.length) return clauses(text).some(part => generic.test(part))
  return parts.every(part => !nonWardrobe.test(part.replace(/(?:衣|袖|领口|衣襟|裤腿)(?:上|处)?的?血迹/g, '污渍')) &&
    (garment.test(part) || /版型|布料|面料|纹理|号码|编号|队徽|胸前|前胸|纽扣|褶皱/.test(part)))
}

export function isWardrobeEdit(asset: DramaAsset): boolean {
  if (asset.category !== 'character' || asset.dependencies.length !== 1) return false
  const dep = asset.dependencies[0]
  return dep.editKind === 'wardrobe' || wardrobeOnlyInstruction(dep.editPrompt)
}

export const wardrobePrefix = '保留图1人物的长相、发型、体型和构图，仅调整衣装。'

/** Add the reference constraint to a generated instruction, never to a user's authored body. */
export function withWardrobeIdentity(text: string) {
  if (!text.trim() || /(?:沿用|保持|保留|维持).{0,10}图\s*1.{0,15}(?:角色|人物|长相|身份|五官)|(?:keep|preserve).{0,64}image\s*1/iu.test(text)) return text
  const prefix = /\p{Script=Han}/u.test(text) ? wardrobePrefix
    : 'Keep the face, hairstyle, build and composition from image 1. Change only the clothing. '
  return prefix + text
}

function clothingFromSheet(text: string): string {
  // In the original three-view template, clothing lives in the full-body block;
  // semicolons separate attributes and commas often continue descriptions of the fabric.
  const body = /全身[：:]\s*([\s\S]*?)(?=(?:脸部|面部|五官)[：:]|$)/u.exec(text)?.[1]
  if (!body) return ''
  return body.split(/[。；;\n]+|[，,]\s*(?=上身|下身|身材|体型|头发|脸部|面部)/u)
    .map(part => part.trim()).filter(part => garment.test(part) && !omitClause(part)).join('；')
}

function compactInstruction(edit: string): string {
  if (edit.startsWith(wardrobePrefix)) edit = edit.slice(wardrobePrefix.length)
  const template = sheet.exec(edit)
  if (template) {
    const prefix = compactInstruction(edit.slice(0, template.index).replace(/[：:；;\s]+$/, ''))
    if (prefix && garment.test(prefix)) return prefix
    return clothingFromSheet(edit)
  }
  // Preserve the wording and punctuation of a newly authored, already concise edit.
  const parts = clauses(edit)
  const useful = parts.filter(p => !omitClause(p))
  return useful.length === parts.length ? edit.trim() : useful.join('，')
}

/** Read the reference-image instruction without changing the user's existing project or hand-edited card. */
export function wardrobeEditPrompt(asset: DramaAsset): string | undefined {
  if (!isWardrobeEdit(asset)) return
  if (isUserPromptTemplate(asset.writingProfile ?? asset.importedWritingProfile) && asset.dependencies[0].editPrompt.trim())
    return asset.dependencies[0].editPrompt
  if (asset.prompt !== asset.sourcePrompt && asset.prompt.trim()) return asset.prompt.trim()
  if (asset.writingProfile?.mode === 'external' && asset.prompt && asset.prompt === asset.dependencies[0].editPrompt) return asset.prompt
  const edit = compactInstruction(asset.dependencies[0].editPrompt)
  if (edit) return referenceChange(edit)
  const fromCard = compactInstruction(asset.sourcePrompt)
  return asset.dependencies[0].editKind === 'wardrobe' || garment.test(fromCard) ? fromCard : ''
}

/** A user template can keep a full card description alongside a terse wardrobe instruction. */
export function wardrobeCardInstruction(asset: DramaAsset): string | undefined {
  if (isUserPromptTemplate(asset.writingProfile ?? asset.importedWritingProfile) && asset.prompt.trim()) return undefined
  return wardrobeEditPrompt(asset)
}

export function assetCardPrompt(asset: DramaAsset): string {
  return wardrobeCardInstruction(asset) ?? asset.prompt
}

/** Remove an old turnaround template appended after a real edit while retaining changed hair, age or makeup. */
export function referenceChange(text: string) {
  const template = sheet.exec(text)
  const edit = template ? text.slice(0, template.index) : text
  const content = edit.replace(/[，,；;。]?\s*(?:其他|其余|其它)(?:都)?不变[：:；;\s]*$/u, '').replace(/[：:；;，,\s]+$/u, '').trim()
  const staticIdentity = /^(?:(?:人物|角色|他|她)(?:的|有着|有)?\s*)?(?:五官|面容|脸型|鼻梁|下颌线|眼型|眉形|瞳色|肤色|体型|身材|方下颌|鹅蛋脸|(?:深|浅)?(?:蓝|绿|棕|褐|黑)色?(?:的)?(?:眼睛|瞳孔))|^(?:an? |with |has )?(?:angular jaw|oval face|(?:brown|blue|green|hazel) eyes)\b/iu
  const changesFeature = /换|改|变|增|减|染|伤|肿|淤|瘀|血|湿|泪|妆|苍白|疲惫|消瘦|衰老|褪色|turns?|chang|bruis|swell|blood|tear|makeup/iu
  const parts = content.split(/(?<=[。；;，,.\n])\s*/u)
  const kept = parts.filter(part => !staticIdentity.test(part.trim()) || changesFeature.test(part) || garment.test(part))
  return kept.length === parts.length ? content : kept.join('').replace(/[，,；;]\s*$/u, '。').trim()
}

/** Exact positive text used when a generation runs directly from the saved asset. */
export function dramaAssetImagePrompt(asset: DramaAsset): string {
  if (asset.category === 'character' && asset.dependencies.length === 1) {
    if (!isVisualWriter(asset.writingProfile) && asset.prompt && asset.prompt === asset.dependencies[0].editPrompt) return asset.prompt
    const wardrobe = wardrobeEditPrompt(asset)
    if (wardrobe !== undefined) {
      const authored = !isVisualWriter(asset.writingProfile ?? asset.importedWritingProfile) || asset.prompt !== asset.sourcePrompt
      return authored ? wardrobe : withWardrobeIdentity(wardrobe)
    }
    if (!asset.dependencies[0].editPrompt.trim()) return asset.prompt.trim()
    return asset.prompt !== asset.sourcePrompt && asset.prompt.trim() && asset.sourcePrompt
      ? asset.prompt.trim() : referenceChange(asset.dependencies[0].editPrompt)
  }
  const edits = asset.dependencies.map(link => link.editPrompt?.trim()).filter(Boolean)
  const prompt = asset.prompt === asset.sourcePrompt ? builtinPortraitText(asset, asset.prompt) : asset.prompt
  return [...new Set([prompt.trim(), ...edits])].filter(Boolean).join('\n\n')
}
