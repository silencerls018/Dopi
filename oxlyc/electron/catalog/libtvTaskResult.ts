import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeJsonFileAtomic } from '../jsonFile';
import { getSettingsRoot } from '../settings/settingsRoot';
import { rememberLibtvResultCanvas } from './libtvCanvasBinding';
import { normalizeLibtvOutput, selectLibtvResultUrls, type LibtvNormalized } from './libtvOutput';
import { resolveLibtvBin, runLibtvCli, type LibtvFinished } from './libtvProcess';
import type { ProcessResponse } from './processOperation';

type NodeType = 'image' | 'video';
type Receipt = { projectId: string; canvasUuid: string; nodeKey: string; nodeType: NodeType; providerTaskId: string };

// The image CLI may still be writing the node after our foreground wait ends.
const writers = new Map<string, AbortController>();

export function trackLibtvWriter(canvasUuid: string, nodeKey: string, controller: AbortController) {
  const key = JSON.stringify([canvasUuid, nodeKey]);
  writers.set(key, controller);
  return () => { if (writers.get(key) === controller) writers.delete(key); };
}

function receiptPath(projectId: string, taskId: string) {
  const key = createHash('sha256').update(JSON.stringify([projectId, taskId])).digest('hex');
  return path.join(getSettingsRoot(), 'libtv-task-receipts', key + '.json');
}

function nodeArgs(nodeKey: string, canvasUuid: string) { return ['node', nodeKey, '-p', canvasUuid]; }

function assertOriginalNode(detail: LibtvNormalized, nodeKey: string, providerTaskId: string) {
  if ((detail.nodeKey && detail.nodeKey !== nodeKey) || (providerTaskId && detail.submitId && detail.submitId !== providerTaskId)) {
    throw new Error('LibTV 原节点上的任务已变更，无法把新任务的结果归给本次生成。');
  }
}

export function definitiveLibtvResult(detail: LibtvNormalized, nodeType: NodeType): boolean {
  if (detail.genStatus === 'failed') return Boolean(detail.failReason);
  return detail.genStatus === 'success' && selectLibtvResultUrls(detail.remoteUrls, nodeType).length > 0;
}

function resultResponse(detail: LibtvNormalized, taskId: string, canvasUuid: string, nodeType: NodeType): ProcessResponse {
  if (detail.nodeKey && definitiveLibtvResult(detail, nodeType)) writers.get(JSON.stringify([canvasUuid, detail.nodeKey]))?.abort();
  const urls = selectLibtvResultUrls(detail.remoteUrls, nodeType);
  const inputOnly = detail.genStatus === 'success' && !urls.length;
  if (urls.length) rememberLibtvResultCanvas(urls, canvasUuid);
  const status = inputOnly ? 'failed' : detail.genStatus === 'unknown' ? 'running' : detail.genStatus;
  const reason = inputOnly ? 'LibTV 只返回了上传的参考素材。' : detail.failReason || 'LibTV 报告生成失败。';
  return { submit_id: taskId, gen_status: status, fail_reason: status === 'failed' ? reason : '',
    video_url: urls, queue_info: null, _stdout: '', _stderr: '' };
}

/** CLI can exit after printing only its create receipt. Inspect that exact node once before returning a pending receipt. */
export async function completeLibtvSubmission(ran: LibtvFinished, projectId: string, canvasUuid: string, nodeType: NodeType, bin: string) {
  let detail = normalizeLibtvOutput(ran.stdout, ran.stderr);
  if (detail.nodeKey && !definitiveLibtvResult(detail, nodeType)) {
    const fetched = await runLibtvCli(nodeArgs(detail.nodeKey, canvasUuid), { bin, timeoutMs: 30_000 });
    const actual = normalizeLibtvOutput(fetched.stdout, fetched.stderr);
    if (actual.nodeKey && (fetched.code === 0 || definitiveLibtvResult(actual, nodeType))) {
      assertOriginalNode(actual, detail.nodeKey, detail.submitId);
      if (actual.genStatus !== 'unknown' || detail.genStatus === 'unknown') {
        detail = { ...actual, submitId: actual.submitId || detail.submitId, failReason: actual.failReason || detail.failReason };
      }
    }
  }
  if (!detail.nodeKey && (detail.genStatus === 'unknown' || detail.genStatus === 'running')) {
    throw new Error(detail.failReason || 'LibTV 未返回可查询的原节点或生成结果，请在 LibTV 画布核对本次提交。');
  }
  if (detail.genStatus === 'unknown' && ran.code !== 0 && detail.failReason) detail.genStatus = 'failed';
  const id = detail.submitId || (detail.nodeKey ? 'libtv-node:' + detail.nodeKey : '');
  const response = resultResponse(detail, id, canvasUuid, nodeType);
  if (detail.nodeKey) {
    const receipt: Receipt = { projectId, canvasUuid, nodeKey: detail.nodeKey, nodeType, providerTaskId: detail.submitId };
    try { writeJsonFileAtomic(receiptPath(projectId, id), receipt); }
    catch {
      if (response.gen_status === 'running') throw new Error('LibTV 已接收任务，但本地未能保存找回信息。请在原画布查看节点 ' + detail.nodeKey + '。');
    }
  }
  return response;
}

/** A query never resolves a new active canvas or constructs a generation command. */
export async function queryLibtvOperation(projectId: string, taskId: string) {
  const file = receiptPath(projectId, taskId);
  if (!taskId || !existsSync(file)) throw new Error('此项目没有该 LibTV 任务的原节点记录，请在原 LibTV 画布查看。');
  const receipt = JSON.parse(readFileSync(file, 'utf8')) as Receipt;
  if (receipt.projectId !== projectId || !receipt.canvasUuid || !receipt.nodeKey || !['image', 'video'].includes(receipt.nodeType)) {
    throw new Error('LibTV 原节点记录无效。');
  }
  const args = nodeArgs(receipt.nodeKey, receipt.canvasUuid);
  const read = await runLibtvCli(args, { bin: resolveLibtvBin(), timeoutMs: 30_000 });
  const detail = normalizeLibtvOutput(read.stdout, read.stderr);
  if (!detail.nodeKey || (read.code !== 0 && !definitiveLibtvResult(detail, receipt.nodeType))) {
    throw new Error(detail.failReason || '暂时无法读取 LibTV 原节点。');
  }
  assertOriginalNode(detail, receipt.nodeKey, receipt.providerTaskId);
  if (!receipt.providerTaskId && detail.submitId) writeJsonFileAtomic(file, { ...receipt, providerTaskId: detail.submitId });
  return { response: resultResponse(detail, taskId, receipt.canvasUuid, receipt.nodeType), request: { args } };
}
