import { getActiveWorkbenchProjectId } from '../../project/workbenchProjectSession';
import { getActiveProjectCanvasIdentity } from '../../project/projectCanvasIdentity';
import { useGenerationCanvasStore } from '../store/generationCanvasStore';
import type { GenerationCanvasNode } from '../model/generationCanvasTypes';
import type { LibtvVideoJob } from '../../../../electron/catalog/libtvVideoContract';
import { getNodeSize } from '../model/generationNodeKinds';

export function libtvVideoSource(node: GenerationCanvasNode): string {
  const url = node.result?.providerUrl || node.result?.url || '';
  const libtv = node.result?.provenance?.provider === 'libtv-live' || node.meta?.vendorKey === 'libtv-live' || node.meta?.vendor === 'libtv-live' || /^https:\/\/[^/]*liblib\.(art|cloud)\//i.test(url);
  return node.result?.type === 'video' && libtv && /^https:\/\//i.test(url) ? url : '';
}

export function addLibtvVideoResult(job: LibtvVideoJob, sourceId: string, canvasId: string | undefined, title: string): boolean {
  if (job.state !== 'success' || !job.url?.startsWith('oxlyc-local://')) return false;
  if (getActiveWorkbenchProjectId() !== job.projectId || getActiveProjectCanvasIdentity()?.id !== canvasId) return false;
  const store = useGenerationCanvasStore.getState();
  const existing = store.nodes.find(node => node.meta?.libtvVideoResultJobId === job.requestId);
  if (existing) { store.selectNode(existing.id); return true; }
  const source = store.nodes.find(node => node.id === sourceId);
  if (!source) return false;
  const node = store.addNode({ kind: 'video', title, categoryId: source.categoryId,
    position: { x: source.position.x + getNodeSize(source).width + 64, y: source.position.y },
    meta: { vendorKey: 'libtv-live', libtvVideoResultJobId: job.requestId },
  });
  store.updateNode(node.id, { status: 'success', result: { id: job.requestId, type: 'video', url: job.url, providerUrl: job.providerUrl,
    createdAt: Date.now(), provenance: { provider: 'libtv-live', modelKey: job.model || `video-${job.action}`, timestamp: job.startedAt,
      params: { action: job.action, sourceUrl: job.sourceUrl, canvasUuid: job.canvasUuid, nodeId: job.nodeId } } } });
  store.selectNode(node.id);
  return true;
}
