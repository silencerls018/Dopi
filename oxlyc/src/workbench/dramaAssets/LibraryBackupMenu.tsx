import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { LibraryDocument, LibrarySession } from './librarySession'

type Props = { session: LibrarySession; doc: LibraryDocument | null; notify: (text: string) => void }

export function LibraryBackupMenu({ session, doc, notify }: Props) {
  useTranslation()
  const [busy, setBusy] = React.useState(false)
  const locked = React.useRef(false)
  const backup = async () => {
    if (locked.current) return
    const api = getDesktopBridge()?.dramaAssets
    if (!api?.backup) { notify(flowLabel('当前版本缺少资产库备份服务，请重启更新后的桌面端。')); return }
    locked.current = true
    setBusy(true)
    try {
      const restore = doc === null
      const result = await api.backup(session.projectId, restore)
      if (result.canceled) return
      if (restore) {
        await session.load()
        if (session.snapshot().error) throw new Error(session.snapshot().error)
      }
      notify(restore ? flowLabel('已恢复全剧资产库及图片。') : flowLabel('已导出全剧资产库及图片。'))
    } catch (error) { notify(error instanceof Error ? error.message : String(error)) }
    finally { locked.current = false; setBusy(false) }
  }
  return <button type="button" disabled={busy} onClick={() => void backup()}
    title={doc ? flowLabel('备份资产库，压缩包中的图片按资产和版本命名') : flowLabel('将 .dopi-assets.zip 恢复到当前项目的空资产库')}>
    {busy ? flowLabel('正在处理备份…') : doc ? flowLabel('备份资产库') : flowLabel('从备份恢复')}
  </button>
}
