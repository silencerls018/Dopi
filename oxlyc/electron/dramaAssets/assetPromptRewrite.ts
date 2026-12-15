import fs from 'node:fs'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { WRITING_SELECTION_PATH } from '../shared/assetPromptRewriteTool'
import { dramaPromptPreviewLink } from '../shared/dramaAnalysisTool'
import { bundledDramaSkillId, type DramaSkillSource, type WritingSkillResource } from '../shared/dramaSkill'
import { restorePromptReview, reviewedWritingProfile, type PromptReview, type WritingRules } from '../shared/drama/assetPromptReview'
import { assetReviewPrompt, assetWritingInput, prepareAssetPrompt } from '../shared/drama/assetWriting'
import { ensureCharacterBases } from '../shared/drama/characterBases'
import { assetNeedsWriting, readStatePrompts, type DramaAsset, type DramaLibrary } from '../shared/drama/model'
import { record } from '../shared/drama/originalBreakdownMerge'
import { basicPortraitRule, characterIdentityRule, includedProps } from '../shared/drama/productionRules'
import { wardrobeEditPrompt } from '../shared/drama/wardrobeEdit'
import { digest } from './analysisStore'
import { readSkillDraft, saveSkillDraft } from './draftStore'
import { readDramaDocument, writeDramaDocument } from './libraryStore'
import { cardPromptSpans, editCardPrompt, findPromptCards } from './cardPromptEdit'
import { readWritingSkillResource, resolveDramaSkill } from './skillBinding'
import { bindWritingSkillPackage } from './writingSkillBinding'
import { projectWritingOptions, resolveWritingId } from './writingSkillName'

type Args = Record<string, unknown>

async function writingRules(root: string, projectId: string, skillId: string, requested: unknown): Promise<WritingRules> {
  if (requested !== undefined && typeof requested !== 'string') throw new Error('promptSkill 需要写词 Skill 的名称或编号')
  const promptSkillId = resolveWritingId((requested ?? '').trim())
  if (promptSkillId) {
    const bound = bindWritingSkillPackage(promptSkillId)
    return { skillId, promptSkillId, bound, rules: '', profile: { mode: 'external', source: bound.name, fingerprint: bound.fingerprint, promptSkillId } }
  }
  const info = await resolveDramaSkill(skillId, true, { root, projectId })
  const rules = info.packagePrompt || info.references.find(ref => ref.path.endsWith('/03-prompt-rules.md'))?.text
  if (!rules?.trim()) throw new Error('项目写词规则为空，请选择写词 Skill')
  return { skillId, rules, attachments: info.promptAttachments, profile: { mode: info.packagePrompt ? 'external' : 'builtin',
    source: 'prompt-skill', fingerprint: info.packageFingerprint || '', ...(!info.packagePrompt && { promptSkillId: '' }) } }
}

function pageOffset(arg: unknown, length: number) {
  if (arg === undefined) return 0
  if (typeof arg !== 'number' || !Number.isSafeInteger(arg) || arg < 0 || arg > length) throw new Error('offset 超出范围')
  return arg
}

function textPage(path: string, text: string, start: unknown, pageSize = 16000) {
  const offset = pageOffset(start, text.length)
  let end = Math.min(text.length, offset + pageSize)
  if (end < text.length && /[\uD800-\uDBFF]/u.test(text[end - 1])) end--
  return { path, text: text.slice(offset, end), nextOffset: end, complete: end === text.length }
}

function material(root: string, projectId: string, writing: WritingRules, args: Args) {
  if (typeof args.path !== 'string') throw new Error('请提供写词资料的路径')
  let file: WritingSkillResource
  if (writing.bound) file = readWritingSkillResource(writing.bound.id, args.path, { root, projectId })
  else if (args.path === 'writing-rules') file = { path: args.path, text: writing.rules }
  else {
    const attachment = writing.attachments?.find(item => item.id === args.path)
    if (!attachment) throw new Error('写词资料不存在')
    file = { path: args.path, attachment }
  }
  if ('entries' in file) return file
  if ('attachment' in file) {
    const path = absolutePathFromLocalAssetUrl(file.attachment.url, projectId)
    if (!path) throw new Error('当前项目没有这张 Skill 参考图')
    return { mimeType: file.attachment.contentType, data: fs.readFileSync(path).toString('base64') }
  }
  return textPage(file.path, file.text, args.offset)
}

const cardResource = 'dopi://asset-writing/'
const cardPageChars = 6000
const compactIndex = (assets: DramaAsset[]) => assets.map(asset => ({
  id: asset.id, name: asset.name, category: asset.category, needsWriting: assetNeedsWriting(asset),
}))
const cardInput = (asset: DramaAsset, library: DramaLibrary) => assetWritingInput(asset, undefined, undefined, undefined, library.assets)

function selectAssets(active: DramaAsset[], ids: unknown) {
  if (ids === undefined) return active
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('assetIds 需要一个或多个现有资产 ID')
  const wanted = new Set(ids)
  const selected = active.filter(asset => wanted.has(asset.id))
  if (selected.length !== wanted.size) throw new Error('选中的资产已移除或不在当前库，请重新读取资产列表')
  return selected
}

function submittedChange(asset: DramaAsset, row: Args, writing: WritingRules) {
  const [main] = readStatePrompts([{ ...row, label: asset.name }], asset.name)
  const fields = ({ prompt, negativePrompt, editPrompt }: typeof main) => assetReviewPrompt(asset, { prompt, negativePrompt,
    editPrompt: asset.dependencies.length ? editPrompt : undefined })
  const change = fields(main)
  if (row.statePrompts !== undefined) {
    change.statePrompts = readStatePrompts(row.statePrompts, asset.name).map(state => {
      if (!asset.states.some(s => s.label === state.label)) throw new Error('资产未登记此状态：' + state.label)
      const { asset: _asset, ...prompt } = fields(state)
      return { label: state.label, ...prompt }
    })
  }
  return prepareAssetPrompt(change, writing.profile, !!asset.dependencies.length)
}

type CardEditContext = {
  revision: number
  document: Record<string, unknown> | null
  stored: DramaLibrary
  choiceRequired: ReturnType<typeof projectWritingOptions>['choiceRequired']
  resolveWriter: () => Promise<WritingRules>
}

async function singleCard(root: string, projectId: string, args: Args,
  { revision, document, stored, choiceRequired, resolveWriter }: CardEditContext): Promise<Args> {
  const updating = args.action === 'update_card'
  if (args.assetIds !== undefined || args.changes !== undefined || (updating && (args.assetName !== undefined || !args.assetId))) {
    throw new Error('单卡写入只接受 read_card 返回的 assetId、version 和 edits')
  }
  const matches = findPromptCards(stored.assets.filter(asset => !asset.archived), args.assetId, args.assetName)
  if (matches.length !== 1) return { status: 'asset_selection_required',
    choices: matches.map(({ id, name, category, variant, scope }) => ({ id, name, category, variant, scope })),
    guide: matches.length ? '找到多张资产卡，请用户确认后用选定的 assetId 重新 read_card。' : '没有找到这张在用资产卡，请核对名称。' }
  const asset = matches[0]
  const prompt = wardrobeEditPrompt(asset) ?? asset.prompt
  const editable = Object.fromEntries(Object.entries(cardPromptSpans(prompt)).map(([key, span]) => [key, span.text]))
  const scope = { assetId: asset.id, ...(args.promptSkill !== undefined && { promptSkill: args.promptSkill }) }
  const read = { action: 'read_card', ...scope }
  const promptSource = { kind: 'asset_card', label: '资产卡 · 编辑用词' } as const
  if (updating && choiceRequired) return choiceRequired
  let writing: WritingRules | undefined
  let writingError: string | undefined
  if (!choiceRequired) {
    try {
      writing = await resolveWriter()
    } catch (error) {
      // Reading saved text is independent of whether the original writer is still installed.
      if (updating) throw error
      writingError = error instanceof Error ? error.message : '写词规则暂时不可用'
    }
  }
  // Other cards and image progress may change between chat turns. The save still compares the
  // whole document revision immediately before writing the new prompt onto its latest snapshot.
  const version = digest(['card-prompt-v1', projectId, asset, stored.title, document?.skillSource, document?.importedScript,
    writing?.skillId, writing?.profile, writing?.rules, writing?.attachments])
  const conflict = { status: 'version_conflict', read, assetId: asset.id,
    guide: '本次未写入。请按 read 的范围重新读取当前原词和 version，依据新原词修订后用同一 assetId 和写词规则提交。' }
  if (readDramaDocument(root, projectId, { readOnly: true }).revision !== revision) return conflict
  if (!updating) {
    const content = { prompt, editable }
    const serialized = JSON.stringify(content)
    if (args.offset && args.version !== version) return conflict
    return { status: 'card_ready', assetId: asset.id, name: asset.name, category: asset.category, scope, promptSource,
      version, ...(writing && { writingProfile: writing.profile, materialPaths: [writing.bound ? 'SKILL.md' : 'writing-rules'] }),
      ...(choiceRequired && { writingChoice: choiceRequired }), ...(writingError && { writingError }),
      ...(serialized.length <= cardPageChars ? content : { contentPage: textPage('card-prompt.json', serialized, args.offset, cardPageChars) }),
      guide: '只在聊天交付时回复正文。用户要求保存到此卡时，保留 scope 和 version，update_card 的 edits 只填 editable 中需要修改的语言。长卡按 contentPage.nextOffset 用同一 assetId 和 version 读完。' }
  }
  if (args.version !== version) return conflict
  const updated = editCardPrompt(prompt, args.edits)
  if (updated !== prompt) {
    const replacement = { ...asset, prompt: updated }
    if (asset.category === 'character' && asset.dependencies.length === 1)
      replacement.dependencies = asset.dependencies.map(dep => ({ ...dep, editPrompt: updated }))
    const saved = writeDramaDocument(root, projectId, revision, { ...document, library: {
      ...stored, assets: stored.assets.map(card => card.id === asset.id ? replacement : card) } })
    if (!saved.ok) return conflict
  }
  return { status: 'card_updated', assetId: asset.id, name: asset.name, changed: updated !== prompt, promptSource,
    languages: Object.keys(args.edits as object), guide: updated !== prompt ? '已保存到资产详情的「编辑用词」，生成时选择「资产卡提示词」可用此版。' : '卡上的对应提示词已与提交内容一致。' }
}

export async function runAssetPromptRewrite(root: string, projectId: string, args: Args): Promise<Args> {
  if (typeof args.action !== 'string' || !['read', 'material', 'submit', 'read_card', 'update_card'].includes(args.action)) throw new Error('请选择有效的资产写词操作')
  if (args.action === 'material' && args.path === WRITING_SELECTION_PATH) {
    if (args.promptSkill !== undefined) throw new Error('查询当前写词设置时请省略 promptSkill')
    const { preferred, choices, hasWritingSelection } = projectWritingOptions(root, projectId)
    const ruleSource = hasWritingSelection ? '项目写词设置' : '默认写词规则'
    if (!preferred) return { ruleSource, name: '原先选择的写词 Skill 已不可用', choices }
    return { ruleSource, name: preferred.id ? preferred.name : '随全场次总表的写词规则', description: preferred.description, promptSkillId: preferred.id, choices }
  }
  const { revision, document } = readDramaDocument(root, projectId, { readOnly: true })
  const stored = document?.library as DramaLibrary | undefined
  if (!stored?.assets?.length) throw new Error('项目资产库尚无已有资产可改写')
  const setting = args.promptSkill === undefined ? projectWritingOptions(root, projectId) : undefined
  const source = document?.skillSource as DramaSkillSource | undefined
  const resolveWriter = () => writingRules(root, projectId, source?.skillId || bundledDramaSkillId, setting ? setting.preferred?.id : args.promptSkill)
  if (args.action === 'read_card' || args.action === 'update_card')
    return singleCard(root, projectId, args, { revision, document, stored, choiceRequired: setting?.choiceRequired, resolveWriter })
  const library = ensureCharacterBases(stored)
  const active = library.assets.filter(asset => !asset.archived)
  const basePath = cardResource + revision + '/'
  const indexPath = basePath + 'index.json'
  const cardPath = (id: string) => basePath + 'card/' + encodeURIComponent(id) + '.json'
  if (setting?.choiceRequired) return setting.choiceRequired
  if (args.action === 'material' && typeof args.path === 'string' && args.path.startsWith(cardResource)) {
    if (args.path === indexPath) return textPage(indexPath, JSON.stringify(compactIndex(active)), args.offset, cardPageChars)
    const asset = active.find(asset => cardPath(asset.id) === args.path)
    if (!asset) throw new Error('资产卡资料已变化或不存在，请重新 read 取得当前路径')
    return textPage(args.path, JSON.stringify(cardInput(asset, library)), args.offset, cardPageChars)
  }
  const writing = await resolveWriter()
  if (args.action === 'material') return material(root, projectId, writing, args)
  const selected = selectAssets(active, args.assetIds)
  const ids = selected.map(asset => asset.id)
  const scope = { ...(args.assetIds !== undefined && { assetIds: ids }), ...(args.promptSkill !== undefined && { promptSkill: args.promptSkill }) }
  const versionAt = (previewRevision: number) => digest([projectId, revision, previewRevision, writing.skillId, writing.profile, ids])
  const previous = readSkillDraft(root, projectId, 'library')
  const basis = digest([library.title, source?.script || document?.importedScript || ''])
  const selection = writing.promptSkillId || ''
  const initial: PromptReview = { basis, category: 'all', scene: '', selection, wanted: [], accepted: [], changed: [] }
  const { review, outdated } = restorePromptReview(previous.value, initial, library)
  const compatible = !review.changed.length || digest(reviewedWritingProfile(review.writing) ?? null) === digest(writing.profile)
  const ready = new Set(review.changed.map(change => change.asset.id))
  const version = versionAt(previous.revision)
  if (args.action === 'read') {
    const offset = pageOffset(args.offset, selected.length)
    const page = selected.slice(offset, offset + 5)
    const available = compactIndex(active)
    const indexCharacters = JSON.stringify(available).length
    const inlineIndex = offset === 0 && indexCharacters <= 4000
    let remaining = cardPageChars - (inlineIndex ? indexCharacters : 0)
    const hasCharacters = page.some(a => a.category === 'character')
    return { version, scope,
      selectedCount: selected.length, title: library.title, writingProfile: writing.profile,
      ruleSource: !setting ? '本次指定' : setting.hasWritingSelection ? '项目写词设置' : '默认写词规则',
      ...(writing.promptSkillId && { promptSkillId: writing.promptSkillId }),
      materialPaths: [writing.bound ? 'SKILL.md' : 'writing-rules', ...(writing.attachments || []).map(a => a.id)],
      ...(inlineIndex ? { available } : { availableMaterial: { path: indexPath, characters: indexCharacters, count: active.length } }),
      assets: page.map(asset => {
        const input = cardInput(asset, library)
        const characters = JSON.stringify(input).length
        const hasCandidate = compatible && ready.has(asset.id)
        if (characters <= Math.min(remaining, 2400)) {
          remaining -= characters
          return { ...input, hasCandidate }
        }
        return { id: asset.id, name: input.name.slice(0, 160), category: input.category, hasCandidate,
          usageCount: input.uses.length, contextMaterial: { path: cardPath(asset.id), characters } }
      }),
      ...(offset + page.length < selected.length && { nextOffset: offset + page.length }),
      ...(outdated || !compatible ? { previewConflict: '资产库已有其他规则或旧来源的候选词，请先在批量写提示词中核对现有预览。' } : {}),
      guidance: [hasCharacters && characterIdentityRule, hasCharacters && basicPortraitRule,
        '卡片有 contextMaterial 时用 material 按 nextOffset 读到 complete，取得原词、出场依据与参考图要求。availableMaterial 是查找卡片 ID 的目录，已知目标时直接读目标。相同写词规则沿用已读资料。多状态可分别交 statePrompts，有底图的资产附 editPrompt。'].filter(Boolean).join(' ') }
  }
  // All checks and the preview CAS below are synchronous after loading the writing package.
  if (args.version !== version || readDramaDocument(root, projectId, { readOnly: true }).revision !== revision) {
    return { status: 'version_conflict', read: { action: 'read', ...scope },
      guide: '候选未写入。请按 read 重读当前选区，核对已有候选，再复制回执中的 scope 和 version 提交同一选区。' }
  }
  if (outdated || !compatible) throw new Error('当前预览已含其他规则或旧来源的候选，请先在资产库核对现有预览')
  if (!Array.isArray(args.changes) || !args.changes.length) throw new Error('changes 需要至少一项候选提示词')
  const targets = new Map(selected.map(asset => [asset.id, asset]))
  const batch = args.changes.map(value => {
    const row = record(value, '候选提示词')
    const asset = typeof row.id === 'string' && targets.get(row.id)
    if (!asset || !targets.delete(asset.id)) throw new Error('候选资产 ID 重复或不在本次选区')
    if (ready.has(asset.id)) throw new Error('此资产已有候选，请继续其余资产或在预览中重新选择')
    return { ...submittedChange(asset, row, writing), included: includedProps(asset.id, library.assets) }
  })
  const changed = [...review.changed, ...batch]
  const next: PromptReview = { ...review, selection, writing, started: true, changed,
    wanted: [...new Set([...review.wanted, ...ids])],
    accepted: [...review.accepted, ...batch.filter(c => c.asset.prompt === c.asset.sourcePrompt).map(c => c.asset.id)] }
  const nextRevision = saveSkillDraft(root, projectId, previous.revision, next, 'library')
  const remainingCount = ids.filter(id => !ready.has(id)).length - batch.length
  return { status: 'preview', savedCount: batch.length, candidateCount: changed.length, selectedCount: ids.length,
    remainingCount, version: versionAt(nextRevision), scope, libraryLink: '[查看候选提示词](' + dramaPromptPreviewLink(projectId) + ')',
    guide: remainingCount ? '已暂存本批。继续处理选区内尚无候选的卡片。' : '所选卡片的候选已备齐，将 libraryLink 发给用户核对、采纳。' }
}
