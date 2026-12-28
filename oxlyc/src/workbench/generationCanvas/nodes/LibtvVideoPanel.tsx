import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { getDesktopBridge } from '../../../desktop/bridge';
import { getActiveWorkbenchProjectId } from '../../project/workbenchProjectSession';
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity';
import { useGenerationCanvasStore } from '../store/generationCanvasStore';
import type { GenerationCanvasNode } from '../model/generationCanvasTypes';
import type { LibtvVideoAction, LibtvVideoJob, LibtvVideoModels } from '../../../../electron/catalog/libtvVideoContract';
import { addLibtvVideoResult, libtvVideoSource } from './libtvVideoResult';
import './libtvVideoPanel.css';

export default function LibtvVideoPanel({ node, onClose }: { node: GenerationCanvasNode; onClose: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const label = (key: string) => t(`generationCommon.libtvVideo.${key}`);
  const bridge = getDesktopBridge()?.libtv?.video;
  const [action, setAction] = React.useState<LibtvVideoAction>('hd');
  const [model, setModel] = React.useState('');
  const [models, setModels] = React.useState<LibtvVideoModels | null>(null);
  const [modelError, setModelError] = React.useState('');
  const [error, setError] = React.useState('');
  const [job, setJob] = React.useState<LibtvVideoJob | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [requestId, setRequestId] = React.useState(String(node.meta?.libtvVideoJobId || ''));
  const identity = React.useRef({ projectId: getActiveWorkbenchProjectId() || '', canvasId: getActiveProjectCanvasIdentity()?.id });
  const alive = React.useRef(true);
  const submitting = React.useRef(false);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  React.useEffect(() => {
    if (!bridge) return;
    void bridge.models().then(value => { if (alive.current) setModels(value); }).catch((e: unknown) => { if (alive.current) setModelError(String(e)); });
  }, [bridge]);
  React.useEffect(() => {
    if (!bridge || !requestId) return;
    let canceled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const value = await bridge.get({ requestId, projectId: identity.current.projectId });
        if (canceled) return;
        setJob(value);
        if (value.state === 'running' || (value.state === 'success' && !value.url && !value.error)) timer = setTimeout(() => void poll(), 2000);
      } catch (e) { if (!canceled) setError(String(e)); }
    };
    void poll();
    return () => { canceled = true; clearTimeout(timer); };
  }, [bridge, requestId]);
  const start = async () => {
    if (!bridge || submitting.current) return;
    if (identity.current.projectId !== getActiveWorkbenchProjectId() || identity.current.canvasId !== getActiveProjectCanvasIdentity()?.id) { setError(label('projectChanged')); return; }
    submitting.current = true;
    setBusy(true); setError('');
    const id = crypto.randomUUID();
    // Save the ID before IPC. A lost reply is recovered with get, never a second paid request.
    const store = useGenerationCanvasStore.getState();
    const current = store.nodes.find(row => row.id === node.id);
    if (!current) { setBusy(false); submitting.current = false; return; }
    store.updateNode(node.id, { meta: { ...current.meta, libtvVideoJobId: id } });
    try {
      const value = await bridge.start({ requestId: id, projectId: identity.current.projectId, sourceUrl: libtvVideoSource(node), action, ...(action === 'hd' && model ? { model } : {}) });
      if (alive.current) { setJob(value); setRequestId(id); }
    } catch (e) { if (alive.current) { setError(String(e)); setRequestId(id); } }
    finally { submitting.current = false; if (alive.current) setBusy(false); }
  };
  const retrieve = async () => {
    if (!bridge || !requestId || busy) return;
    setBusy(true); setError('');
    try {
      const value = await bridge.get({ requestId, projectId: identity.current.projectId });
      if (!alive.current) return;
      setJob(value);
      if (value.state === 'success' && value.url) {
        if (addLibtvVideoResult(value, node.id, identity.current.canvasId, `${node.title} · ${label(value.action)}`)) onClose();
        else setError(label('projectChanged'));
      }
    } catch (e) { if (alive.current) setError(String(e)); }
    finally { if (alive.current) setBusy(false); }
  };
  return createPortal(<div className="libtv-video-backdrop" onPointerDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
    <section className="libtv-video-panel" role="dialog" aria-modal="true" aria-label={label('title')}>
      <header><strong>{label('title')}</strong><button type="button" onClick={onClose} aria-label={label('close')}>×</button></header>
      <p>{node.title}</p>
      <p className="libtv-video-hint">{label('hint')}</p>
      {!requestId ? <>
        <label>{label('action')}<select aria-label={label('action')} value={action} onChange={e => setAction(e.target.value as LibtvVideoAction)} disabled={busy}>
          <option value="hd">{label('hd')}</option><option value="final">{label('final')}</option>
        </select></label>
        {action === 'hd' ? <label>{label('model')}<select aria-label={label('model')} value={model} onChange={e => setModel(e.target.value)} disabled={busy || !models}>
          <option value="">{label('defaultModel')}</option>{models?.models.map(row => <option key={row.modelKey} value={row.modelName}>{row.modelName}</option>)}
        </select></label> : <p>{label('finalHint')}</p>}
        {action === 'hd' && modelError ? <p role="alert">{modelError}</p> : null}
        <button type="button" className="libtv-video-primary" onClick={() => void start()} disabled={busy || !bridge || (action === 'hd' && !models)}>{label(busy ? 'submitting' : 'run')}</button>
      </> : <>
        <p role="status">{job ? label(job.state) : label('checking')}</p>
        {job?.error ? <p role="alert">{job.error}</p> : null}
        <button type="button" className="libtv-video-primary" disabled={busy || job?.state === 'running'} onClick={() => void retrieve()}>{label('retrieve')}</button>
        {job && job.state !== 'running' ? <button type="button" disabled={busy} onClick={() => { setRequestId(''); setJob(null); setError(''); }}>{label('another')}</button> : null}
      </>}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  </div>, document.body);
}
