import React from 'react'
import { deleteNativeCanvasSkill, importNativeCanvasSkill, listNativeCanvasModels, listNativeCanvasSkills, type NativeCanvasAgent, type NativeCanvasSkill } from '../agent/nativeCanvasClient'

type Runtime = Awaited<ReturnType<typeof listNativeCanvasModels>>
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^Error invoking remote method 'oxlyc:native-canvas:[^']+':\s*(?:Error:\s*)?/, '')
const focusRefreshInterval = 5 * 60_000
const readOptions = (agent: NativeCanvasAgent, force: boolean) => Promise.allSettled([
  Promise.resolve().then(() => listNativeCanvasModels(agent, force)), Promise.resolve().then(listNativeCanvasSkills),
])

export function useNativeCanvasOptions(enabled: boolean, agent: NativeCanvasAgent, busy = false) {
  const [result, setResult] = React.useState<{ agent: NativeCanvasAgent; runtime: Runtime | null; refreshing: boolean; modelReadFailed: boolean; error: string }>({ agent, runtime: null, refreshing: false, modelReadFailed: false, error: '' })
  const [skills, setSkills] = React.useState<NativeCanvasSkill[]>([])
  const [importing, setImporting] = React.useState(false)
  const [deleting, setDeleting] = React.useState('')
  const [importError, setImportError] = React.useState('')
  const sequence = React.useRef(0)
  const pending = React.useRef(new Map<NativeCanvasAgent, { promise: ReturnType<typeof readOptions>; skillsRevision: number }>())
  const runtimes = React.useRef(new Map<NativeCanvasAgent, Runtime>())
  const lastChecked = React.useRef(new Map<NativeCanvasAgent, number>())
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
      }).catch(error => { if (!cancelled) setImportError(`Skill 列表读取失败：${errorText(error)}`) })
    }
    if (!enabled) refreshSkills()
    window.addEventListener('oxlyc-canvas-skills-changed', refreshSkills)
    return () => { cancelled = true; window.removeEventListener('oxlyc-canvas-skills-changed', refreshSkills) }
  }, [enabled])
  const refresh = React.useCallback(async (force = true) => {
    const request = ++sequence.current
    let operation = pending.current.get(agent)
    if (!operation) {
      operation = { promise: readOptions(agent, force), skillsRevision: skillsRevision.current }
      pending.current.set(agent, operation)
    }
    setResult({ agent, runtime: runtimes.current.get(agent) || null, refreshing: true, modelReadFailed: false, error: '' })
    if (force) setImportError('')
    const [modelsResult, skillsResult] = await operation.promise
    if (pending.current.get(agent) === operation) pending.current.delete(agent)
    lastChecked.current.set(agent, Date.now())
    if (modelsResult.status === 'fulfilled') runtimes.current.set(agent, modelsResult.value)
    if (!alive.current || !enabledRef.current || sequence.current !== request) return
    const runtime = runtimes.current.get(agent) || null
    const errors: string[] = []
    if (modelsResult.status === 'rejected') errors.push(`${runtime ? '模型列表更新失败，保留上次结果：' : '模型列表读取失败：'}${errorText(modelsResult.reason)}`)
    if (skillsRevision.current === operation.skillsRevision) {
      if (skillsResult.status === 'fulfilled') setSkills(skillsResult.value)
      else errors.push(`Skill 列表更新失败：${errorText(skillsResult.reason)}`)
    }
    setResult({ agent, runtime, refreshing: false, modelReadFailed: modelsResult.status === 'rejected', error: errors.join('；') })
  }, [agent])
  React.useEffect(() => {
    if (!enabled) return
    // TRAE CN's personal desktop catalog requires a temporary companion window.
    // Closing it restores our focus; probing on that focus would open it again.
    // All providers reuse their bounded catalogs; explicit refresh alone forces
    // discovery. Focus refreshes are rate limited and retain usable controls.
    const opensDesktopWindow = agent === 'traedesktop'
    void refresh(false)
    const focus = () => {
      if (!opensDesktopWindow && !busyRef.current && document.visibilityState === 'visible'
        && !pending.current.has(agent) && Date.now() - (lastChecked.current.get(agent) || 0) >= focusRefreshInterval) void refresh(false)
    }
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [enabled, refresh, agent])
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
  return { runtime, skills, loading: refreshing && !runtime, refreshing, importing, deleting, modelReadFailed: current && result.modelReadFailed,
    error: importError || (current ? result.error : ''), refresh, importSkill, deleteSkill }
}
