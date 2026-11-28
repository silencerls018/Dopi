import React from 'react'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { TextApiDefault, TextApiSelection } from '../../../../electron/catalog/textApiSelectionContract'

export function useHermesCanvasModel(enabled: boolean, preferred?: TextApiDefault) {
  const key = JSON.stringify(preferred || null)
  const [state, setState] = React.useState<{ key: string; data: TextApiSelection | null; error: string }>({ key: '', data: null, error: '' })
  const sequence = React.useRef(0)
  const invalidate = React.useCallback(() => { ++sequence.current }, [])
  const refresh = React.useCallback(async () => {
    const id = ++sequence.current
    const read = getDesktopBridge()?.roleProfiles?.canvasTextApi
    if (!read) { setState({ key, data: null, error: '当前运行版本尚未提供画布模型选择，请重启更新后的程序。' }); return }
    try {
      const data = await read(JSON.parse(key) || undefined)
      if (sequence.current === id) setState({ key, data, error: '' })
    } catch (error) { if (sequence.current === id) setState({ key, data: null, error: error instanceof Error ? error.message : String(error) }) }
  }, [key])
  React.useEffect(() => {
    if (!enabled) return
    const reload = () => { void refresh() }
    reload()
    window.addEventListener('oxlyc-model-catalog-changed', reload)
    return () => { invalidate(); window.removeEventListener('oxlyc-model-catalog-changed', reload) }
  }, [enabled, refresh, invalidate])
  const current = state.key === key
  const data = current ? state.data : null
  const choice: TextApiDefault | undefined = data?.effective ? { ...data.effective, reasoningEffort: data.reasoning?.selected || 'default' } : undefined
  return { data, choice, refresh, loading: enabled && !current, error: current ? state.error : '',
    ready: !!choice && !!(data?.reasoning?.managedByAccount || data?.reasoning?.options.includes(choice.reasoningEffort || 'default')) }
}
