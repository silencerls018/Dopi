import { useRef, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LibraryDocument } from './librarySession'
import { listNamedImageFiles } from './namedImageFiles'

export function OrganizeDramaImagesButton({ doc, projectId, notify }: {
  doc: LibraryDocument; projectId: string; notify: (message: string) => void
}) {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  async function organize() {
    if (running.current) return
    const bridge = getDesktopBridge()
    if (!bridge?.dramaAssets?.prepareNamedImage || !bridge.workspace?.revealFile) {
      notify('请重新打开更新后的桌面端，再整理原图。')
      return
    }
    const files = listNamedImageFiles(doc, projectId)
    if (!files.length) {
      notify('当前资产库还没有可整理的本地原图。')
      return
    }
    running.current = true
    setBusy(true)
    const paths = new Set<string>()
    let failures = 0
    let firstError = ''
    try {
      for (const { mediaKey, name } of files) {
        try {
          paths.add(await bridge.dramaAssets.prepareNamedImage(projectId, mediaKey, name))
        } catch (error) {
          failures++
          firstError ||= name + '：' + (error instanceof Error ? error.message : String(error))
        }
      }
      const summary = '「全剧资产原图」已整理 ' + paths.size + ' 张。' + (failures ? '有 ' + failures + ' 项未能整理。' + firstError : '')
      const first = paths.values().next().value
      if (first) {
        try {
          if (!(await bridge.workspace.revealFile({ projectId, relativePath: first })).ok) throw new Error()
        } catch {
          notify(summary + ' 可在项目文件夹中查看。')
          return
        }
      }
      notify(summary)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return <button type="button" disabled={busy} onClick={() => void organize()}
    title="按资产名和版本整理定稿图、暂用图和候选图，并打开项目里的「全剧资产原图」文件夹">
    {busy ? '正在整理原图…' : '整理全部原图'}
  </button>
}
