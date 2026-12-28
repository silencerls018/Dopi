import { getUiTextLocale } from '../../../../electron/i18n/uiText'
import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { activityText } from '../agent/canvasActivityText'
import React from 'react'
import { CANVAS_FILE_PREFIX, isCanvasArchiveName, isCanvasDeliveryFileName, type PendingAssistantFile } from '../../../../electron/shared/assistantFiles'
import { getDesktopBridge } from '../../../desktop/bridge'
import { WorkbenchButton } from '../../../design/workbenchActions'
import { updateRoleConversationMessages } from '../../ai/conversationPersistence'
import { recordSavedCanvasFile } from '../agent/canvasPendingFiles'
import { CanvasAssistantFile } from './CanvasAssistantFile'

type State = { status: 'checking' | 'pending' | 'saving' | 'expired' }
  | { status: 'error'; message: string } | { status: 'saved'; fileName: string }

export function CanvasPendingFile({ file, reason, roleId, threadId, messageId }: {
  file: PendingAssistantFile; reason?: string; roleId: string; threadId: string; messageId: string
}) {
  const { projectId, canvasId, id, fileName, expiresAt, bytes } = file
  const [state, setState] = React.useState<State>({ status: 'checking' })
  const running = React.useRef(false)
  const request = React.useCallback(async (action: 'check' | 'save') => {
    if (running.current) return
    running.current = true
    setState({ status: action === 'save' ? 'saving' : 'checking' })
    try {
      const result = await getDesktopBridge()?.workspace?.pendingAssistantFile?.({ projectId, canvasId, threadId, id, fileName, action })
      if (!result) return setState({ status: 'error', message: chatText('请在新版 Dopi 桌面端保存草稿。', 'Save this draft in the latest Dopi desktop app.') })
      if (result.status === 'saved') {
        if (result.bytes !== bytes || !(isCanvasArchiveName(fileName) ? isCanvasArchiveName(result.fileName, true)
          : isCanvasDeliveryFileName(result.fileName, true))) {
          return setState({ status: 'error', message: chatText('无法核实保存结果，请重新检查。', 'Save not confirmed. Check again.') })
        }
        // A delayed response belongs to the original role and thread, even after switching.
        updateRoleConversationMessages('generation', roleId, threadId, messages => recordSavedCanvasFile(messages,
          messageId, { projectId, canvasId, id, fileName, bytes, expiresAt }, result), projectId)
      }
      setState(result.status === 'pending' && Date.now() >= expiresAt ? { status: 'expired' } : result)
    } catch {
      setState({ status: 'error', message: chatText('暂时无法确认草稿状态，请重新检查。', 'Draft status unavailable. Check again.') })
    } finally {
      running.current = false
    }
  }, [projectId, canvasId, threadId, roleId, messageId, id, fileName, bytes, expiresAt])

  React.useEffect(() => { void request('check') }, [request])
  React.useEffect(() => {
    if (state.status !== 'pending') return
    const timer = window.setTimeout(() => void request('check'), Math.max(0, expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [state.status, expiresAt, request])

  if (state.status === 'saved') return <CanvasAssistantFile projectId={projectId} path={CANVAS_FILE_PREFIX + state.fileName} />
  const busy = state.status === 'checking' || state.status === 'saving'
  return <section className="canvas-chat__notice canvas-chat__draft-file" aria-label={chatText('临时文件草稿', 'Temporary file draft')} aria-live="polite">
    <div className="min-w-0">
      <strong>{fileName}</strong>
      {reason && state.status === 'pending' && <p>{activityText(reason)}</p>}
      {state.status === 'expired' ? <p>{chatText('临时草稿已失效，请重新生成文件。', 'Temporary draft expired. Generate the file again.')}</p>
        : state.status === 'error' ? <p role="alert">{state.message}</p>
        : state.status === 'checking' ? <p>{chatText('正在检查临时草稿…', 'Checking temporary draft…')}</p>
        : <p>{chatText('临时草稿最多保留到 {1}，退出 Dopi 后失效。', 'Draft expires at {1} or when you quit Dopi, whichever comes first.', new Date(expiresAt).toLocaleTimeString(getUiTextLocale()))}</p>}
    </div>
    {state.status !== 'expired' && <WorkbenchButton disabled={busy}
      onClick={() => void request(state.status === 'error' ? 'check' : 'save')}>
      {state.status === 'saving' ? chatText('正在保存…', 'Saving…') : state.status === 'error' ? chatText('重新检查', 'Check again') : chatText('保存到项目', 'Save to project')}
    </WorkbenchButton>}
  </section>
}
