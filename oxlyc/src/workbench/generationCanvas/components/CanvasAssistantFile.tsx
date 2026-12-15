import { useState } from 'react'
import { IconFileText, IconFolderOpen } from '@tabler/icons-react'
import { getDesktopBridge } from '../../../desktop/bridge'

export function CanvasAssistantFile({ projectId, path }: { projectId: string; path: string }) {
  const name = path.split(/[\\/]/).pop() || path
  const [error, setError] = useState('')
  async function activate(action: 'open' | 'reveal') {
    setError('')
    const workspace = getDesktopBridge()?.workspace
    if (!workspace?.assistantFile) {
      setError('请在新版 Dopi 桌面端打开此文件。')
      return
    }
    try {
      const result = await workspace.assistantFile({ projectId, path, action })
      if (!result.ok) setError('找不到文件，请确认它仍在项目文件夹中。')
    } catch {
      setError(action === 'open' ? '无法打开文件，请在文件夹中查看。' : '无法显示文件，请确认它仍在项目文件夹中。')
    }
  }
  return <span className="canvas-chat__file">
    <span className="canvas-chat__file-actions">
      <button type="button" className="canvas-chat__file-open" title={path} aria-label={`打开文件：${name}`}
        onClick={() => void activate('open')}>
        <IconFileText size={15} aria-hidden="true" /><span>{name}</span>
      </button>
      <button type="button" title="在文件夹中显示" aria-label={`在文件夹中显示：${name}`}
        onClick={() => void activate('reveal')}>
        <IconFolderOpen size={15} aria-hidden="true" />
      </button>
    </span>
    {error && <span className="canvas-chat__error" role="alert">{error}</span>}
  </span>
}
