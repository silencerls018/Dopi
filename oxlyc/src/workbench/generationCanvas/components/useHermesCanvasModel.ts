import React from 'react'
import { useCanvasModelRefresh } from './useCanvasModelRefresh'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { TextApiDefault, TextApiSelection } from '../../../../electron/catalog/textApiSelectionContract'

export function effectiveHermesCanvasModel(data?: TextApiSelection | null) {
  const choice: TextApiDefault | undefined = data?.effective ? { ...data.effective, reasoningEffort: data.reasoning?.selected || 'default' } : undefined
  const ready = !!choice && !!(data?.reasoning?.managedByAccount || data?.reasoning?.options.includes(choice.reasoningEffort || 'default'))
  return { choice, ready }
}

export function useHermesCanvasModel(enabled: boolean, preferred?: TextApiDefault, autoRefresh = false) {
  const key = JSON.stringify(preferred || null)
  const [state, setState] = React.useState<{ key: string; data: TextApiSelection | null; error: string; checkedAt?: number }>({ key: '', data: null, error: '' })
  const sequence = React.useRef(0)
  const reading = React.useRef(false)
  const invalidate = React.useCallback(() => { ++sequence.current }, [])
  const refresh = React.useCallback(async () => {
    const id = ++sequence.current
    const read = getDesktopBridge()?.roleProfiles?.canvasTextApi
    if (!read) { setState({ key, data: null, error: '当前运行版本尚未提供画布模型选择，请重启更新后的程序。' }); return }
    reading.current = true
    try {
      const data = await read(JSON.parse(key) || undefined)
      if (sequence.current === id) setState({ key, data, error: '', checkedAt: Date.now() })
    } catch (error) {
      if (sequence.current === id) setState({ key, data: null, error: error instanceof Error ? error.message : String(error), checkedAt: Date.now() })
    } finally { if (sequence.current === id) reading.current = false }
  }, [key])
  React.useEffect(() => {
    if (!enabled) return
    const reload = () => { void refresh() }
    reload()
    window.addEventListener('oxlyc-model-catalog-changed', reload)
    return () => { invalidate(); window.removeEventListener('oxlyc-model-catalog-changed', reload) }
  }, [enabled, refresh, invalidate])
  const current = state.key === key
  const refreshIfIdle = React.useCallback(() => { if (!reading.current) void refresh() }, [refresh])
  useCanvasModelRefresh(enabled && autoRefresh && current, state.checkedAt, refreshIfIdle)
  const data = current ? state.data : null
  return { data, ...effectiveHermesCanvasModel(data), refresh, loading: enabled && !current, error: current ? state.error : '' }
}
