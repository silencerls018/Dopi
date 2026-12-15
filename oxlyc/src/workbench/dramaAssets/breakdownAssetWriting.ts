import { assetNeedsWriting, importDramaMasterTable } from './model'
import type { BreakdownDraft, OriginalSkillMaterials } from './originalBreakdown'
import type { PromptProfile } from './originalBreakdownMerge'
import { applyPromptChangesToRaw, poolNames, writeSingleAssetPrompt } from './promptRewrite'
import { promptKey } from './breakdownAssetInventory'
import { buildBreakdownProjectResources } from './breakdownProjectResources'
import { withBreakdownResources } from './breakdownResourceReader'

export async function finishBreakdownPrompts(initial: BreakdownDraft, materials: OriginalSkillMaterials,
  profile: PromptProfile, send: (prompt: string) => Promise<string>,
  save: (draft: BreakdownDraft) => Promise<void> | void, signal?: AbortSignal, hasHistory = false) {
  let draft = initial
  const progress = initial.assetWriting!
  const library = importDramaMasterTable(initial.raw, undefined, true)
  const pending = library.assets.filter(assetNeedsWriting)
  if (pending.length !== progress.total - progress.completed) throw new Error('暂存的资产清单与写词进度不一致，请核对工作稿。')
  const rules = initial.promptRules || materials.references.find(ref => ref.path.endsWith('03-prompt-rules.md'))?.text
    || (materials.promptSource ? JSON.stringify(materials.promptSource) : '')
  const versions = initial.raw?.asset_versions as Record<string, Record<string, unknown>> | undefined
  const style = (initial.raw?.meta as Record<string, unknown> | undefined)?.style
  const { resources, hint } = buildBreakdownProjectResources(null, materials.continuity)
  for (const [index, asset] of pending.entries()) {
    signal?.throwIfAborted()
    const completed = progress.completed + index
    const category = poolNames[asset.category]
    const key = promptKey(category, asset.canonicalName)
    const candidate = draft.suggestedPrompts?.[key]
    const context = { title: library.title, libraryAssets: library.assets }
    const writing = { rules, profile, bound: initial.promptRules ? undefined : materials.selectedPromptSkill }
    let change
    let received: string | undefined
    let correction: string | undefined
    try {
      if (candidate) {
        try { change = await writeSingleAssetPrompt(context, asset, writing, async () => candidate) }
        catch (cause) { if (cause instanceof Error) correction = cause.message }
      }
      change ??= await writeSingleAssetPrompt(context, asset, writing, async prompt => {
        received = await withBreakdownResources({ send, signal, resources, hasHistory, task: [prompt,
          correction && '上次交付的格式需要修正。' + correction,
          '本剧风格与此项资产的拆分记录：\n' + JSON.stringify({ style, version: versions?.[category]?.[asset.canonicalName] }),
          hint,
        ].filter(Boolean).join('\n\n') })
        return received
      })
      signal?.throwIfAborted()
    } catch (cause) {
      if (signal?.aborted) throw cause
      const issue = cause instanceof Error ? cause.message : String(cause)
      const lastError = `第 ${completed + 1}/${progress.total} 项「${asset.name}」写词失败：${issue}`
      await save({ ...draft, lastError, ...(received?.trim() && { suggestedPrompts: { ...draft.suggestedPrompts, [key]: received } }) })
      throw Object.assign(new Error(lastError), { cause })
    }
    const raw = applyPromptChangesToRaw(draft.raw!, [change], profile)
    const suggestions = { ...draft.suggestedPrompts }
    delete suggestions[key]
    let baseline = draft.lastBaseline
    const priorRows = (baseline?.raw?.assets as Record<string, unknown> | undefined)?.[category]
    if (baseline?.raw && Array.isArray(priorRows) && priorRows.some(row => row[0] === asset.canonicalName && !row[2])) {
      baseline = { ...baseline, raw: applyPromptChangesToRaw(baseline.raw, [change], profile) }
    }
    const next = { ...draft, raw, lastError: undefined, lastBaseline: baseline,
      suggestedPrompts: Object.keys(suggestions).length ? suggestions : undefined, assetWriting: {
      total: progress.total, completed: completed + 1, currentName: pending[index + 1]?.name,
    } }
    await save(next)
    draft = next
  }
  return draft
}
