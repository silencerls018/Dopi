import { flowLabel } from './assetFlowLabels'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'
import { breakdownNeedsModel, catalogPrompt, createBreakdownDraft, runOriginalBreakdown, type BreakdownDraft } from './originalBreakdown'
import type { BreakdownPhase, SavedRun, SkillBreakdownInput, SkillPreview } from './skillBreakdownTask'
import { savePromptFile } from './promptFile'
import { requestSkillWorkDraft } from './skillAssistant'
import { listNativeCanvasModels } from '../generationCanvas/agent/nativeCanvasClient'
import { resolveDramaPromptSelection } from './promptSkillSelection'
import { readWritingSkillFiles } from './writingSkillReader'
import type { CanvasAssistantAttachment } from '../../../electron/shared/canvasAttachments'
import { isDramaDraftThread } from '../../../electron/shared/dramaSkill'
import { canvasExecutionChoice, resolveDirectExecution } from './dramaExecutionSelection'

export async function baseDigest(doc: LibraryDocument | null) {
  const raw = JSON.stringify(doc?.skillSource?.raw ?? null)
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function continuityNotes(doc: LibraryDocument | null) {
  if (!doc) return ''
  const cards = doc.library.assets
    .filter((asset) => !asset.archived)
    .map((asset) => ({
      category: asset.category,
      name: asset.canonicalName,
      display: asset.name,
      family: asset.subject,
      selectedReference: doc.generation[asset.id]?.selected?.name,
      ...(asset.prompt !== asset.sourcePrompt ? { confirmedPrompt: asset.prompt } : {}),
    }))
  return JSON.stringify({ cards, identityRules: doc.library.identityRules || [] })
}

export async function runSkillBreakdown(
  input: SkillBreakdownInput,
  token: string,
  document: LibraryDocument | null,
  signal: AbortSignal,
  events: { onProgress: (text: string, phase?: BreakdownPhase, replyCharacters?: number) => void; onCheckpoint: (saved: SavedRun, revision: number) => void },
): Promise<SkillPreview> {
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge?.renderSkill) throw new Error(flowLabel('请重新启动包含全场次总表 Skill 的桌面端。'))
  const { preferences, skillId, saved, script, rules, supplement, engine } = input
  let { execution, model } = input
  if (!execution && engine === 'assistant') execution = canvasExecutionChoice(preferences)
  const canvasId = saved?.canvasId ?? input.canvasId
  const projectId = input.session.projectId
  let revision = input.revision
  const needsModel = !saved || breakdownNeedsModel(saved.draft)
  if (needsModel && execution?.kind === 'api' && !execution.id && preferences.mode === 'direct') {
    execution = await resolveDirectExecution(preferences)
    signal.throwIfAborted()
  }
  let directApiId: string | undefined
  const base = await baseDigest(document)
  if (saved && saved.base !== base) throw new Error(flowLabel('暂存期间项目已导入另一份总表。请另起拆解，以当前工作稿为准。'))
  const promptSkillId = input.promptSkillId || ''
  const snapshot = saved?.writingSnapshot
  const restored = snapshot?.bound ?? (needsModel && snapshot && !snapshot.fromPackage && promptSkillId && !rules.trim()
    ? await bridge.bindWritingSkill(projectId, promptSkillId, snapshot.fingerprint, token) : undefined)
  const info = await bridge.skillInfo(projectId, skillId, !snapshot && !rules.trim() && !promptSkillId)
  const selection = snapshot && saved ? {
    bound: restored,
    materials: { ...info, promptAttachments: restored ? undefined : snapshot.attachments,
      ...(snapshot.fromPackage ? { packagePrompt: saved.draft.promptRules, packageFingerprint: snapshot.fingerprint } :
        { selectedPromptSkill: { name: snapshot.source, fingerprint: restored?.fingerprint ?? snapshot.fingerprint, promptSkillId: saved.promptSkillId || undefined } }) },
    promptRules: restored ? '' : saved.draft.promptRules, promptSource: snapshot.source, promptSkillId: promptSkillId || undefined,
  } : await resolveDramaPromptSelection(info, rules, promptSkillId, projectId, token)
  const previous = supplement ? document?.skillSource : undefined
  const { promptRules } = selection
  const continuity = saved?.continuity ?? (previous ? continuityNotes(document) : '')
  const materials = { ...selection.materials, continuity }
  if (needsModel && execution?.kind === 'native' && (execution.agent === 'doubao' || execution.agent === 'doubaocli') && materials.promptAttachments?.length) {
    const name = execution.agent === 'doubao' ? flowLabel('豆包桌面') : flowLabel('豆包官方 CLI')
    throw new Error(name + flowLabel('支持文字拆解。本次写词规则含参考图，请选择支持读图的智能体或 API。'))
  }
  const restoredDraft =
    (saved && restored && !snapshot?.bound ? { ...saved.draft, promptRules: '', promptSkillFingerprint: restored.fingerprint } : saved?.draft) ??
    createBreakdownDraft({
      workflow: 'per-asset', script,
      materials,
      promptRules,
      previousRaw: previous?.raw,
      previousScript: previous?.script,
    })
  const draft = !restoredDraft.workflow && restoredDraft.completed < restoredDraft.units.length && !restoredDraft.rejectedReply
    ? { ...restoredDraft, workflow: 'per-asset' as const } : restoredDraft
  const fingerprint = materials.selectedPromptSkill?.fingerprint ||
    (!rules.trim() && materials.packagePrompt ? materials.packageFingerprint : undefined)
  const writingSnapshot = fingerprint ? { source: selection.promptSource, fingerprint,
    fromPackage: !materials.selectedPromptSkill, bound: selection.bound, attachments: materials.promptAttachments } : undefined
  let assistant = execution?.kind === 'api' ? undefined : execution
  const sameSettings = saved?.engine === engine && saved.canvasId === canvasId && JSON.stringify(saved.execution) === JSON.stringify(execution)
  const prior = saved?.execution
  const sameAssistant = assistant?.kind === 'native' && prior?.kind === 'native'
    ? assistant.agent === prior.agent && assistant.model === prior.model
    : assistant?.kind === 'hermes' && prior?.kind === 'hermes' &&
      assistant.model?.vendorKey === prior.model?.vendorKey && assistant.model?.modelKey === prior.model?.modelKey
  function chatForUnit(checkpoint: BreakdownDraft, previous?: SavedRun['segmentChat']): SavedRun['segmentChat'] {
    if (!assistant || !breakdownNeedsModel(checkpoint)) return undefined
    const step = checkpoint.completed + (checkpoint.assetWriting?.completed ?? 0)
    if (previous?.unit === step && isDramaDraftThread(previous.threadId)) return previous
    return { unit: step, threadId: 'drama-draft-' + crypto.randomUUID() }
  }
  let segmentChat = chatForUnit(draft, sameAssistant ? saved?.segmentChat : undefined)
  const persist = async (checkpoint: BreakdownDraft) => {
    segmentChat = chatForUnit(checkpoint, segmentChat)
    const next: SavedRun = { draft: checkpoint, base, rules, skillId, promptSkillId, writingSnapshot, supplement, continuity, engine, canvasId, execution, segmentChat }
    revision = await bridge.saveDraft(projectId, revision, next)
    events.onCheckpoint(next, revision)
  }
  if (!sameSettings || draft !== saved?.draft || segmentChat !== saved?.segmentChat) await persist(draft)
  signal.throwIfAborted()
  const unresolved = execution
  if (needsModel && execution?.kind === 'api') {
    const id = execution.id
    const choice = (await bridge.listExecutionApis(projectId, token)).find(item => item.id === id)
    if (!choice?.available) throw new Error(choice?.reason || flowLabel('所选 API 连接已不可用，请重新选择。'))
    if (choice.source === 'catalog' && choice.vendorKey && choice.modelKey) {
      model = { vendor: choice.vendorKey, value: choice.modelKey, modelKey: choice.modelKey, modelAlias: choice.modelAlias, label: choice.label }
    } else directApiId = id
  } else if (needsModel && execution?.kind === 'native' && !execution.model) {
    const inventory = await listNativeCanvasModels(execution.agent)
    const options = inventory.models.filter(option => !option.unavailableReason)
    const selected = options.find(option => option.isDefault) || options[0]
    if (!inventory.loggedIn || !selected) throw new Error(inventory.message || flowLabel('所选智能体没有可用模型。'))
    execution = { ...execution, model: selected.id }
  } else if (needsModel && execution?.kind === 'hermes' && !execution.model) {
    const status = await getDesktopBridge()?.roleProfiles?.canvasTextApi?.()
    if (!status?.effective) throw new Error(flowLabel('请在模型设置中选择可供 Hermes 使用的文本模型。'))
    execution = { ...execution, model: status.effective }
  }
  if (unresolved !== execution) {
    assistant = execution?.kind === 'api' ? undefined : execution
    await persist(draft)
  }
  signal.throwIfAborted()
  let preview: SkillPreview | undefined
  const bound = selection.bound
  const inventoryOnly = draft.workflow === 'per-asset'
  const callModel = async (message: string, images?: CanvasAssistantAttachment[], writingAsset = false) => {
    signal.throwIfAborted()
    events.onProgress('等待本次请求返回正文', 'waiting')
    const onReplyProgress = (count: number) => events.onProgress('已收到模型返回的正文', 'receiving', count)
    const reply = directApiId ? await bridge.runExecutionApi(projectId, token, directApiId, message, images)
      : assistant ? await requestSkillWorkDraft({ projectId, canvasId, skillId, draftToken: token, threadId: segmentChat!.threadId, execution: assistant, prompt: message,
        // Native draft tools register the package handle without injecting its body.
        // Keep that schema stable for a cold resume of an existing native segment.
        boundSkill: assistant.kind === 'native' || writingAsset || !inventoryOnly ? bound : undefined,
        writingSkillName: writingAsset ? selection.promptSource || '资产提示词' : undefined, attachments: images, preferences, signal, onStatus: text => events.onProgress(text, 'waiting'), onReplyProgress })
      : await catalogPrompt(message, projectId, model, images, undefined, signal, !!bound, onReplyProgress)
    events.onProgress('正在读取模型回复', 'checking', reply.length)
    return reply
  }
  const readViaHost = !assistant || assistant.kind === 'hermes'
  await runOriginalBreakdown({
    draft,
    materials,
    promptRules,
    model,
    projectId,
    signal,
    nativeThreadId: assistant?.kind === 'native' ? () => segmentChat?.threadId : undefined,
    regenerateRejected: input.regenerateRejected,
    onReviewReply: (count, fromDraft) => events.onProgress(fromDraft ? '正在校核已保留的工作稿' : '正在核对本段资产与剧本引文', 'checking', count),
    generateAssetPrompt: prompt => bound && readViaHost
      ? readWritingSkillFiles({ projectId, skill: bound, task: prompt, signal, draftToken: token,
        send: (message, images) => callModel(message, images, true) })
      : callModel(prompt, materials.promptAttachments, true),
    generatePrompt: prompt => bound && readViaHost && !inventoryOnly
      ? readWritingSkillFiles({ projectId, skill: bound, task: prompt, signal, send: callModel, draftToken: token })
      : callModel(prompt, inventoryOnly && readViaHost ? undefined : materials.promptAttachments),
    onCheckpoint: async (next) => {
      events.onProgress(next.lastError ? '正在保存校核反馈' : '正在写入项目工作稿', 'saving')
      await persist(next)
    },
    validate: async (raw, fullScript, coverage) => {
      signal.throwIfAborted()
      events.onProgress('正在用原版脚本校核总表并生成网页', 'validating')
      const sourceScript = coverage === 'all' ? fullScript : ''
      const library = importDramaMasterTable(raw, document?.library)
      const rendered = await bridge.renderSkill(projectId, raw, sourceScript || undefined)
      preview = {
        promptFile: await savePromptFile(projectId, library, token),
        library,
        base: document?.library,
        source: {
          skillId,
          version: info.version,
          sha256: info.sha256,
          raw,
          script: sourceScript,
          ...rendered,
          promptSource: selection.promptSource,
          ...(selection.promptSkillId && { promptSkillId: selection.promptSkillId }),
        },
      }
    },
  })
  signal.throwIfAborted()
  if (!preview) throw new Error(flowLabel('未收到总表校核结果。'))
  return preview
}
