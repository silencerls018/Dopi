import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app } from 'electron';
import { supportsDoubaoDesktop } from '../../shared/canvasClientSetup';
import type { DoubaoMediaInput, DoubaoMediaReceipt, DoubaoResumeOptions } from './media';
import type { DoubaoMediaTurn } from './projectChat';
import type { DoubaoMediaOptions } from '../nativeMedia/doubaoModels';
export type { DoubaoMediaOptions } from '../nativeMedia/doubaoModels';
export type DoubaoModel = { id: string; name: string; nativeId: string; isDefault?: boolean; protocol: { key: string; ndt: number; provider: string; extraParams?: Record<string, unknown> } };
export type DoubaoInventory = { account: string; version: string; models: DoubaoModel[] };
export type DoubaoLocation = { executablePath: string; dataDir: string };
export type DoubaoReceipt = { conversationId?: string; runId?: string; localMessageId?: string; phase?: 'submitting' };
type RawInventory = Omit<DoubaoInventory, 'models'> & { models: Array<Omit<DoubaoModel, 'nativeId'>> };
type ResumeInput = DoubaoMediaReceipt & DoubaoResumeOptions & Pick<DoubaoMediaInput, 'kind' | 'onProgress' | 'onConversationMode'>;
type Bridge = {
  reviewMedia: (options: DoubaoLocation & DoubaoMediaReceipt, signal: AbortSignal) => Promise<{ token: string; text: string }>;
  resumeMedia: (options: DoubaoLocation & ResumeInput, signal: AbortSignal) => ReturnType<Bridge['runMedia']>;
  probeMedia: (location: DoubaoLocation) => Promise<{ account: string; version: string; options: DoubaoMediaOptions }>;
  runMedia: (options: DoubaoLocation & Omit<DoubaoMediaInput, 'signal' | 'onSubmitted'>, signal: AbortSignal,
    onSubmitted?: DoubaoMediaInput['onSubmitted']) => Promise<{ url: string; fallbackUrl?: string; conversationId: string;
      actualModel?: string; referenceMismatch?: boolean; turn?: DoubaoMediaTurn }>;
  connectionStatus: (location: DoubaoLocation) => Promise<{ available: boolean; identityMismatch?: boolean }>;
  probe: (location: DoubaoLocation) => Promise<RawInventory>;
  run: (options: DoubaoLocation & { account: string; model: DoubaoModel['protocol']; prompt: string; timeoutMs: number }, signal: AbortSignal, onReceipt?: (receipt: DoubaoReceipt) => void) => Promise<{ text: string }>;
  runCanvas: (options: DoubaoLocation & { account: string; model: DoubaoModel['protocol']; prompt: string; timeoutMs: number; conversationId?: string }, signal: AbortSignal, onReceipt?: (receipt: DoubaoReceipt) => void) => Promise<{ text: string; conversationId: string; runId: string }>;
};
let loaded: Promise<Bridge> | undefined;
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Bridge>;
export function resolveDoubaoLocation(): DoubaoLocation | null {
  if (!supportsDoubaoDesktop(process.platform) || !process.env.LOCALAPPDATA) return null;
  const root = path.join(process.env.LOCALAPPDATA, 'Doubao');
  const executablePath = path.join(root, 'Application', 'app', 'Doubao.exe');
  return fs.existsSync(executablePath) ? { executablePath, dataDir: path.join(root, 'User Data') } : null;
}
function bridge(): Promise<Bridge> {
  if (!loaded) {
    const candidates = [path.join(process.resourcesPath || '', 'resources', 'doubao-bridge', 'bridge.mjs'), path.join(app.getAppPath(), 'resources', 'doubao-bridge', 'bridge.mjs')];
    const entry = candidates.find(file => fs.existsSync(file));
    if (!entry) throw new Error('豆包接入组件缺失，请重新构建应用。');
    loaded = nativeImport(pathToFileURL(entry).href).catch(error => { loaded = undefined; throw error; });
  }
  return loaded;
}
export async function probeDoubao(location: DoubaoLocation): Promise<DoubaoInventory> {
  const result = await (await bridge()).probe(location);
  return { ...result, models: result.models.map(model => ({ ...model, nativeId: model.id, id: model.name })) };
}
export async function doubaoConnectionStatus(location: DoubaoLocation) {
  return (await bridge()).connectionStatus(location);
}
export async function probeDoubaoMedia(location: DoubaoLocation) {
  return (await bridge()).probeMedia(location);
}
export async function submitDoubaoMedia({ signal, onSubmitted, ...input }: DoubaoMediaInput) {
  const location = resolveDoubaoLocation();
  if (!location) throw new Error('请先安装豆包桌面客户端');
  return (await bridge()).runMedia({ ...location, ...input }, signal, onSubmitted);
}
export async function reviewDoubaoMedia(receipt: DoubaoMediaReceipt, signal: AbortSignal) {
  const location = resolveDoubaoLocation();
  if (!location) throw new Error('请先安装豆包桌面客户端。');
  return (await bridge()).reviewMedia({ ...location, ...receipt }, signal);
}
export async function resumeDoubaoMedia(input: ResumeInput, signal: AbortSignal) {
  const location = resolveDoubaoLocation();
  if (!location) throw Object.assign(new Error('请先安装豆包桌面客户端，再重新拉取原任务。'), { code: 'DOUBAO_MEDIA_PENDING' });
  return (await bridge()).resumeMedia({ ...location, ...input }, signal);
}
export async function runDoubao(location: DoubaoLocation, inventory: DoubaoInventory, model: string, prompt: string, signal: AbortSignal, timeoutMs: number, onReceipt?: (receipt: DoubaoReceipt) => void) {
  const selected = inventory.models.find(row => row.id === model);
  if (!selected) throw new Error('豆包没有提供选定模型，请刷新模型列表。');
  return (await bridge()).run({ ...location, account: inventory.account, model: selected.protocol, prompt, timeoutMs }, signal, onReceipt);
}

/** Only the native canvas adapter can supply its own account-bound conversation. */
export async function runDoubaoCanvasConversation(location: DoubaoLocation, inventory: DoubaoInventory, model: string,
  prompt: string, signal: AbortSignal, timeoutMs: number, conversationId?: string, onReceipt?: (receipt: DoubaoReceipt) => void) {
  const selected = inventory.models.find(row => row.id === model);
  if (!selected) throw new Error('豆包没有提供选定模型，请刷新模型列表。');
  return (await bridge()).runCanvas({ ...location, account: inventory.account, model: selected.protocol, prompt, timeoutMs, conversationId }, signal, onReceipt);
}
