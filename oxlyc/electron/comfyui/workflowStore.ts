import { invalidFilenameCharacters } from '../shared/textCharacters'
import { uiText } from '../i18n/uiText'
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonFileAtomic } from '../jsonFile';
import type { WorkflowDocument, WorkflowGraph, WorkflowScope, WorkflowStorage } from './workflowContract';
import { validateWorkflowSession } from './workflowSession';
import { localAssetUrl } from '../assets/assetPaths';

export const DEFAULT_WORKFLOW_SERVER = 'http://127.0.0.1:18188';
export function normalizeWorkflowServer(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('请输入不含账号、查询参数的 ComfyUI HTTP 地址');
  if (url.pathname.replace(/\/+$/, '')) throw new Error('请输入 ComfyUI 服务根地址');
  return url.origin;
}
export function validateWorkflowGraph(value: unknown): WorkflowGraph {
  if (!value || typeof value !== 'object' || !Array.isArray((value as WorkflowGraph).nodes))
    throw new Error('需要 ComfyUI 编辑器导出的工作流 JSON（包含 nodes），不能使用 API 格式代替编辑图');
  if (Buffer.byteLength(JSON.stringify(value)) > 16 * 1024 * 1024) throw new Error('工作流超过 16 MB');
  return value as WorkflowGraph;
}
export function scopeKey(scope: WorkflowScope): string {
  for (const value of [scope?.projectId, scope?.canvasId, scope?.nodeId]) {
    if (typeof value !== 'string' || !value.trim() || value.length > 256) throw new Error('工作流缺少有效的项目、画布或节点标识');
  }
  return crypto.createHash('sha256').update(JSON.stringify([scope.projectId, scope.canvasId, scope.nodeId])).digest('hex');
}
export class WorkflowStore {
  constructor(private readonly resolveRoot: (projectId: string) => string | null) {}
  directory(scope: WorkflowScope): string {
    scopeKey(scope);
    const root = this.resolveRoot(scope.projectId);
    if (!root || !fs.existsSync(root)) throw new Error('工作流所属项目不存在');
    // Project-local files travel with the project. Never use a renderer-supplied filesystem path.
    const key = crypto.createHash('sha256').update(JSON.stringify([scope.canvasId, scope.nodeId])).digest('hex');
    return path.join(root, '.oxlyc', 'comfyui', key);
  }
  read(scope: WorkflowScope): WorkflowDocument {
    const file = path.join(this.directory(scope), 'workflow.json');
    if (!fs.existsSync(file)) return { version: 1, revision: 0, baseUrl: DEFAULT_WORKFLOW_SERVER,
      title: uiText('comfyuiWorkflow'), graph: null, updatedAt: 0, runs: [], editorMode: 'single' };
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as WorkflowDocument;
    if (value.version !== 1 || !Array.isArray(value.runs)) throw new Error('工作流记录损坏或版本不支持，原文件已保留');
    return value;
  }
  locations(scope: WorkflowScope): WorkflowStorage {
    const directory = this.directory(scope);
    return { directory, draftFile: path.join(directory, 'workflow.json'), savedWorkflows: path.join(directory, 'userdata', 'workflows') };
  }
  previewUrl(scope: WorkflowScope, version?: string): string | undefined {
    if (!version) return;
    const relative = path.relative(this.resolveRoot(scope.projectId)!, path.join(this.directory(scope), 'preview.jpg')).split(path.sep).join('/');
    return localAssetUrl(scope.projectId, relative) + '?v=' + encodeURIComponent(version);
  }
  savePreview(scope: WorkflowScope, value: string | null): void {
    if (!value?.startsWith('data:image/jpeg;base64,') || value.length > 512 * 1024) return;
    const bytes = Buffer.from(value.slice('data:image/jpeg;base64,'.length), 'base64');
    if (bytes[0] !== 255 || bytes[1] !== 216) return;
    const version = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    if (this.read(scope).previewVersion === version) return;
    const directory = this.directory(scope); fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, 'preview.jpg'), temporary = file + '.tmp';
    fs.writeFileSync(temporary, bytes); fs.renameSync(temporary, file);
    this.update(scope, doc => ({ ...doc, previewVersion: version }));
  }
  update(scope: WorkflowScope, mutate: (current: WorkflowDocument) => WorkflowDocument): WorkflowDocument {
    const current = this.read(scope);
    const next = { ...mutate(current), version: 1 as const, revision: current.revision + 1, updatedAt: Date.now() };
    writeJsonFileAtomic(path.join(this.directory(scope), 'workflow.json'), next);
    return next;
  }
  saveGraph(scope: WorkflowScope, graph: unknown, expectedRevision?: number): WorkflowDocument {
    const parsed = validateWorkflowGraph(graph);
    return this.update(scope, current => {
      if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new Error('工作流已更新，请重新读取后再保存');
      const session = current.editorSession;
      return { ...current, graph: parsed, ...(session ? { editorSession: { ...session,
        tabs: session.tabs.map(tab => tab.path === session.activePath ? { ...tab, graph: parsed, modified: true } : tab) } } : {}) };
    });
  }
  saveSession(scope: WorkflowScope, value: unknown): WorkflowDocument {
    const editorSession = validateWorkflowSession(value);
    const graph = editorSession.tabs.find(tab => tab.path === editorSession.activePath)!.graph;
    // Merge against the latest document: asynchronous queue receipts must not be overwritten by a capture.
    return this.update(scope, current => ({ ...current, graph, editorSession }));
  }
  archiveSession(scope: WorkflowScope, value: unknown): void {
    const session = validateWorkflowSession(value), serialized = JSON.stringify(session);
    const digest = crypto.createHash('sha256').update(serialized).digest('hex');
    const root = this.directory(scope), file = path.join(root, 'session-backups', digest + '.json');
    if (!fs.existsSync(file)) writeJsonFileAtomic(file, session);
    // Expose the previous unsaved graph in the native workflow browser. Never write to source libraries.
    for (const tab of session.tabs) {
      if (!tab.graph.nodes.length) continue;
      const hash = crypto.createHash('sha256').update(JSON.stringify([tab.path, tab.graph])).digest('hex').slice(0, 16);
      const title = tab.title.replace(invalidFilenameCharacters, '_').slice(0, 60) || '工作流';
      const saved = path.join(root, 'userdata', 'workflows', '切换前自动保留', `${title}-${hash}.json`);
      if (!fs.existsSync(saved)) writeJsonFileAtomic(saved, tab.graph);
    }
  }
  clone(scope: WorkflowScope, source: WorkflowScope): WorkflowDocument {
    const current = this.read(scope);
    if (current.graph) return current;
    const original = this.read(source);
    if (!original.graph) return current;
    return this.update(scope, doc => ({ ...doc, graph: original.graph, editorMode: original.editorMode || 'tabs', editorSession: original.editorSession, baseUrl: original.baseUrl, serviceRoot: original.serviceRoot, title: original.title }));
  }
}
