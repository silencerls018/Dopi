import { createContext, useContext } from 'react'

export const DramaDocument = createContext<Document | undefined>(undefined)
export const useDramaDocument = () => useContext(DramaDocument) ?? document

/** The popup hosts the DOM. React and the live project stores stay in the canvas renderer. */
export function prepareDramaPopup(popup: Window) {
  const target = popup.document
  target.title = '全剧资产库'
  const base = target.createElement('base')
  base.href = document.baseURI
  target.head.append(base)
  const syncStyles = () => {
    target.head.querySelectorAll('[data-library-style]').forEach(node => node.remove())
    for (const source of document.head.querySelectorAll('style,link[rel="stylesheet"]')) {
      const copy = source.cloneNode(true) as HTMLElement
      copy.dataset.libraryStyle = ''
      target.head.append(copy)
    }
  }
  const syncTheme = () => {
    for (const name of ['class', 'style', 'lang', 'dir', 'data-theme', 'data-mantine-color-scheme']) {
      const value = document.documentElement.getAttribute(name)
      if (value === null) target.documentElement.removeAttribute(name)
      else target.documentElement.setAttribute(name, value)
    }
  }
  syncStyles()
  syncTheme()
  const styles = new MutationObserver(syncStyles)
  styles.observe(document.head, { subtree: true, childList: true, characterData: true, attributes: true })
  const theme = new MutationObserver(syncTheme)
  theme.observe(document.documentElement, { attributes: true })
  return () => { styles.disconnect(); theme.disconnect() }
}
