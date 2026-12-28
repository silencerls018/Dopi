import { assetText } from './assetText'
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
      notify(assetText('请重新打开更新后的桌面端，再整理原图。'))
      return
    }
    const files = listNamedImageFiles(doc, projectId)
    if (!files.length) {
      notify(assetText('当前资产库还没有可整理的本地原图。'))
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
      const summary = assetText('「全剧资产原图」已整理 {0} 张。', paths.size)
        + (failures ? assetText('有 {0} 项未能整理。', failures) + firstError : '')
      const first = paths.values().next().value
      if (first) {
        try {
          if (!(await bridge.workspace.revealFile({ projectId, relativePath: first })).ok) throw new Error()
        } catch {
          notify(summary + assetText(' 可在项目文件夹中查看。'))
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
    title={assetText('按资产名和版本整理定稿图、暂用图和候选图，并打开项目里的「全剧资产原图」文件夹')}>
    {busy ? assetText('正在整理原图…') : assetText('整理全部原图')}
  </button>
}
