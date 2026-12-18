import React from 'react'

/** The library can live in a secondary window. Always focus elements from its own document. */
export function useDramaWorkspaceFocus({ content, sceneTrigger, workspaceDocument, panel, inspecting,
  original, showReport, reportingFromInspector, restoreFocus, setRestoreFocus }: {
  content: React.RefObject<HTMLDivElement | null>
  sceneTrigger: React.MutableRefObject<HTMLElement | null>
  workspaceDocument: Document
  panel: string | null
  inspecting: boolean
  original: boolean
  showReport: boolean
  reportingFromInspector: boolean
  restoreFocus: string
  setRestoreFocus: (id: string) => void
}) {
  React.useLayoutEffect(() => {
    const root = content.current
    const viewWindow = workspaceDocument.defaultView
    if (!root || !viewWindow) return
    const current = root.querySelector<HTMLElement>(
      panel && !reportingFromInspector ? '.drama-shade' : original ? '.drama-original' : showReport ? '.drama-report-layer' : '.drama-top',
    )
    if (!(panel || original || showReport) || !current) return
    const previous = workspaceDocument.activeElement instanceof viewWindow.HTMLElement ? workspaceDocument.activeElement : null
    const siblings = [...root.children].filter(
      (child): child is HTMLElement => child instanceof viewWindow.HTMLElement && child !== current,
    )
    siblings.forEach((child) => {
      child.inert = true
    })
    const returning = inspecting && !showReport && sceneTrigger.current
    const versions = panel === 'versions' && !showReport && current.querySelector<HTMLElement>('.inspector-history')
    if (returning && current.contains(returning)) returning.focus({ preventScroll: true })
    else if (versions) {
      versions.focus({ preventScroll: true })
      versions.scrollIntoView({ block: 'start', inline: 'nearest' })
    }
    else current.querySelector<HTMLElement>(panel === 'add' ? '[data-upload-image]' : inspecting ? '[aria-label="关闭资产详情"]' :
      'button:not(:disabled), input:not(:disabled), [tabindex="0"]')?.focus({ preventScroll: true })
    if (!showReport) sceneTrigger.current = null
    return () => {
      siblings.forEach((child) => {
        child.inert = false
      })
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [panel, inspecting, original, showReport, reportingFromInspector, workspaceDocument, content, sceneTrigger])
  React.useLayoutEffect(() => {
    if (!restoreFocus || showReport || panel) return
    const card = workspaceDocument.getElementById('drama-card-' + restoreFocus)
    card?.scrollIntoView({ block: 'center', inline: 'center' })
    card?.querySelector<HTMLButtonElement>('.drama-name')?.focus({ preventScroll: true })
    setRestoreFocus('')
  }, [restoreFocus, showReport, panel, workspaceDocument, setRestoreFocus])
}
