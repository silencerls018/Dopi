import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile';
import { isNativeCanvasAgent, type NativeCanvasAgent } from '../../shared/nativeCanvas';

export type NativeCanvasIdentity = { projectId: string; canvasId: string; threadId: string; projectRoot: string; agent?: NativeCanvasAgent; scope?: 'music' | 'drama' };
export type NativeCanvasSession = { version: 1; projectId: string; canvasId: string; threadId: string;
  nativeThreadId: string; toolsHash: string; agent?: NativeCanvasAgent };

const validNativeThreadId = (value: unknown): value is string => typeof value === 'string' && /^[\w:-]{1,200}$/.test(value);

/** This directory belongs to one agent and visible chat; native file tools use its workspace child. */
export function nativeCanvasSessionStore(identity: NativeCanvasIdentity) {
  for (const value of [identity.projectId, identity.canvasId, identity.threadId]) {
    if (!value || value.length > 512) throw new Error('原生画布会话标识无效');
  }
  if (!path.isAbsolute(identity.projectRoot)) throw new Error('原生画布需要有效的项目目录');
  const root = fs.realpathSync(identity.projectRoot);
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
    ensureDirectory(directory);
  }
  const workspace = path.join(directory, 'workspace');
  ensureDirectory(workspace);
  const file = path.join(directory, 'session.json');
  const assertPlainFile = () => {
    if (fs.existsSync(file) && (fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).isFile())) {
      throw new Error('原生会话记录不能是链接或目录');
    }
  };
  return {
    workspace,
    read(): NativeCanvasSession | null {
      assertPlainFile();
      if (!fs.existsSync(file)) return null;
      const data = readJsonFile(file) as NativeCanvasSession;
      if (!data || data.version !== 1 || data.projectId !== identity.projectId || data.canvasId !== identity.canvasId
        || data.threadId !== identity.threadId || (data.agent || 'codex') !== agent || !validNativeThreadId(data.nativeThreadId) || typeof data.toolsHash !== 'string') {
        throw new Error('原生会话记录损坏或归属不一致，请新建对话；原记录已保留');
      }
      return data;
    },
    write(nativeThreadId: string, toolsHash: string): void {
      assertPlainFile();
      if (!validNativeThreadId(nativeThreadId)) throw new Error('本机智能体返回了无效会话标识');
      writeJsonFileAtomic(file, { version: 1, projectId: identity.projectId, canvasId: identity.canvasId,
        threadId: identity.threadId, nativeThreadId, toolsHash, ...(agent !== 'codex' ? { agent } : {}) } satisfies NativeCanvasSession);
    },
  };
}

function ensureDirectory(directory: string) {
  try { fs.mkdirSync(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  if (fs.lstatSync(directory).isSymbolicLink() || !fs.statSync(directory).isDirectory()) {
    throw new Error('原生画布工作目录不能包含链接或普通文件');
  }
}
