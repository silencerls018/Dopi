import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { localAssetUrl, stableAssetId } from '../assets/assetPaths';
import type { WorkflowOutput, WorkflowScope } from './workflowContract';
import { broadcastAssetsUpdated } from '../assets/assetEvents';
import { mediaFolder, organizeMedia, resolveMediaPath, usesMediaLayout } from '../assets/managedMedia';
import { readWorkspaceManifest } from '../workspace/workspaceManifest';
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths';

type OutputPlacement = { title: string; scene: string };
type SavedCanvas = { id: string; name?: string; snapshot?: { nodes?: Array<{ id: string; title: string }> } };

export function workflowOutputPlacement(root: string, scope: WorkflowScope, fallback: string): OutputPlacement | undefined {
  if (!usesMediaLayout(root)) return;
  const payload = readWorkspaceManifest(root)?.payload as { generationCanvases?: SavedCanvas[] } | undefined;
  const canvas = payload?.generationCanvases?.find(canvas => canvas.id === scope.canvasId);
  const node = canvas?.snapshot?.nodes?.find(node => node.id === scope.nodeId);
  return { title: node?.title || fallback, scene: canvas?.name || '' };
}

export function collectWorkflowOutputs(outputs: Record<string, unknown>): WorkflowOutput[] {
  const found: WorkflowOutput[] = []; const seen = new Set<string>();
  for (const [nodeId, value] of Object.entries(outputs)) {
    if (!value || typeof value !== 'object') continue;
    for (const [field, items] of Object.entries(value)) {
      if (!Array.isArray(items)) continue;
      items.forEach((item, index) => {
        if (typeof item === 'string' && field === 'text') {
          found.push({ id: `${nodeId}-text-${index}`, nodeId, kind: 'text', text: item }); return;
        }
        if (!item || typeof item !== 'object' || typeof item.filename !== 'string') return;
        const filename = String(item.filename);
        if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('\0')) return;
        const subfolder = String(item.subfolder || '');
        if (subfolder.replace(/\\/g, '/').split('/').includes('..')) return;
        const storageType = String(item.type || 'output');
        if (!['output', 'temp', 'input'].includes(storageType)) return;
        const key = JSON.stringify([filename, subfolder, storageType]);
        if (seen.has(key)) return;
        seen.add(key);
        const ext = path.extname(filename).toLowerCase();
        if (/^\.(glb|gltf|obj|ply|stl|fbx|usdz)$/.test(ext)) return;
        const kind = /\.(mp4|webm|mov|mkv|avi)$/.test(ext) ? 'video' :
          /\.(wav|mp3|flac|ogg|m4a|aac)$/.test(ext) ? 'audio' : 'image';
        found.push({ id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 24),
          nodeId, filename, subfolder, storageType, kind });
      });
    }
  }
  return found;
}
export async function downloadWorkflowOutput(
  projectId: string, projectRoot: string, baseUrl: string, runId: string, output: WorkflowOutput, placement?: OutputPlacement,
): Promise<WorkflowOutput> {
  if (!output.filename) return output;
  const safeName = [...output.filename].map(char => char.charCodeAt(0) < 32 ? '_' : char).join('').replace(/[<>:"/\\|?*]/g, '_');
  const relative = ['assets', 'generated', 'comfyui', runId, `${output.id}-${safeName}`].join('/');
  const destination = resolveWorkspaceRelativePath(projectRoot, relative);
  const stored = resolveMediaPath(projectRoot, relative);
  const result = { ...output, url: localAssetUrl(projectId, relative), assetId: stableAssetId(projectId, relative), error: undefined };
  if (stored !== destination) return result;
  if (!fs.existsSync(destination)) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const query = new URLSearchParams({ filename: output.filename, subfolder: output.subfolder || '', type: output.storageType || 'output' });
    const response = await fetch(`${baseUrl}/view?${query}`, { signal: AbortSignal.timeout(300_000), redirect: 'error' });
    if (!response.ok || !response.body) throw new Error(`输出文件读取失败（HTTP ${response.status}），可重新拉取，不会重新生成`);
    const temporary = destination + '.part';
    await pipeline(Readable.fromWeb(response.body as never), fs.createWriteStream(temporary));
    fs.renameSync(temporary, destination);
    fs.writeFileSync(destination + '.meta', JSON.stringify({ kind: 'generated', source: 'comfyui', comfyuiRunId: runId, originalName: output.filename }));
  }
  if (placement) {
    const folder = mediaFolder(true, placement.scene, output.kind === 'model3d' ? 'model' : output.kind);
    organizeMedia(projectRoot, relative, placement.title || path.parse(safeName).name, undefined, folder);
    broadcastAssetsUpdated(projectId);
  }
  return result;
}
