import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconDownload, IconFolderOpen, IconUpload, IconX } from '@tabler/icons-react'
import type { WorkflowBridge, WorkflowScope, WorkflowSnapshot } from '../../../../../electron/comfyui/workflowContract'

export default function ComfyuiPersonalLibrary({ bridge, scope, onClose, onUpdate }: {
  bridge: WorkflowBridge; scope: WorkflowScope; onClose: () => void; onUpdate: (value: WorkflowSnapshot) => void
}) {
  useTranslation()
  const [library, setLibrary] = useState<Awaited<ReturnType<WorkflowBridge['personalLibrary']>>>()
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const host = useRef<HTMLDivElement>(null)
  const refresh = useCallback(async () => setLibrary(await bridge.personalLibrary(scope)), [bridge, scope])
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    host.current?.focus()
    void refresh().catch(reason => setError((reason as Error).message))
    const focus = () => { void refresh().catch(() => {}) }
    window.addEventListener('focus', focus)
    return () => { window.removeEventListener('focus', focus); before?.focus() }
  }, [refresh])
  const action = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { await fn() } catch (reason) { setError((reason as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')) }
    finally { setBusy(false) }
  }
  return createPortal(<div className="comfyui-setup-backdrop" onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <div className="comfyui-setup comfyui-personal-library" role="dialog" aria-modal="true" aria-label={uiText('myWorkflows')} tabIndex={-1} ref={host} onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && !busy) onClose()
      if (event.key === 'Tab') {
        const items = [...(host.current?.querySelectorAll<HTMLElement>('button:not(:disabled),summary') || [])]
        const first = items[0], last = items.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === host.current)) { event.preventDefault(); first?.focus() }
      }
    }}>
      <header className="comfyui-setup__header"><div><strong>{uiText('myWorkflows')}{library ? `· ${library.files.length}` : ''}</strong><p>{uiText('sharedAcrossProjectsAndRetainedWhenSwitchingEnvironments')}</p></div>
        <button type="button" aria-label={uiText('closeMyWorkflows')} disabled={busy} onClick={onClose}><IconX size={19} /></button></header>
      <div className="comfyui-setup__body">
        <div className="comfyui-setup__row">
          <button type="button" disabled={busy} onClick={() => void action(async () => {
            const result = await bridge.import(scope); onUpdate(result); await refresh()
            if (result.importedFiles?.length) setNotice(`已导入 ${result.importedFiles.length} 个工作流。${result.importedFiles.length === 1 ? '已载入当前节点。' : '点击“使用”载入当前节点。'}`)
          })}><IconUpload size={16} />{uiText('importWorkflow')}</button>
          <button type="button" disabled={busy} onClick={() => void action(() => bridge.revealPersonalLibrary(scope))}><IconFolderOpen size={16} />{uiText('openFolder')}</button>
        </div>
        <p>{uiText('editItInTheCurrentNodeAfterSelecting')}</p>
        {!library ? <p role="status">{uiText('loadingWorkflows')}</p> : !library.files.length ? <p>{uiText('noPersonalWorkflowsYetYouCanImportMultiple')}</p> :
          <ul className="comfyui-personal-library__list">{library.files.map(file => <li key={file.name}>
            <span title={file.name}>{file.name.replace(/\.json$/i, '')}</span>
            <button type="button" disabled={busy} onClick={() => void action(async () => { onUpdate(await bridge.usePersonalWorkflow(scope, file.name)); onClose() })}>{uiText('use')}</button>
            <button type="button" aria-label={uiText('download', { value1: file.name })} title={uiText('downloadWorkflowJson')} disabled={busy} onClick={() => void action(async () => {
              setNotice(await bridge.exportPersonalWorkflow(scope, file.name) ? '工作流已下载到所选位置。' : '已取消下载。')
            })}><IconDownload size={16} /></button>
          </li>)}</ul>}
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert" className="comfyui-setup__error">{error}</p>}
        {library && <details className="comfyui-setup__advanced"><summary>{uiText('personalLibraryLocation')}</summary><p className="comfyui-setup__path">{library.directory}</p></details>}
      </div>
    </div>
  </div>, document.body)
}
