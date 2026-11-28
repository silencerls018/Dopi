import type { WebContents } from 'electron'

export function projectIdFromUrl(href: string): string {
  try {
    const url = new URL(href)
    const hashQuery = url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?')) : ''
    return (url.searchParams.get('projectId') || new URLSearchParams(hashQuery).get('projectId') || '').trim()
  } catch { return '' }
}

/** Pass null for a project-owned job that survives navigation within its initiating document. */
export function watchCanvasProjectWindow(
  sender: WebContents, projectId: string | null, detach: (reason: 'project-change' | 'document-gone') => void,
) {
  const close = () => detach('document-gone')
  const navigation = (details: Electron.WebContentsDidStartNavigationEventParams) => {
    if (!details.isMainFrame) return
    if (!details.isSameDocument) close()
    else if (projectId !== null && projectIdFromUrl(details.url) !== projectId) detach('project-change')
  }
  sender.on('did-start-navigation', navigation)
  sender.once('render-process-gone', close)
  sender.once('destroyed', close)
  return () => {
    sender.removeListener('did-start-navigation', navigation)
    sender.removeListener('render-process-gone', close)
    sender.removeListener('destroyed', close)
  }
}
