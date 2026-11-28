import React from 'react'
import { createRoot } from 'react-dom/client'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'

type Session = { open: () => void; close: () => void; dispose: () => void }
const sessions = new Map<string, Session>()

/** Own the studio outside virtualized canvas nodes; closing its window retains the current task. */
function createSession(nodeId: string, render: (host: HTMLElement, close: () => void) => React.ReactNode): Session {
  const host = document.createElement('div')
  const root = createRoot(document.createElement('div'))
  let popup: Window | null = null
  let cleanup: (() => void) | null = null
  let mounted = false
  let disposed = false
  const projectId = useProjectCanvasStore.getState().projectId
  const close = () => popup?.close()
  const open = () => {
    if (popup && !popup.closed) {
      popup.focus()
      return
    }
    cleanup?.()
    const child = window.open('about:blank', 'oxlyc-cthink-' + nodeId, 'popup=yes,width=1440,height=900')
    if (!child) throw new Error('无法打开独立窗口，请重启桌面应用；浏览器中请允许弹出窗口。')
    popup = child
    const target = child.document
    target.title = 'C-Think AI'
    const base = target.createElement('base')
    base.href = document.baseURI
    target.head.append(base)
    const syncStyles = () => {
      target.head.querySelectorAll('[data-cthink-style]').forEach((item) => item.remove())
      document.querySelectorAll('style, link[rel="stylesheet"]').forEach((source) => {
        const copy = source.cloneNode(true) as HTMLElement
        copy.setAttribute('data-cthink-style', '')
        target.head.append(copy)
      })
      target.documentElement.className = document.documentElement.className
      target.documentElement.style.cssText = document.documentElement.style.cssText
    }
    syncStyles()
    const observer = new MutationObserver(syncStyles)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    target.body.style.cssText = 'margin:0;background:#050807;overflow:hidden'
    target.body.append(host)
    const onUnload = () => {
      observer.disconnect()
      // Adopt before Chromium tears down the child document, preserving delegated React listeners.
      document.adoptNode(host)
    }
    child.addEventListener('beforeunload', onUnload)
    cleanup = () => {
      observer.disconnect()
      child.removeEventListener('beforeunload', onUnload)
    }
    if (!mounted) {
      root.render(render(host, close))
      mounted = true
    }
    child.focus()
  }
  const dispose = () => {
    if (disposed) return
    disposed = true
    unsubscribeNodes()
    unsubscribeProject()
    window.removeEventListener('beforeunload', dispose)
    cleanup?.()
    close()
    sessions.delete(nodeId)
    queueMicrotask(() => root.unmount())
  }
  const unsubscribeNodes = useGenerationCanvasStore.subscribe((state) => {
    if (!state.nodes.some((node) => node.id === nodeId)) dispose()
  })
  const unsubscribeProject = useProjectCanvasStore.subscribe((state) => {
    if (state.projectId !== projectId) dispose()
  })
  window.addEventListener('beforeunload', dispose)
  return { open, close, dispose }
}

export function openCThinkWindow(nodeId: string, render: (host: HTMLElement, close: () => void) => React.ReactNode) {
  let session = sessions.get(nodeId)
  if (!session) { session = createSession(nodeId, render); sessions.set(nodeId, session) }
  session.open()
}

export function currentCThinkNodeId(): string | undefined {
  return sessions.keys().next().value
}

export function useCThinkWindow(nodeId: string) {
  const [error, setError] = React.useState('')
  const open = (render: (host: HTMLElement, close: () => void) => React.ReactNode) => {
    try {
      openCThinkWindow(nodeId, render)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }
  return { open, close: () => sessions.get(nodeId)?.close(), dispose: () => sessions.get(nodeId)?.dispose(), error }
}
