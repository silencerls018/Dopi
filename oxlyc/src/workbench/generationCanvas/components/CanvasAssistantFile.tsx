import { chatText } from '../../../../electron/shared/canvasChatCopy'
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
      setError(chatText('请在新版 Dopi 桌面端打开此文件。', 'Open this file in the latest Dopi desktop app.'))
      return
    }
    try {
      const result = await workspace.assistantFile({ projectId, path, action })
      if (!result.ok) setError(chatText('找不到文件，请确认它仍在项目文件夹中。', 'File not found. Check that it’s still in the project folder.'))
    } catch {
      setError(action === 'open' ? chatText('无法打开文件，请在文件夹中查看。', 'Can’t open this file. Check it in the folder.') : chatText('无法显示文件，请确认它仍在项目文件夹中。', 'Can’t show this file. Check that it’s still in the project folder.'))
    }
  }
  return <span className="canvas-chat__file">
    <span className="canvas-chat__file-actions">
      <button type="button" className="canvas-chat__file-open" title={path} aria-label={chatText('打开文件：{1}', 'Open file: {1}', name)}
        onClick={() => void activate('open')}>
        <IconFileText size={15} aria-hidden="true" /><span>{name}</span>
      </button>
      <button type="button" title={chatText('在文件夹中显示', 'Show in folder')} aria-label={chatText('在文件夹中显示：{1}', 'Show in folder: {1}', name)}
        onClick={() => void activate('reveal')}>
        <IconFolderOpen size={15} aria-hidden="true" />
      </button>
    </span>
    {error && <span className="canvas-chat__error" role="alert">{error}</span>}
  </span>
}
