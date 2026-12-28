import { isLegacyNativeTextVendor } from '../../../../electron/shared/legacyNativeTextBridge'
import React from 'react'
import { useCanvasModelRefresh } from './useCanvasModelRefresh'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { TextApiDefault, TextApiSelection } from '../../../../electron/catalog/textApiSelectionContract'

export function effectiveHermesCanvasModel(data?: TextApiSelection | null) {
  const choice: TextApiDefault | undefined = data?.effective ? { ...data.effective, reasoningEffort: data.reasoning?.selected || 'default' } : undefined
  const ready = !!choice && !!(data?.reasoning?.managedByAccount || data?.reasoning?.options.includes(choice.reasoningEffort || 'default'))
  return { choice, ready }
}

export function directCanvasSelection(data: TextApiSelection, preferred?: TextApiDefault) {
  const choices = data.choices.filter(row => !isLegacyNativeTextVendor(row.vendorKey))
  const target = preferred ?? data.effective
  const choice = choices.find(row => row.available && row.modelKey === target?.modelKey && row.vendorKey === target.vendorKey)
  const effective = choice ? { vendorKey: choice.vendorKey, modelKey: choice.modelKey } : null
  return { ...data, choices, effective, reasoning: undefined }
}

export function useHermesCanvasModel(enabled: boolean, preferred?: TextApiDefault, autoRefresh = false, direct = false) {
  const key = JSON.stringify([direct, preferred || null])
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
      const [api, selected] = JSON.parse(key)
      if (api && !getDesktopBridge()?.nativeCanvas?.directApi) throw new Error('请重启更新后的 Dopi 以使用 API 直连。')
      const response = await read(selected || undefined, api)
      const data = api ? directCanvasSelection(response, selected) : response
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
  const model = direct ? { choice: data?.effective || undefined, ready: !!data?.effective } : effectiveHermesCanvasModel(data)
  return { data, ...model,  refresh, loading: enabled && !current, error: current ? state.error : '' }
}
