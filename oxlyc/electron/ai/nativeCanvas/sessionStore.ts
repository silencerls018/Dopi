import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { isNativeCanvasAgent, type NativeCanvasAgent } from '../../shared/nativeCanvas';
import { miniMaxAssetWriterThread } from '../../shared/dramaSkill';

export type NativeCanvasIdentity = { projectId: string; canvasId: string; threadId: string; projectRoot: string; agent?: NativeCanvasAgent; scope?: 'music' | 'drama' };
export type NativeCanvasSession = { version: 1; projectId: string; canvasId: string; threadId: string;
  nativeThreadId: string; toolsHash: string; agent?: NativeCanvasAgent };

const validNativeThreadId = (value: unknown): value is string => typeof value === 'string' && /^[\w:-]{1,200}$/.test(value);

/** ACP loads may omit the ID. Validate any echo before configuring the session or sending a prompt. */
export function resolveAcpSessionId(saved: NativeCanvasSession | null, reported: unknown, mismatch: string): string {
  if (saved && reported !== undefined && reported !== saved.nativeThreadId) throw new Error(mismatch);
  const id = saved?.nativeThreadId ?? reported;
  if (!validNativeThreadId(id)) throw new Error('本机智能体未返回有效会话标识，本轮未发送。');
  return id;
}

function sessionDirectory(identity: NativeCanvasIdentity, create: boolean) {
  for (const value of [identity.projectId, identity.canvasId, identity.threadId]) {
    if (!value || value.length > 512) throw new Error('原生画布会话标识无效');
  }
  if (!path.isAbsolute(identity.projectRoot)) throw new Error('原生画布需要有效的项目目录');
  const projectRoot = path.resolve(identity.projectRoot);
  if (!create && !isPlainDirectory(projectRoot)) return null;
  const root = fs.realpathSync(projectRoot);
  if (!fs.statSync(root).isDirectory()) throw new Error('原生画布项目目录不可用');
  const agent = identity.agent || 'codex';
  if (!isNativeCanvasAgent(agent)) throw new Error('不支持的本机智能体');
  // Preserve existing Codex directories byte-for-byte; other agents get a separate namespace.
  const identityParts = [identity.projectId, identity.canvasId, identity.threadId];
  if (agent !== 'codex') identityParts.push(agent);
  const key = crypto.createHash('sha256').update(JSON.stringify(identityParts)).digest('hex');
  let directory = root;
  const namespace = identity.scope ? 'native-' + identity.scope : 'native-canvas';
  for (const segment of ['.oxlyc', namespace, key]) {
    directory = path.join(directory, segment);
    if (create) ensureDirectory(directory);
    else if (!isPlainDirectory(directory)) return null;
  }
  return { agent, directory };
}

function isPlainSessionFile(file: string) {
  const entry = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!entry) return false;
  if (entry.isSymbolicLink() || !entry.isFile()) throw new Error('原生会话记录不能是链接或目录');
  return true;
}

function projectWriterIdentity(projectRoot: string, projectId: string): NativeCanvasIdentity {
  return { projectRoot, projectId, agent: 'minimax', canvasId: 'project-assets', threadId: miniMaxAssetWriterThread };
}

/** Only the native mapping spans scenes. Tool and attachment checks retain the actual canvas ID. */
function storageIdentity(identity: NativeCanvasIdentity) {
  return identity.agent === 'minimax' && !identity.scope && identity.threadId === miniMaxAssetWriterThread
    ? projectWriterIdentity(identity.projectRoot, identity.projectId) : identity;
}

/** Task history reset backs up this stable mapping without touching workspace files or CLI history. */
export function projectWriterSessionFile(projectRoot: string, projectId: string) {
  const existing = sessionDirectory(projectWriterIdentity(projectRoot, projectId), false);
  if (!existing) return;
  const file = path.join(existing.directory, 'session.json');
  return isPlainSessionFile(file) ? file : undefined;
}

function readSession(file: string, identity: NativeCanvasIdentity, agent: NativeCanvasAgent): NativeCanvasSession | null {
  if (!isPlainSessionFile(file)) return null;
  const data = readJsonFile(file) as NativeCanvasSession;
  if (!data || data.version !== 1 || data.projectId !== identity.projectId || data.canvasId !== identity.canvasId
    || data.threadId !== identity.threadId || (data.agent || 'codex') !== agent || !validNativeThreadId(data.nativeThreadId) || typeof data.toolsHash !== 'string') {
    throw new Error('原生会话记录损坏或归属不一致，请新建对话；原记录已保留');
  }
  return data;
}

/** Look up one existing receipt without creating the directories used for model turns. */
export function readExistingNativeCanvasSession(input: NativeCanvasIdentity): NativeCanvasSession | null {
  const identity = storageIdentity(input);
  const existing = sessionDirectory(identity, false);
  return existing ? readSession(path.join(existing.directory, 'session.json'), identity, existing.agent) : null;
}

/** A one-shot writer needs a private Skill copy for the lifetime of its turn, never a project chat mapping. */
export function temporaryWritingWorkspace() {
  const parent = fs.realpathSync(os.tmpdir());
  const prefix = 'dopi-codex-writing-';
  const workspace = fs.mkdtempSync(path.join(parent, prefix));
  return {
    workspace,
    async dispose() {
      if (path.dirname(workspace) !== parent || !path.basename(workspace).startsWith(prefix)) return;
      try {
        // Windows can briefly retain file handles after the child exits.
        await fs.promises.rm(workspace, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch (error) {
        console.warn('[native-canvas] Codex writing workspace cleanup failed:', (error as NodeJS.ErrnoException).code);
      }
    },
  };
}

/** This directory belongs to one agent and visible chat; native file tools use its workspace child. */
export function nativeCanvasSessionStore(input: NativeCanvasIdentity) {
  const identity = storageIdentity(input);
  const { agent, directory } = sessionDirectory(identity, true)!;
  const workspace = path.join(directory, 'workspace');
  ensureDirectory(workspace);
  const file = path.join(directory, 'session.json');
  return {
    workspace,
    read: () => readSession(file, identity, agent),
    write(nativeThreadId: string, toolsHash: string): void {
      isPlainSessionFile(file);
      if (!validNativeThreadId(nativeThreadId)) throw new Error('本机智能体返回了无效会话标识');
      writeJsonFileAtomic(file, { version: 1, projectId: identity.projectId, canvasId: identity.canvasId,
        threadId: identity.threadId, nativeThreadId, toolsHash, ...(agent !== 'codex' ? { agent } : {}) } satisfies NativeCanvasSession);
    },
  };
}

function ensureDirectory(directory: string) {
  try { fs.mkdirSync(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  if (!isPlainDirectory(directory)) throw new Error('原生画布工作目录不存在');
}

function isPlainDirectory(directory: string) {
  const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!entry) return false;
  if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error('原生画布工作目录不能包含链接或普通文件');
  return true;
}
