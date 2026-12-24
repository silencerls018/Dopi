import React from 'react'
import { getDesktopBridge } from '../../../desktop/bridge'
import { directModels } from './writerTask'

/** Query the read-only choices with connected-only discovery. The settings picker
 * also syncs bot profiles and can start a runtime, unnecessary in this panel. */
export function useWriterModels() {
  const [state, setState] = React.useState({ ...directModels(), loading: true, error: '' })
  React.useEffect(() => {
    let sequence = 0
    const refresh = async () => {
      const id = ++sequence
      try {
        const selection = await getDesktopBridge()?.roleProfiles?.canvasTextApi?.()
        if (id === sequence) setState({ ...directModels(selection), loading: false, error: '' })
      } catch (error) {
        if (id === sequence) setState({ ...directModels(), loading: false, error: String(error) })
      }
    }
    void refresh()
    window.addEventListener('oxlyc-model-catalog-changed', refresh)
    return () => {
      sequence++
      window.removeEventListener('oxlyc-model-catalog-changed', refresh)
    }
  }, [])
  return state
}
