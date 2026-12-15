import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../../../electron/i18n/uiText'
import type { SimpaiBridge } from '../../../../desktop/simpaiBridgeTypes'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../../../project/workbenchProjectSession'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { cthinkProgress, isCThinkConnectionError, pollCThinkRun, readCThinkRun, type CThinkRun } from './cthinkRun'
import { importCThinkResults } from './cthinkResults'
import { cthinkText } from './cthinkText'
import { buildSimpaiRunPayload } from './simpaiRunPayload'

type Input = Parameters<typeof buildSimpaiRunPayload>[0]
type Attempt = {
  id: string
  phase: 'checking' | 'submitting' | 'polling' | 'importing'
  stopRequested: boolean
}

async function prepare(bridge: SimpaiBridge, input: Input, isCurrent: () => boolean) {
  const payload = buildSimpaiRunPayload(input)
  const presetNode = payload.preset_node as Record<string, unknown>
  const modelStatus = await bridge.modelStatus({
    project_id: String(payload.project_id),
    preset_node: presetNode,
    user_context: {},
  })
  if (!isCurrent()) return null
  if (modelStatus.ready === false) {
    const missingModels = Array.isArray(modelStatus.missing_models)
      ? (modelStatus.missing_models as Array<Record<string, unknown>>)
      : []
    const names = missingModels
      .slice(0, 3)
      .map((item) => String(item.path_file || ''))
      .filter(Boolean)
      .join('、')
    throw new Error(
      `模型不完整：缺少 ${Number(modelStatus.missing_count || missingModels.length)} 个模型${names ? `（${names}）` : ''}`,
    )
  }

  const dryRun = await bridge.dryRun(payload)
  if (!isCurrent()) return null
  if (dryRun.ok !== true) {
    const errors = Array.isArray(dryRun.errors) ? (dryRun.errors as Array<Record<string, unknown>>) : []
    const detail = errors
      .map((item) => String(item.error || ''))
      .filter(Boolean)
      .join('；')
    throw new Error(`C-Think AI 预检失败${detail ? `：${detail}` : ''}`)
  }
  return payload
}

function runDetails(input: Input): CThinkRun {
  const { runId, projectId, preset, params, resolutionOverrides, generationOverrides } = input
  return {
    runId, projectId, presetName: preset.name, modelLabel: cthinkText(preset.display_name || preset.name),
    engineType: String(preset.engine_type || 'image'),
    provenance: {
      provider: 'simpai-local',
      modelKey: preset.name,
      prompt: String(params.prompt || params.scene_additional_prompt || ''),
      params: { ...params, resolution: resolutionOverrides, generation: generationOverrides },
      timestamp: Date.now(),
    },
  }
}

export function useCThinkTask({
  bridge, projectId, node, setStatus, setMessage, onResults,
}: {
  bridge: SimpaiBridge | undefined
  projectId: string | null
  node: GenerationCanvasNode
  setStatus: (status: 'running' | 'ready' | 'error') => void
  setMessage: (msg: string) => void
  onResults: (results: GenerationNodeResult[]) => void
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [percent, setPercent] = useState(0)
  const active = useRef<Attempt | null>(null)
  const nodeId = node.id
  const pending = readCThinkRun(node, projectId)
  const source = () => useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
  const currentProject = () => useProjectCanvasStore.getState().projectId === projectId
  const update = (patch: Partial<GenerationCanvasNode>) =>
    useGenerationCanvasStore.getState().updateNode(nodeId, patch, { undo: false })
  const setTicket = (ticket: CThinkRun | null, patch: Partial<GenerationCanvasNode> = {}) => {
    const meta = { ...source()?.meta }
    if (ticket) meta.cthinkRun = ticket
    else delete meta.cthinkRun
    update({ ...patch, meta })
  }

  // Closing the studio, switching project or deleting the node must never
  // send a stop request to a task whose result may still be needed.
  useEffect(() => () => { active.current = null }, [nodeId, projectId])

  const requestStop = async (attempt: Attempt) => {
    if (!bridge) return
    try {
      const response = await bridge.control({ run_id: attempt.id, action: 'stop' })
      if (response.ok === false) throw new Error(String(response.error))
    } catch {
      if (active.current !== attempt) return
      attempt.stopRequested = false
      setStopping(false)
      setMessage(t('generationCommon.cthinkPoll.stopFailed'))
    }
  }

  const stop = () => {
    const attempt = active.current
    if (!attempt || attempt.stopRequested || attempt.phase === 'importing') return
    if (attempt.phase === 'checking') {
      active.current = null
      setBusy(false)
      setStatus('ready')
      setMessage(t('generationCommon.cthinkPoll.stopped'))
      setPercent(0)
      update({ status: 'idle', progress: undefined, error: undefined })
      return
    }
    attempt.stopRequested = true
    setStopping(true)
    setMessage(t('generationCommon.cthinkPoll.stopping'))
    if (attempt.phase === 'polling') void requestStop(attempt)
  }

  const run = async (options?: Omit<Input, 'nodeId' | 'runId' | 'projectId'>) => {
    if (!bridge || !projectId || active.current || !currentProject()) return
    const live = source()
    if (!live) return
    const saved = readCThinkRun(live, projectId)
    if (options && saved) return
    if (!options && (!saved || saved.runId !== pending?.runId)) return
    const id = saved?.runId ?? `oxlyc-${nodeId}-${Date.now()}`
    const attempt: Attempt = { id, phase: saved ? 'polling' : 'checking', stopRequested: false }
    active.current = attempt
    const isCurrent = () => active.current === attempt && currentProject() && !!source()
    let retain = !!saved
    let progress = saved ? live.progress?.percent ?? 0 : 0
    const report = (msg: string) => {
      setMessage(msg)
      setPercent(progress)
      update({ progress: { phase: 'simpai', message: msg, percent: progress, updatedAt: Date.now() } })
    }
    const reconnecting = () => report(t('generationCommon.cthinkPoll.reconnecting'))
    setBusy(true)
    setStopping(false)
    setStatus('running')
    update({ status: 'running', error: undefined })
    report(saved ? t('generationCommon.cthinkPoll.querying') : t('generationCommon.cthinkPoll.checking'))
    try {
      let ticket = saved
      if (options) {
        const input = { ...options, projectId, nodeId, runId: id }
        const payload = await prepare(bridge, input, isCurrent)
        if (!payload || !isCurrent()) return
        ticket = runDetails(input)
        attempt.phase = 'submitting'
        // Journal the original ID before dispatch. A lost acknowledgement
        // does not mean the service rejected the request.
        setTicket(ticket)
        report(uiText('cThinkAiIsGenerating'))
        try {
          const response = await bridge.run(payload)
          if (response.ok === false) throw new Error(String(response.error || response.message || 'C-Think AI rejected task'))
        } catch (error) {
          if (!isCThinkConnectionError(error)) throw error
          if (isCurrent()) reconnecting()
        }
        if (!isCurrent()) return
        retain = true
        attempt.phase = 'polling'
        if (attempt.stopRequested) void requestStop(attempt)
        // The project also autosaves. A disk error must not interrupt polling.
        await persistActiveWorkbenchProjectNow().catch(() => {
          if (isCurrent()) setMessage(t('generationCommon.cthinkPoll.ticketSaveFailed'))
        })
      }
      if (!ticket) return
      let immediate = !!saved
      while (isCurrent()) {
        if (!immediate) await new Promise(resolve => setTimeout(resolve, 1200))
        immediate = false
        const record = await pollCThinkRun(bridge, ticket, isCurrent, reconnecting)
        if (!record || !isCurrent()) return
        const state = String(record.state)
        if (attempt.stopRequested && ['canceled', 'cancelled', 'stopped'].includes(state)) {
          setTicket(null, { status: 'idle', progress: undefined, error: undefined })
          setStatus('ready')
          setPercent(0)
          setMessage(t('generationCommon.cthinkPoll.cancelled'))
          return
        }
        if (['failed', 'canceled', 'cancelled', 'skipped', 'stopped'].includes(state)) {
          retain = false
          throw new Error(String(record.error || record.message || `C-Think AI ${state}`))
        }
        progress = cthinkProgress(record.percent, state === 'finished')
        report(cthinkText(record.message || uiText('cThinkAiIsGenerating')))
        if (state !== 'finished') continue
        attempt.phase = 'importing'
        const results = await importCThinkResults(bridge, nodeId, ticket, record, isCurrent, t)
        if (!results || !isCurrent()) return
        setTicket(null, {
          status: 'success', error: undefined,
          progress: { phase: 'simpai', message: uiText('generationComplete'), percent: 100, updatedAt: Date.now() },
        })
        onResults(results)
        setStatus('ready')
        setMessage(t('generationCommon.cthinkPoll.complete', { count: results.length }))
        await persistActiveWorkbenchProjectNow().catch(() => {
          if (isCurrent()) setMessage(t('generationCommon.cthinkPoll.saveFailed'))
        })
        return
      }
    } catch (error) {
      if (!isCurrent()) return
      const reason = error instanceof Error ? error.message : String(error)
      setStatus('error')
      setMessage(retain && attempt.phase !== 'importing' ? t('generationCommon.cthinkPoll.paused') : reason)
      const failure = { status: 'error' as const, error: reason, progress: undefined }
      if (retain) update(failure)
      else setTicket(null, failure)
    } finally {
      if (active.current === attempt) {
        active.current = null
        setBusy(false)
        setStopping(false)
      }
    }
  }

  const leave = () => {
    const live = source()
    if (active.current || !pending || !live || !currentProject() || readCThinkRun(live, projectId)?.runId !== pending.runId) return
    setTicket(null, { status: 'idle', progress: undefined, error: undefined })
    setPercent(0)
    setStatus('ready')
    setMessage(t('generationCommon.cthinkPoll.left'))
  }
  return { busy, stopping, percent, pending, run, stop, leave }
}
