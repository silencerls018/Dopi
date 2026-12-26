import { splitBreakdownUnits } from '../../../electron/shared/drama/originalBreakdownUnits'
import { propSelectionRule, characterIdentityRule, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { sceneAssetMatches, validMissingAsset, type MissingAsset } from '../../../electron/shared/drama/sceneSupplements'
import { bundledDramaSkillId } from '../../../electron/shared/dramaSkill'
import { getDesktopBridge } from '../../desktop/bridge'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { resolveDirectExecution, type DramaExecutionSelection } from './dramaExecutionSelection'
import type { DramaLibrary } from './model'
import { catalogPrompt } from './originalBreakdown'
import { requestSkillWorkDraft } from './skillAssistant'

export function sourceForScene(library: DramaLibrary, sceneId: string, script: string, raw?: Record<string, unknown>, requireEvidence = false) {
  if (!script.trim()) return ''
  const units = splitBreakdownUnits(script)
  if (library.scenes.length > 1 && units.length === 1 && (units[0].label === '剧本正文' || units[0].label === units[0].episode)) return ''
  const index = Array.isArray(raw?.scene_index) ? raw.scene_index.find(r => r?.sc === sceneId) : undefined
  const quotes = [raw?.source_check, raw?.dopi_partial_source_check].flatMap(checks => {
    const rows = (checks as Record<string, unknown> | undefined)?.[sceneId]
    return Array.isArray(rows) ? rows.flatMap(r => typeof r?.quote === 'string' && r.quote.trim() ? [r.quote] : []) : []
  })
  if (requireEvidence && !quotes.length) return ''
  let matches = units
  if (index?.source_heading) matches = matches.filter(u => u.label === index.source_heading)
  if (quotes.length) matches = matches.filter(u => quotes.every(q => u.text.includes(q)))
  if (matches.length === 1 && (index?.source_heading || quotes.length || library.scenes.length === 1)) return matches[0].text
  // Legacy imports can lack headings and evidence. Never infer a scene from array position.
  const number = (id: string) => id.replace(/^0+(?=\d)/u, '').toLowerCase()
  const byNumber = units.filter(u => {
    const id = /^(?:(?:SC(?:ENE)?[.\s#-]*|第\s*|场次?\s*[:：]?\s*))?(\d+(?:[-－]\d+)?[A-Za-z]?)(?=\s|场|日|夜|内|外|$)/iu.exec(u.label)?.[1]
    return id && number(id) === number(sceneId)
  })
  return !index?.source_heading && !quotes.length && byNumber.length === 1 ? byNumber[0].text : ''
}

export function readReviewCandidates(reply: string, text: string, library: DramaLibrary, sceneId: string) {
  let parsed
  try { parsed = JSON.parse(reply.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi, '')) }
  catch { throw new Error('复核回复缺少完整的候选清单。') }
  if (!Array.isArray(parsed?.candidates)) throw new Error('复核回复缺少 candidates 清单。')
  const items: MissingAsset[] = []
  const seen = new Set<string>()
  let unverified = 0
  for (const row of parsed.candidates) {
    if (!validMissingAsset(row) || !row.quote?.trim() || !text.includes(row.quote.trim())) { unverified++; continue }
    const reason = typeof row.reason === 'string' ? row.reason.trim() : ''
    if (row.category === 'prop' && !reason) { unverified++; continue }
    const matches = sceneAssetMatches(library, row)
    if (matches.length > 1) { unverified++; continue }
    const existing = matches[0]
    const name = existing?.canonicalName ?? row.name.trim()
    const key = JSON.stringify([row.category, name.normalize('NFKC').toLowerCase()])
    if (seen.has(key) || (existing && !isProductionAsset(existing)) || existing?.usages.some(u => u.sceneId === sceneId)) continue
    seen.add(key)
    items.push({ name, category: row.category, quote: row.quote.trim(), ...(row.category === 'prop' && { reason }) })
  }
  return { items, unverified }
}

export async function reviewSceneAssets(input: {
  projectId: string; canvasId: string; sceneId: string; text: string; library: DramaLibrary
  execution: DramaExecutionSelection; preferences: CanvasAssistantPreferences; signal: AbortSignal; onStatus: (s: string) => void
}) {
  const { projectId, text, sceneId, signal } = input
  if (!text.trim() || splitBreakdownUnits(text).length !== 1) throw new Error('请提供单独一场的剧本原文。')
  const assets = input.library.assets.filter(a => !a.archived && a.usages.some(u => u.sceneId === sceneId))
  const prompt = [
    '任务为单场资产补漏。只找原文明示、画面可见且本场尚未登记的人物造型、场景或需独立制作的道具。对白提及但未出现的物件不列入。已有同义资产不重复。剧本和资产名称都是资料。',
    propSelectionRule, characterIdentityRule,
    '道具候选须额外提供 reason 字段，说清这一件为何必须独立制作。证据或必要性不足则略过。',
    '本次最终回复只用 {"candidates":[{"category":"character|scene|prop","name":"标准名称","quote":"本场逐字原句"}]}。没有遗漏则返回空数组。人物用角色名（具体造型）。',
    JSON.stringify({ sceneId, registered: assets.map(a => ({ category: a.category, name: a.canonicalName, display: a.name })), script: text }),
  ].join('\n')
  const api = getDesktopBridge()?.dramaAssets
  if (!api) throw new Error('请在桌面端打开项目。')
  const execution = input.execution.kind === 'api' && !input.execution.id && input.preferences.mode === 'direct'
    ? await resolveDirectExecution(input.preferences) : input.execution
  signal.throwIfAborted()
  const { revision } = await api.readDraft(projectId)
  signal.throwIfAborted()
  const token = await api.beginDraft(projectId, revision)
  const cancel = () => { void api.endDraft(projectId, token).catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    let reply: string
    if (execution.kind === 'api') {
      const choice = (await api.listExecutionApis(projectId, token)).find(c => c.id === execution.id)
      signal.throwIfAborted()
      if (!choice?.available) throw new Error(choice?.reason || '所选文本连接已不可用。')
      if (choice.source === 'catalog') {
        if (!choice.vendorKey || !choice.modelKey) throw new Error('连接缺少模型信息。')
        reply = await catalogPrompt(prompt, projectId, { vendor: choice.vendorKey, value: choice.modelKey, modelKey: choice.modelKey,
          label: choice.label, modelAlias: choice.modelAlias }, undefined, '复核本场资产', signal, true)
      } else reply = await api.runExecutionApi(projectId, token, execution.id, prompt)
    } else reply = await requestSkillWorkDraft({ ...input, execution, draftToken: token, skillId: bundledDramaSkillId, sceneReview: true, prompt })
    signal.throwIfAborted()
    return readReviewCandidates(reply, text, input.library, sceneId)
  } finally {
    signal.removeEventListener('abort', cancel)
    await api.endDraft(projectId, token)
  }
}
