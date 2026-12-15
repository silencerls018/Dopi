import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IconPlayerPlay, IconSchema, IconSettings, IconUpload, IconDownload, IconRefresh, IconExternalLink, IconSquare, IconFolderOpen } from '@tabler/icons-react'
import { getDesktopBridge } from '../../../../desktop/bridge'
import type { WorkflowScope, WorkflowSnapshot } from '../../../../../electron/comfyui/workflowContract'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { applyWorkflowResults } from './workflowResults'
import { workflowRunFeedback } from './workflowRunFeedback'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import './comfyuiNode.css'
import ComfyuiSetupDialog from './ComfyuiSetupDialog'
import ComfyuiPersonalLibrary from './ComfyuiPersonalLibrary'

const states = { submitting: '正在提交', queued: '排队中', running: '正在运行', completed: '已完成', failed: '运行失败', cancelled: '已取消', recoverable: '状态待确认', not_found: '未找到旧任务回执' }
export default function ComfyuiNodeBody({ node, selected, readOnly }: { node: GenerationCanvasNode; selected: boolean; readOnly?: boolean }) {
  useTranslation()
  const [personalLibrary, setPersonalLibrary] = useState(false)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const scope = useMemo<WorkflowScope>(() => ({ projectId, canvasId, nodeId: node.id }), [projectId, canvasId, node.id])
  const bridge = getDesktopBridge()?.comfyuiWorkflow
  const sourceRef = node.meta?.comfyuiDraftRef as WorkflowScope | undefined
  const sourceKey = sourceRef ? JSON.stringify(sourceRef) : ''
  const [document, setDocument] = useState<WorkflowSnapshot | null>(null)
  const [address, setAddress] = useState('http://127.0.0.1:18188')
  const [settings, setSettings] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [connection, setConnection] = useState('')
  const [setup, setSetup] = useState(false)
  const [afterSetup, setAfterSetup] = useState<'open' | null>(null)
  const acting = useRef(false)
  const host = useRef<HTMLDivElement>(null)
  const accept = useCallback((value: WorkflowSnapshot) => {
    const active = useProjectCanvasStore.getState()
    if (active.projectId !== scope.projectId || active.activeCanvasId !== scope.canvasId) return
    setDocument(current => current?.revision === value.revision && current.editorOpen === value.editorOpen && JSON.stringify(current.service) === JSON.stringify(value.service) ? current : value)
    const state = useGenerationCanvasStore.getState(), current = state.nodes.find(item => item.id === scope.nodeId)
    if (current && value.graph && JSON.stringify(current.meta?.comfyuiDraftRef) !== JSON.stringify(scope))
      state.updateNode(current.id, { meta: { ...current.meta, comfyuiDraftRef: scope } })
    applyWorkflowResults(scope, value)
  }, [scope])
  const hasDocument = Boolean(document)
  useEffect(() => {
    if (!selected || readOnly || !bridge || !hasDocument) return
    // Include fresh nodes; resolve the remembered service without a disk scan or backend restart.
    const timer = setTimeout(() => {
      const stage = host.current?.closest('.generation-canvas-v2__stage')
      if (globalThis.document.hidden || stage?.matches('[data-panning], [data-space-pan], [data-viewport-moving="true"], [data-dragging="true"]')) return
      void bridge.warm(scope).catch(() => {})
    }, 100)
    return () => clearTimeout(timer)
  }, [selected, readOnly, bridge, scope, hasDocument])
  useEffect(() => {
    let alive = true
    if (!bridge || !projectId) return
    const read = async () => {
      try {
        let value = await bridge.read(scope)
        if (!value.graph && sourceKey) {
          const source = JSON.parse(sourceKey) as WorkflowScope
          if (source.nodeId !== scope.nodeId || source.canvasId !== scope.canvasId || source.projectId !== scope.projectId)
            value = await bridge.clone(scope, source)
        }
        if (alive) { accept(value); setAddress(value.baseUrl) }
      } catch (reason) { if (alive) setError((reason as Error).message) }
    }
    void read()
    const off = bridge.onChanged(changed => { if (changed.projectId === projectId && changed.canvasId === canvasId && changed.nodeId === node.id) void read() })
    return () => { alive = false; off() }
  }, [bridge, projectId, canvasId, node.id, scope, accept, sourceKey])
  const hasPending = document?.runs.some(run => ['submitting', 'queued', 'running', 'recoverable'].includes(run.state))
  const activeRun = document?.runs.find(run => ['submitting', 'queued', 'running'].includes(run.state))
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!bridge || (!selected && !document?.editorOpen && !hasPending)) return
    let alive = true
    const timer = setInterval(() => { void bridge.read(scope).then(value => { if (alive) accept(value) }).catch(() => {}) }, 3000)
    return () => { alive = false; clearInterval(timer) }
  }, [bridge, selected, document?.editorOpen, hasPending, scope, accept])
  const act = async (label: string, action: () => Promise<unknown>) => {
    if (acting.current || busy || readOnly) return
    acting.current = true
    setBusy(label); setError(''); setNotice('')
    try {
      const result = await action()
      if (result && typeof result === 'object' && 'runs' in result) accept(result as WorkflowSnapshot)
    } catch (reason) { setError((reason as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')) }
    finally { acting.current = false; setBusy('') }
  }
  const nodes = (document?.graph?.nodes || []) as Array<{ id: string | number; type: string; title?: string }>
  const latest = document?.runs.find(run => ['submitting', 'queued', 'running', 'recoverable'].includes(run.state)) || document?.runs[0]
  const activeTab = document?.editorSession?.tabs.find(tab => tab.path === document.editorSession?.activePath)
  const useService = async (baseUrl: string) => {
    const result = await bridge!.connect(scope, baseUrl)
    setAddress(baseUrl); setConnection(`已连接 · v${result.version} · ${result.nodeCount} 个节点`)
    accept(await bridge!.read(scope))
    if (afterSetup) accept(await bridge![afterSetup](scope))
    setSetup(false)
  }
  const prepareWorkflow = async (operation: 'open' | 'run') => {
    if (await bridge!.prepare(scope, operation)) {
      const value = await bridge![operation](scope)
      setAddress(value.baseUrl)
      return value
    }
    accept(await bridge!.read(scope))
    setAfterSetup(operation === 'open' ? 'open' : null); setSetup(true)
  }
  const startCurrentService = async () => {
    const value = await bridge!.startService(scope); accept(value); setAddress(value.baseUrl)
    setSetup(false); setNotice('服务已启动，工作流未自动运行。请点击运行。')
  }
  const refreshWorkflow = async () => {
    const value = await bridge!.refresh(scope)
    setNotice(workflowRunFeedback(value)); return value
  }
  const runWorkflow = async () => {
    const previousIds = new Set(document?.runs.map(run => run.id))
    const value = await prepareWorkflow('run')
    if (value) setNotice(workflowRunFeedback(value, previousIds))
    return value
  }
  return <div ref={host} className="comfyui-node" data-comfyui-node={node.id} onDoubleClick={event => {
    event.stopPropagation()
    if (!bridge || readOnly || !document || (event.target as HTMLElement).closest('button,input,select,textarea,a')) return
    void act('正在打开工作流', () => prepareWorkflow('open'))
  }}>
    <div className="comfyui-node__heading"><IconSchema size={20} /><strong>{uiText('comfyui')}</strong><span>{uiText('workflow')}</span>
      <button type="button" aria-label={uiText('connectionSettings')} onClick={() => setSettings(value => !value)} disabled={readOnly}><IconSettings size={16} /></button>
    </div>
    {settings ? <div className="comfyui-node__settings">
      <label>{uiText('comfyuiServiceUrl')}<input aria-label={uiText('comfyuiServiceUrl')} value={address} onChange={event => setAddress(event.target.value)} disabled={readOnly} /></label>
      <button type="button" disabled={Boolean(busy) || !bridge || readOnly} onClick={() => void act('正在连接', async () => {
        const result = await bridge!.connect(scope, address)
        setConnection(`已连接 · v${result.version} · ${result.nodeCount} 个节点`)
        accept(await bridge!.read(scope))
      })}>{uiText('testAndUse')}</button>
      <button type="button" disabled={Boolean(busy) || !bridge || readOnly} onClick={() => { setAfterSetup(null); setSetup(true) }}>{uiText('environmentSettings')}</button>
      <small>{connection || '可复用已有服务；没有环境时可独立安装。'}</small>
    </div> : <div className="comfyui-node__preview">
      {document?.previewUrl ? <img className="comfyui-node__thumbnail" src={document.previewUrl} alt={uiText('preview3', { value1: activeTab?.title || '当前工作流' })} draggable={false} decoding="async" />
        : <div className="comfyui-node__empty"><IconSchema size={48} stroke={1} /><small>{nodes.length ? uiText('doubleClickToViewTheWorkflow') : uiText('doubleClickToCreateAWorkflow')}</small></div>}
      <small className="comfyui-node__caption">{activeTab?.title || '未命名工作流'}{document?.editorSession && document.editorSession.tabs.length > 1 ? uiText('tabs', { value1: document.editorSession.tabs.length }) : ''}</small>
    </div>}
    {document?.service && !document.service.online && <div className="comfyui-node__notice" role="status">
      <span>{document.service.message}</span>
      <button type="button" disabled={Boolean(busy) || readOnly} onClick={() => document.service?.canStart
        ? void act('正在启动服务', startCurrentService) : (setAfterSetup(null), setSetup(true))}>{document.service.canStart ? uiText('startService') : uiText('environmentSettings')}</button>
    </div>}
    <div className="comfyui-node__actions">
      <button type="button" className="comfyui-node__primary" disabled={!bridge || !document || Boolean(busy) || readOnly} onClick={() => void act('正在打开工作流', () => prepareWorkflow('open'))}>
        <IconExternalLink size={15} />{document?.graph ? uiText('openEditor') : uiText('newWorkflow')}
      </button>
      <button type="button" title={activeRun ? uiText('taskSubmittedRunAgainAfterCompletionRefreshOr') : uiText('runLastSelectedTab', { value1: activeTab ? `「${activeTab.title}」` : '当前工作流' })}
        disabled={!bridge || Boolean(busy) || !nodes.length || readOnly || Boolean(activeRun)}
        onClick={() => void act('正在核对并运行工作流', runWorkflow)}>
        <IconPlayerPlay size={15} />{activeRun ? states[activeRun.state] : uiText('run')}
      </button>
      <button type="button" aria-label={uiText('myWorkflows')} title={uiText('myWorkflowsSharedAcrossProjects')} disabled={!bridge || Boolean(busy) || readOnly} onClick={() => setPersonalLibrary(true)}><IconFolderOpen size={15} /></button>
      <button type="button" aria-label={uiText('importWorkflow')} title={uiText('importToMyWorkflowsMultipleSelection')} disabled={!bridge || Boolean(busy) || readOnly} onClick={() => void act('导入工作流', async () => {
        const value = await bridge!.import(scope)
        if (value.importedFiles?.length) { setNotice(`已导入 ${value.importedFiles.length} 个工作流，可在“我的工作流”中查看。`); setPersonalLibrary(true) }
        return value
      })}><IconUpload size={15} /></button>
      <button type="button" aria-label={uiText('exportWorkflow')} title={uiText('downloadCurrentWorkflowJson')} disabled={!bridge || !document?.graph || Boolean(busy) || readOnly} onClick={() => void act('导出工作流', async () => {
        setNotice(await bridge!.export(scope) ? '当前工作流已导出到所选位置。' : '已取消导出。')
      })}><IconDownload size={15} /></button>
    </div>
    <div className="comfyui-node__status" role="status">
      <span>{busy || (latest ? `${states[latest.state]}${latest.outputs.length ? ` · ${latest.outputs.length} 个结果` : ''}` : connection || '双击打开工作流')}</span>
      {latest && ['running', 'queued'].includes(latest.state) && <button type="button" aria-label={uiText('cancelThisWorkflowTask')} disabled={Boolean(busy) || readOnly} onClick={() => void act('正在取消', () => bridge!.cancel(scope, latest.id))}><IconSquare size={13} /></button>}
      <button type="button" aria-label={uiText('refreshWorkflowStatus')} title={uiText('refreshTaskStatus')} disabled={!bridge || Boolean(busy)} onClick={() => void act('正在刷新', refreshWorkflow)}><IconRefresh size={14} /></button>
    </div>
    {notice && <div className="comfyui-node__notice" role="status">{notice}</div>}
    {(error || latest?.error) && <div className="comfyui-node__error" role="alert">{error || latest?.error}</div>}
    {setup && bridge && <ComfyuiSetupDialog bridge={bridge} scope={scope} address={address} service={document?.service} onStart={startCurrentService} onUse={useService} onClose={() => setSetup(false)} onImport={async () => {
      const value = await bridge.import(scope); accept(value)
      if (value.importedFiles?.length) { setSetup(false); setPersonalLibrary(true) }
    }} />}
    {personalLibrary && bridge && <ComfyuiPersonalLibrary bridge={bridge} scope={scope} onClose={() => setPersonalLibrary(false)} onUpdate={accept} />}
  </div>
}
