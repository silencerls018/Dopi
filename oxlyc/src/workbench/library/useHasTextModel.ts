import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { listWorkbenchModelCatalogModels } from '../api/modelCatalogApi'

/**
 * 「文本模型是否已接入」——库页状态条 / 空库提示行的单一数据源。
 * null = 未知（查询中），不渲染告警（避免闪条）；查询失败同样不报警，
 * 状态条只在确证缺失时出现。Web 端无模型目录，视为已接入（不吓人）。
 */
export function useHasTextModel(settingsOpened: boolean): boolean | null {
  const [hasTextModel, setHasTextModel] = React.useState<boolean | null>(null)
  React.useEffect(() => {
    let revision = 0
    const refresh = () => {
      const current = ++revision
      queueMicrotask(async () => {
        if (current !== revision) return
        let available = true
        if (getDesktopBridge()) {
          try {
            const models = await listWorkbenchModelCatalogModels({ kind: 'text', enabled: true })
            available = models.length > 0
          } catch {
            // Only warn on a confirmed empty catalog.
          }
        }
        if (current === revision) setHasTextModel(available)
      })
    }
    // Initial mount and settings close share one refresh. Catalog edits also notify while open.
    if (!settingsOpened) refresh()
    window.addEventListener('oxlyc-model-catalog-changed', refresh)
    return () => {
      revision++
      window.removeEventListener('oxlyc-model-catalog-changed', refresh)
    }
  }, [settingsOpened])
  return hasTextModel
}
