import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getSettingsRoot } from '../settings/settingsRoot';
import { writeJsonFileAtomic } from '../jsonFile';
import { importRemoteAsset } from '../assets/projectAssetStore';
import { readProject } from '../projects/repository';
import { resolveLibtvBin, runLibtvCli } from './libtvProcess';
import { normalizeLibtvOutput, selectLibtvResultUrls, parseJsonObjects } from './libtvCli';
import { findLibtvOutputNode } from './libtvDownloadFallback';
import { rememberLibtvResultCanvas } from './libtvCanvasBinding';
import type { LibtvVideoInput, LibtvVideoJob, LibtvVideoModels } from './libtvVideoContract';

const live = new Set<string>();
function jobFile(id: string): string {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('LibTV 视频任务编号无效。');
  return path.join(getSettingsRoot(), 'libtv-video-jobs', `${id}.json`);
}
const save = (job: LibtvVideoJob) => writeJsonFileAtomic(jobFile(job.requestId), job);
function json(stdout: string): Record<string, unknown> {
  return JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1)) as Record<string, unknown>;
}
async function cliJson(args: string[], bin: string): Promise<Record<string, unknown>> {
  const result = await runLibtvCli(args, { bin, timeoutMs: 30_000 });
  if (result.code !== 0) throw new Error((result.stderr || result.stdout).slice(0, 700));
  return json(result.stdout);
}
function accountKey(value: Record<string, unknown>): string {
  const active = value.activeAccount as Record<string, unknown> | undefined;
  const user = value.user as Record<string, unknown> | undefined;
  const key = active?.accountId ?? user?.uuid ?? user?.id;
  if (!key) throw new Error('LibTV 账号未登录。');
  return String(key);
}

export async function getLibtvVideoModels(): Promise<LibtvVideoModels> {
  const value = await cliJson(['video', 'hd', 'list'], resolveLibtvBin());
  if (!Array.isArray(value.models)) throw new Error('请升级至支持视频高清的 LibTV 版本。');
  return { defaultModelKey: String(value.defaultModelKey || ''), models: value.models.flatMap(item => {
    const row = item as Record<string, unknown>;
    return typeof row.modelKey === 'string' && typeof row.modelName === 'string' ? [{ modelKey: row.modelKey, modelName: row.modelName }] : [];
  }) };
}

export function getLibtvVideoJob(input: { requestId: string; projectId: string }): LibtvVideoJob {
  const job = JSON.parse(readFileSync(jobFile(input.requestId), 'utf8')) as LibtvVideoJob;
  if (job.projectId !== input.projectId) throw new Error('视频任务不属于当前项目。');
  if (job.state === 'running' && !live.has(job.requestId)) {
    job.state = 'interrupted';
    job.error = '应用曾中断，远端任务可能仍在处理。请在 LibTV 画布确认结果；不会自动重复提交。';
    save(job);
  }
  return job;
}

export function startLibtvVideo(input: LibtvVideoInput): LibtvVideoJob {
  if (!input || !['hd', 'final'].includes(input.action) || typeof input.projectId !== 'string' || !input.projectId
    || typeof input.sourceUrl !== 'string' || input.sourceUrl.length > 8192 || !/^https:\/\//i.test(input.sourceUrl)
    || (input.model !== undefined && (typeof input.model !== 'string' || input.model.length > 200))) throw new Error('LibTV 视频处理参数无效。');
  if (!readProject(input.projectId)) throw new Error('Project not found; no video operation submitted.');
  const file = jobFile(input.requestId);
  if (existsSync(file)) {
    const existing = getLibtvVideoJob(input);
    if (existing.sourceUrl !== input.sourceUrl || existing.action !== input.action || existing.model !== input.model) throw new Error('同一任务编号不能用于不同的视频处理请求。');
    return existing;
  }
  const job: LibtvVideoJob = { ...input, state: 'running', startedAt: Date.now() };
  save(job); // Persist before the first possible remote mutation.
  live.add(job.requestId);
  void execute(job).catch(error => console.error('[libtv-video] job persistence failed', job.requestId, error instanceof Error ? error.message : String(error))).finally(() => live.delete(job.requestId));
  return { ...job };
}

async function execute(job: LibtvVideoJob): Promise<void> {
  try {
    const bin = resolveLibtvBin();
    const help = await runLibtvCli(['video', job.action, '--help'], { bin, timeoutMs: 10_000 });
    if (help.code !== 0 || !/--node\b/.test(help.stdout)) throw new Error('该功能需要 LibTV 1.2.0 或更新的兼容版本，请先更新组件。');
    const account = accountKey(await cliJson(['account', 'info'], bin));
    const source = await findLibtvOutputNode(job.sourceUrl, bin);
    const detail = await cliJson(['node', source.nodeId, '-p', source.canvasUuid], bin);
    if (detail.type !== 'video' && (detail.data as Record<string, unknown> | undefined)?.type !== 'video') throw new Error('源节点不是 LibTV 视频节点。');
    if (job.action === 'hd' && job.model) {
      const catalog = await getLibtvVideoModels();
      if (!catalog.models.some(model => model.modelName === job.model)) throw new Error('所选高清模型已不可用，请刷新模型列表。');
    }
    job.canvasUuid = source.canvasUuid;
    save(job);
    if (accountKey(await cliJson(['account', 'info'], bin)) !== account) throw new Error('LibTV 账号已切换，请重新检查源视频。');
    const args = ['video', job.action, '-n', source.nodeId, '-p', source.canvasUuid];
    if (job.action === 'hd' && job.model) args.push('--model', job.model);
    // The official CLI owns polling and canvas writeback. Never kill it on a client timeout or resubmit it.
    const result = await runLibtvCli(args, { bin, timeoutMs: 0 });
    const records = parseJsonObjects(result.stdout);
    const terminal = records.at(-1) as Record<string, unknown> | undefined;
    if (!terminal || typeof terminal !== 'object') throw new Error('LibTV 未返回有效的视频任务终态。');
    const terminalData = terminal.data && typeof terminal.data === 'object' ? terminal.data as Record<string, unknown> : terminal;
    if (terminal.ok === false || terminalData.ok === false || [3, 4].includes(Number(terminalData.status))) {
      throw new Error(String(terminalData.failedReason || result.stderr || 'LibTV 视频任务失败'));
    }
    const normalized = normalizeLibtvOutput(JSON.stringify(terminal), result.stderr);
    const urls = selectLibtvResultUrls(normalized.remoteUrls, 'video');
    if (result.code !== 0 || normalized.genStatus !== 'success' || !urls.length) throw new Error(normalized.failReason || (result.stderr || 'LibTV 未返回成功的视频结果').slice(0, 700));
    job.providerUrl = urls[0];
    job.nodeId = String(terminal.nodeKey || terminal.newNodeKey || terminalData.nodeKey || '');
    rememberLibtvResultCanvas(urls, source.canvasUuid);
    job.state = 'success';
    save(job); // Keep the paid output even if downloading fails.
    await localize(job);
  } catch (error) {
    job.state = 'failed';
    job.error = error instanceof Error ? error.message : String(error);
    save(job);
  }
}

async function localize(job: LibtvVideoJob): Promise<void> {
  try {
    const asset = await importRemoteAsset({ projectId: job.projectId, url: job.providerUrl, kind: 'generated', fileName: `libtv-${job.action}-${job.requestId}.mp4` }) as { data?: { url?: string } };
    if (!asset.data?.url?.startsWith('oxlyc-local://')) throw new Error('结果未保存到本地项目。');
    job.url = asset.data.url;
    delete job.error;
  } catch (error) { job.error = `视频已生成，下载失败，可重新取回结果：${error instanceof Error ? error.message : String(error)}`; }
  save(job);
}

const downloads = new Map<string, Promise<LibtvVideoJob>>();
export async function retrieveLibtvVideoJob(input: { requestId: string; projectId: string }): Promise<LibtvVideoJob> {
  const job = getLibtvVideoJob(input);
  if (job.state !== 'success' || job.url || !job.providerUrl || live.has(job.requestId)) return job;
  const existing = downloads.get(job.requestId);
  if (existing) return existing;
  const pending = localize(job).then(() => job).finally(() => downloads.delete(job.requestId));
  downloads.set(job.requestId, pending);
  return pending;
}
