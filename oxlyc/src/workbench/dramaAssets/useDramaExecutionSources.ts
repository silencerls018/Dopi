import { useDramaDocument } from './dramaPopup'
import { useEffect, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { NATIVE_CANVAS_AGENTS, type NativeCanvasAgent, type NativeCanvasConnectionStatus } from '../../../electron/shared/nativeCanvas'
import type { DramaExecutionApiChoice } from '../../../electron/shared/dramaExecution'

type BusyAgent = NativeCanvasAgent | 'hermes'
type Usage = { agent: BusyAgent; purpose: 'canvas' | 'drama' }
type Sources = { projectId: string; choices: DramaExecutionApiChoice[]; error: string }
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

export function useDramaExecutionSources(projectId: string, refreshKey: number) {
  const doc = useDramaDocument()
  const [apis, setApis] = useState<Sources | null>(null)
  const [installations, setInstallations] = useState<Partial<Record<NativeCanvasAgent, NativeCanvasConnectionStatus>>>({})
  const [activity, setActivity] = useState<{ projectId: string; rows: Usage[]; error: string } | null>(null)

  useEffect(() => {
    const host = doc.defaultView
    const api = getDesktopBridge()?.dramaAssets
    let mounted = true
    let revision = 0
    const read = async () => {
      const request = ++revision
      try {
        if (!api?.listExecutionApis) throw new Error('当前客户端无法读取拆解模型，请重新打开桌面端。')
        const choices = await api.listExecutionApis(projectId)
        if (mounted && revision === request) setApis({ projectId, choices, error: '' })
      } catch (e) {
        if (mounted && revision === request) setApis({ projectId, choices: [], error: messageOf(e) })
      }
    }
    void read()
    window.addEventListener('oxlyc-model-catalog-changed', read)
    host?.addEventListener('focus', read)
    return () => {
      mounted = false
      window.removeEventListener('oxlyc-model-catalog-changed', read)
      host?.removeEventListener('focus', read)
    }
  }, [projectId, refreshKey, doc])

  useEffect(() => {
    const api = getDesktopBridge()?.nativeCanvas
    if (!api?.connectionStatus) return
    let mounted = true
    // Read installation metadata only. Full model discovery belongs to the chosen client.
    for (const agent of NATIVE_CANVAS_AGENTS) {
      void api.connectionStatus(agent, false).then(status => {
        if (mounted) setInstallations(old => ({ ...old, [agent]: status }))
      }).catch(() => {
        if (mounted) setInstallations(old => ({ ...old, [agent]: undefined }))
      })
    }
    return () => { mounted = false }
  }, [refreshKey])

  useEffect(() => {
    const host = doc.defaultView
    const api = getDesktopBridge()?.nativeCanvas
    let mounted = true
    let reading = false
    const read = async () => {
      if (reading) return
      reading = true
      try {
        if (!api?.usage) throw new Error('无法读取助手运行状态，请刷新或重新打开桌面端。')
        const rows = await api.usage()
        if (mounted) setActivity({ projectId, rows, error: '' })
      } catch (e) {
        if (mounted) setActivity({ projectId, rows: [], error: messageOf(e) })
      } finally { reading = false }
    }
    void read()
    const timer = host?.setInterval(() => { if (!doc.hidden) void read() }, 2000)
    return () => {
      mounted = false
      if (timer !== undefined) host?.clearInterval(timer)
    }
  }, [projectId, refreshKey, doc])

  return {
    apis: apis?.projectId === projectId ? apis : null,
    activity: activity?.projectId === projectId ? activity : null,
    installations,
  }
}
