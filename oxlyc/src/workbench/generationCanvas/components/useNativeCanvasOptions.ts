import React from 'react'
import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { useTranslation } from 'react-i18next'
import { canvasModelRefreshInterval, useCanvasModelRefresh } from './useCanvasModelRefresh'
import { deleteNativeCanvasSkill, importNativeCanvasSkill, listNativeCanvasModels, listNativeCanvasSkills, renameNativeCanvasSkill, type NativeCanvasAgent, type NativeCanvasSkill } from '../agent/nativeCanvasClient'

type Runtime = Awaited<ReturnType<typeof listNativeCanvasModels>> & { previousModelsOnly?: true }
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method 'oxlyc:native-canvas:[^']+':\s*(?:Error:\s*)?/, '')
const readOptions = (agent: NativeCanvasAgent, force: boolean, modelsOnly: boolean) => Promise.allSettled([
  Promise.resolve().then(() => listNativeCanvasModels(agent, force)), modelsOnly ? undefined : Promise.resolve().then(listNativeCanvasSkills),
])

export function useNativeCanvasOptions(enabled: boolean, agent: NativeCanvasAgent, busy = false, collapsed = false) {
  const { t } = useTranslation()
  const [result, setResult] = React.useState<{ agent: NativeCanvasAgent; runtime: Runtime | null; refreshing: boolean; modelReadFailed: boolean; error: string }>({ agent, runtime: null, refreshing: false, modelReadFailed: false, error: '' })
  const [skills, setSkills] = React.useState<NativeCanvasSkill[]>([])
  const [importing, setImporting] = React.useState(false)
  const [deleting, setDeleting] = React.useState('')
  const [importError, setImportError] = React.useState('')
  const sequence = React.useRef(0)
  const pending = React.useRef(new Map<NativeCanvasAgent, { promise: ReturnType<typeof readOptions>; skillsRevision: number; force: boolean }>())
  const runtimes = React.useRef(new Map<NativeCanvasAgent, Runtime>())
  const lastChecked = React.useRef(new Map<NativeCanvasAgent, number>())
  const accountRevision = React.useRef(new Map<NativeCanvasAgent, number>())
  const invalidateAccount = React.useCallback((client: NativeCanvasAgent, installed?: boolean) => {
    accountRevision.current.set(client, (accountRevision.current.get(client) ?? 0) + 1)
    pending.current.delete(client)
    runtimes.current.delete(client)
    lastChecked.current.delete(client)
    if (client === agent) {
      sequence.current++
      // A file picker can establish local availability, never a verified account.
      const runtime: Runtime | null = installed === undefined ? null : { installed, loggedIn: false, models: [], message: '' }
      if (runtime) runtimes.current.set(client, runtime)
      setResult({ agent, runtime, refreshing: !runtime, modelReadFailed: false, error: '' })
    }
  }, [agent])
  const skillsRevision = React.useRef(0)
  const busyRef = React.useRef(busy)
  busyRef.current = busy
  const enabledRef = React.useRef(enabled)
  enabledRef.current = enabled
  const alive = React.useRef(true)
  React.useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  React.useEffect(() => {
    let cancelled = false
    const refreshSkills = () => {
      const revision = ++skillsRevision.current
      void listNativeCanvasSkills().then(rows => {
        if (!cancelled && revision === skillsRevision.current) { setSkills(rows); setImportError('') }
      }).catch(error => { if (!cancelled) setImportError(chatText('Skill 列表读取失败：{1}', 'Could not read skills: {1}', errorText(error))) })
    }
    if (!enabled) refreshSkills()
    window.addEventListener('oxlyc-canvas-skills-changed', refreshSkills)
    return () => { cancelled = true; window.removeEventListener('oxlyc-canvas-skills-changed', refreshSkills) }
  }, [enabled])
  const refresh = React.useCallback(async (force = true, modelsOnly = false) => {
    const request = ++sequence.current
    const revision = accountRevision.current.get(agent)
    let operation = pending.current.get(agent)
    if (force && operation && !operation.force) {
      // A cached read cannot satisfy a later explicit connection check.
      await operation.promise
      if (!alive.current || !enabledRef.current || sequence.current !== request) return null
      operation = pending.current.get(agent)
      if (!operation?.force) operation = undefined
    }
    if (!operation) {
      operation = { promise: readOptions(agent, force, modelsOnly), skillsRevision: skillsRevision.current, force }
      pending.current.set(agent, operation)
    }
    setResult({ agent, runtime: runtimes.current.get(agent) || null, refreshing: true, modelReadFailed: false, error: '' })
    if (force && !modelsOnly) setImportError('')
    const [modelsResult, skillsResult] = await operation.promise
    if (revision !== accountRevision.current.get(agent)) return null
    if (pending.current.get(agent) === operation) pending.current.delete(agent)
    // A switch back to a cached list should not postpone the next live read.
    if (operation.force || !lastChecked.current.has(agent)) lastChecked.current.set(agent, Date.now())
    const checked = modelsResult.status === 'fulfilled' ? modelsResult.value : null
    const codexWarning = agent === 'codex' && checked?.installed && checked.loggedIn && !checked.emptyCatalog && !!checked.message?.trim()
    const missingModels = checked?.installed && checked.loggedIn && !checked.models.some(model => !model.unavailableReason)
    const previous = runtimes.current.get(agent)
    // A Codex catalog failure may resolve over IPC with an empty list. Keep the
    // old choices for display only, never as evidence of account capabilities.
    if (agent === 'codex' && (!checked || (codexWarning && !checked.models.length)) &&
        previous?.installed && previous.loggedIn && previous.models.length && (!checked || previous.accountKey === checked.accountKey)) {
      runtimes.current.set(agent, { ...(checked || previous), models: previous.models, previousModelsOnly: true })
    } else if (checked) runtimes.current.set(agent, checked)
    if (!alive.current || !enabledRef.current || sequence.current !== request) return checked
    const runtime = runtimes.current.get(agent) || null
    const errors: string[] = []
    if (modelsResult.status === 'rejected') errors.push((runtime && !runtime.previousModelsOnly
      ? chatText('模型列表更新失败，保留上次结果：', 'Could not refresh models. Showing previous results: ')
      : chatText('模型列表读取失败：', 'Could not read models: ')) + errorText(modelsResult.reason))
    else if (codexWarning) errors.push(errorText(modelsResult.value.message))
    if (skillsRevision.current === operation.skillsRevision) {
      if (skillsResult.status === 'rejected') errors.push(chatText('Skill 列表更新失败：{1}', 'Could not refresh skills: {1}', errorText(skillsResult.reason)))
      else if (skillsResult.value) setSkills(skillsResult.value)
    }
    setResult({ agent, runtime, refreshing: false, modelReadFailed: modelsResult.status === 'rejected' || !!codexWarning || !!missingModels, error: errors.join(chatText('；', ' · ')) })
    return checked
  }, [agent])
  // Desktop probes can start a client or its bundled runtime. Refresh on interaction only.
  const desktop = agent === 'doubao' || agent === 'traedesktop' || agent === 'zcode'
  const interactionInterval = desktop ? canvasModelRefreshInterval : 60_000
  React.useEffect(() => {
    // The Doubao account observer owns both initial discovery and focus verification.
    if (!enabled || agent === 'doubao') return
    const previous = lastChecked.current.get(agent)
    void refresh(previous !== undefined && Date.now() - previous >= interactionInterval)
  }, [enabled, refresh, agent, interactionInterval])
  const active = enabled && !busy && !collapsed && result.agent === agent && !result.refreshing
  const refreshIfIdle = React.useCallback(() => {
    if (!busyRef.current && !pending.current.has(agent)) void refresh(true, true)
  }, [agent, refresh])
  useCanvasModelRefresh(active && !desktop, lastChecked.current.get(agent), refreshIfIdle)
  const checkOnOpen = (verifyAccount: () => void) => {
    const previous = lastChecked.current.get(agent)
    if (!active || previous === undefined || Date.now() - previous < interactionInterval || pending.current.has(agent)) return
    if (agent === 'doubao') verifyAccount()
    else refreshIfIdle()
  }
  const importSkill = React.useCallback(async (kind: 'file' | 'directory') => {
    setImporting(true); setImportError('')
    try {
      const skill = await importNativeCanvasSkill(kind)
      if (alive.current && skill) { skillsRevision.current++; setSkills(current => [...current.filter(row => row.id !== skill.id), skill]) }
      return skill
    } catch (failure) { if (alive.current) setImportError(errorText(failure)); return null }
    finally { if (alive.current) setImporting(false) }
  }, [])
  const current = result.agent === agent
  const renameSkill = React.useCallback(async (id: string, displayName: string) => {
    try {
      const updated = await renameNativeCanvasSkill(id, displayName)
      if (!alive.current) return
      skillsRevision.current++
      setSkills(rows => rows.map(row => row.id === id ? updated : row))
    } catch (error) {
      throw new Error(errorText(error), { cause: error })
    }
  }, [])
  const deleteSkill = React.useCallback(async (id: string) => {
    if (busyRef.current || !skills.some(skill => skill.id === id && skill.source === 'user')) return false
    setDeleting(id); setImportError('')
    try {
      await deleteNativeCanvasSkill(id)
      if (alive.current) { skillsRevision.current++; setSkills(current => current.filter(skill => skill.id !== id)) }
      return true
    } catch (failure) { if (alive.current) setImportError(errorText(failure)); return false }
    finally { if (alive.current) setDeleting('') }
  }, [skills])
  const runtime = current ? result.runtime : runtimes.current.get(agent) || null
  const refreshing = enabled && (!current || result.refreshing)
  const modelReadFailed = current && result.modelReadFailed
  const codexFailed = agent === 'codex' && modelReadFailed
  const unavailableStatus = codexFailed && (runtime?.previousModelsOnly || !runtime?.models.length)
    ? t('settings.connections.canvasAgents.codexCatalogFailed')
    : runtime?.loggedIn && !runtime.models.some(model => !model.unavailableReason)
      ? runtime.models[0]?.unavailableReason || t('settings.connections.canvasAgents.states.modelsPending') : ''
  const error = codexFailed
    ? [result.error, runtime?.previousModelsOnly && t('settings.connections.canvasAgents.previousModelsOnly'), importError].filter(Boolean).join(' ')
    : importError || (current ? result.error : '')
  return { runtime, skills, loading: refreshing && !runtime, refreshing, importing, deleting, modelReadFailed, unavailableStatus,
    error, refresh, invalidateAccount, checkOnOpen, importSkill, importError, deleteSkill, renameSkill }
}
