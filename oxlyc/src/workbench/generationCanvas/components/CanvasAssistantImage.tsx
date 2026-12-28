import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { useEffect, useState } from 'react'
import { getDesktopBridge } from '../../../desktop/bridge'
import { CanvasAssistantFile } from './CanvasAssistantFile'

export function CanvasAssistantImage({ projectId, path, alt, linked }: {
  projectId: string; path: string; alt: string; linked: boolean
}) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    const resolve = async () => {
      try {
        const result = await getDesktopBridge()?.workspace?.assistantFile?.({ projectId, path, action: 'preview' })
        if (!current) return
        if (result?.ok && result.url) setUrl(result.url)
        else setFailed(true)
      } catch {
        if (current) setFailed(true)
      }
    }
    void resolve()
    return () => { current = false }
  }, [projectId, path, attempt])
  const label = alt || path.split(/[\\/]/).pop() || chatText('图片', 'Image')
  if (failed) return <span className="canvas-chat__image-fallback">
    <span>{label}{chatText(' · 图片预览不可用', ' · Image preview unavailable')}</span>
    {!linked && <><button type="button" onClick={() => { setUrl(undefined); setFailed(false); setAttempt(n => n + 1) }}>{chatText('重试预览', 'Retry preview')}</button>
      <CanvasAssistantFile projectId={projectId} path={path} /></>}
  </span>
  return url ? <img className="canvas-chat__inline-image" src={url} alt={label} loading="lazy" decoding="async" onError={() => setFailed(true)} />
    : <span className="canvas-chat__image-loading">{label}{chatText(' · 正在加载图片…', ' · Loading image…')}</span>
}
