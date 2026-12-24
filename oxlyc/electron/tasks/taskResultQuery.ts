// 异步任务「续查」收口（从 runtime.ts 拆出，巨壳门岗·只减不增 R12）。
// 单一真相：缓存命中与无状态重建共用同一段 query。与 runtime 是调用时（函数体内）的循环依赖——
// ESM/CJS 都按 live binding 在调用时取值，加载期不触碰，安全。
import { isJsonRecord, trim, type JsonRecord } from "../jsonUtils";
import type { BillingModelKind, HttpOperation, Model, ProfileKind } from "../catalog/types";
import { isDoubaoMediaVendor } from '../ai/nativeMedia/contract';
import { isDoubaoMediaOperation } from '../catalog/adapterReadiness';
import { readCatalog } from "../catalog/catalogStore";
import { classifyTaskCacheMiss, wasTaskAdmitted } from "./taskAdmission";
import { activeTaskProjectFallback, shouldDeferTaskAssetLocalization, unlocalizedTaskAsset } from "./activeProjectFallback";
import { traceVendorCompleted } from "../events/vendorCallTrace";
import { rememberTaskResult } from "../vendor/fingerprintCache";
import { taskContinuationError } from './taskContinuation';
import { taskQueryFailureDetail } from '../shared/canvasImageReceipt';
import { sixhomeShot4kDelivery } from '../shared/sixhomeShot4k';
import {
  type CachedTask,
  type TaskResult,
  admitTask,
  billingKindForTaskKind,
  buildProfileTaskResult,
  executeProfileOperation,
  extractAssetUrl,
  findExecutableModel,
  findTaskMapping,
  localizeTaskAsset,
  taskCache,
} from "../runtime";

/** A submitted desktop job is already local. Disabling generation must not strand its output.
 * Only permit the read-only job lookup, never a new submission, CLI or HTTP request. */
function queryModel(vendorKey: string, modelKey: string, kind: BillingModelKind | undefined, query: HttpOperation) {
  if (!isDoubaoMediaVendor(vendorKey)) return findExecutableModel(vendorKey, modelKey, kind);
  if (!isDoubaoMediaOperation(vendorKey, query, 'query_result')) throw new Error('豆包媒体任务查询配置无效');
  const catalog = readCatalog();
  const vendor = catalog.vendors.find(v => v.key === vendorKey);
  const model = catalog.models.find(m => m.vendorKey === vendorKey && m.modelKey === modelKey && vendorKey === `doubao-native-${m.kind}`);
  if (!vendor || !model || (kind && kind !== model.kind)) throw new Error('无法找到豆包媒体任务的原模型');
  return { vendor, model, apiKey: '' };
}

/**
 * 无状态重建续查上下文（治本核心）：内存 taskCache 是 TTL 1h/上限 200/重启即空 的工作缓存，
 * 但续查其实只需 {vendor, modelKey, taskKind, taskId}——mapping/model 都是 catalog 的纯函数产物，
 * providerMeta.task_id 就是持久化的 taskId。渲染层超时找回(重启后也能)把这四个字段喂回来，
 * 据此重建一个等价 CachedTask，走与缓存命中**同一段** query。重建不了(模型没配/无 query op)→ 返回 null。
 */
function rebuildCachedTaskFromPayload(taskId: string, raw: JsonRecord): CachedTask | null {
  const vendorKey = trim(raw.vendor);
  const taskKind = trim(raw.taskKind) as ProfileKind;
  const modelKey = trim(raw.modelKey);
  if (!vendorKey || !taskKind || !modelKey) return null;
  const wantedKind = billingKindForTaskKind(taskKind);
  const mapping = findTaskMapping(vendorKey, taskKind, modelKey);
  if (!mapping?.query) return null; // 同步模型无 query op，没法续查
  let model: Model;
  try {
    model = queryModel(vendorKey, modelKey, wantedKind, mapping.query).model;
  } catch {
    return null; // 模型已不可用/未配置 → 无法重建，落回诚实诊断
  }
  const projectId = trim(raw.projectId) || activeTaskProjectFallback();
  return {
    vendor: vendorKey,
    nodeId: trim(raw.nodeId),
    request: { kind: taskKind, prompt: trim(raw.prompt), extras: { modelKey, ...(projectId ? { projectId } : {}),
      ...(sixhomeShot4kDelivery(vendorKey,{kind:taskKind,extras:{shotBlocking4kDelivery:raw.shotBlocking4kDelivery}}) && {shotBlocking4kDelivery:true}),
      sceneName: trim(raw.sceneName), nodeTitle: trim(raw.nodeTitle), deferAssetLocalization: !!raw.nodeId && raw.deferAssetLocalization !== false } },
    raw: {},
    mapping,
    model,
    providerMeta: { task_id: taskId, query_id: taskId },
    ...(projectId ? { projectId } : {}),
    wantedKind,
  };
}

/** 跑一次续查（缓存命中 / 无状态重建 共用单一真相）：有 query op 走 query；无则尝试 raw 里已带的资产。 */
async function executeTaskQuery(taskId: string, cached: CachedTask, resumeDoubao = false): Promise<{ vendor: string; result: TaskResult }> {
  const queryOperation = cached.mapping?.query;
  if (cached.mapping && queryOperation && cached.model) {
    const continuationError = taskContinuationError(cached.mapping, { ...cached.providerMeta, task_id: cached.providerMeta?.task_id || taskId, query_id: cached.providerMeta?.query_id || taskId });
    if (continuationError) return { vendor: cached.vendor, result: { id: taskId, kind: cached.request.kind, status: 'failed', assets: [], raw: taskQueryFailureDetail(cached.raw), error: continuationError } };
    // 不再用缓存的明文 key，轮询时按 vendor 重新派生（并重新校验 key 仍可用）。
    const { vendor, model, apiKey } = queryModel(cached.vendor, cached.model.modelKey, cached.wantedKind, queryOperation);
    const executed = await executeProfileOperation({
      vendor,
      model,
      apiKey,
      request: cached.request,
      operation: queryOperation,
      providerMeta: {
        ...(cached.providerMeta || {}),
        query_id: cached.providerMeta?.query_id || taskId,
        task_id: cached.providerMeta?.task_id || taskId,
        ...(isDoubaoMediaVendor(cached.vendor) && { resumeDoubao }),
      },
    });
    // Retain the response before downloading. A download retry only repeats this
    // query/localization path; it never creates another billable generation.
    admitTask(taskId, { ...cached, raw: executed.response });
    const normalized = await buildProfileTaskResult({
      response: executed.response,
      mapping: cached.mapping,
      operation: queryOperation,
      request: cached.request,
      taskIdFallback: taskId,
      wantedKind: cached.wantedKind || model.kind,
      projectId: cached.projectId,
      nodeId: cached.nodeId,
      vendor,
      model,
    });
    const actual = isJsonRecord(executed.response) ? executed.response.actualModel : undefined;
    const imageReceipt = vendor.key === 'doubao-native-image' && isJsonRecord(executed.response) ? executed.response : undefined;
    const framing = imageReceipt?.aspectMismatch;
    const referenceMismatch = imageReceipt?.referenceMismatch === true;
    const provenance = normalized.result.provenance;
    let reroutedVideo = false;
    if (vendor.key === 'doubao-native-video' && provenance && isJsonRecord(executed.response)) {
      const requested = executed.response.requestedModelName;
      const validName = (name: unknown): name is string => typeof name === 'string' && /^Seedance[ -][a-z0-9. -]{1,72}$/i.test(name);
      if (validName(requested)) {
        // Restore the original job's identity even if the picker has since changed.
        const keyFor = (name: string) => vendor.key + '/' + name.toLowerCase().replace(/\s+/g, '-');
        const requestedModelKey = keyFor(requested);
        const modelKey = validName(actual) ? keyFor(actual) : requestedModelKey;
        reroutedVideo = modelKey !== requestedModelKey;
        normalized.result.provenance = { ...provenance, modelKey,
          ...(validName(actual) ? { modelVersion: actual } : {}),
          params: { ...provenance.params, modelKey, requestedModelKey, requestedModelName: requested } };
      }
    }
    if (vendor.key === 'doubao-native-image' && cached.request.kind === 'image_edit' && provenance &&
        typeof actual === 'string' && /^Seedream \d+(?:\.\d+)?(?: [A-Za-z0-9]+){0,3}$/.test(actual)) {
      const modelKey = vendor.key + '/' + actual.toLowerCase().replaceAll(' ', '-');
      // Keep the requested recipe intact for the next run. This asset's
      // provenance must describe the model on the actual Doubao receipt.
      const billed = { ...provenance, modelKey, modelVersion: actual,
        params: { ...provenance.params, modelKey, requestedModelKey: model.modelKey } };
      normalized.result.provenance = billed;
    }
    const asset = normalized.result.assets[0];
    if (asset?.type === 'image' && referenceMismatch && normalized.result.provenance) {
      const source = normalized.result.provenance;
      source.params = { ...source.params, referenceMismatch: true };
    }
    if (asset?.type === 'image' && isJsonRecord(framing) && normalized.result.provenance) {
      const { requestedAspectRatio, actualAspectRatio, actualWidth, actualHeight } = framing;
      if (typeof requestedAspectRatio === 'string' && typeof actualAspectRatio === 'string'
          && typeof actualWidth === 'number' && actualWidth > 0 && typeof actualHeight === 'number' && actualHeight > 0) {
        asset.width = actualWidth;
        asset.height = actualHeight;
        const source = normalized.result.provenance;
        source.params = { ...source.params, requestedAspectRatio, actualAspectRatio, actualWidth, actualHeight };
      }
    }
    if (normalized.result.status === "succeeded" || normalized.result.status === "failed") {
      // 终态才入日志(轮询 tick 不记);cache.delete 保证单次触发
      traceVendorCompleted(cached.projectId, { runId: taskId, nodeId: cached.nodeId, status: normalized.result.status, assetCount: normalized.result.assets.length });
      // Keep the paid result, but a different framing, reference or video
      // model must not satisfy another request for the original recipe.
      if (!framing && !referenceMismatch && !reroutedVideo) rememberTaskResult(cached.projectId || "", cached.fingerprint, normalized.result);
      taskCache.delete(taskId);
    } else {
      admitTask(taskId, {
        ...cached,
        raw: executed.response,
        providerMeta: {
          ...(cached.providerMeta || {}),
          ...normalized.providerMeta,
        },
      });
    }
    return { vendor: cached.vendor, result: normalized.result };
  }

  const assetUrl = extractAssetUrl(cached.raw);
  if (assetUrl) {
    const type: "image" | "video" | "model3d" = cached.wantedKind === "video" ? "video" : cached.wantedKind === "model3d" ? "model3d" : "image";
    // vendor 提示必须带上：本地 ComfyUI 的产物 URL 是私网 /view，缺它 hardenedFetch 会按 SSRF 拒下载。
    const vendorHint = readCatalog().vendors.find((item) => item.key === cached.vendor);
    const asset = cached.projectId && !shouldDeferTaskAssetLocalization(cached.request)
      ? await localizeTaskAsset(cached.projectId, assetUrl, type, cached.nodeId, vendorHint, String(cached.request.extras?.sceneName || ""), String(cached.request.extras?.nodeTitle || ""))
      : unlocalizedTaskAsset(type, assetUrl);
    taskCache.delete(taskId);
    const lateResult: TaskResult = { id: taskId, kind: cached.request.kind, status: "succeeded", assets: [asset], raw: cached.raw };
    rememberTaskResult(cached.projectId || "", cached.fingerprint, lateResult);
    return { vendor: cached.vendor, result: lateResult };
  }

  return {
    vendor: cached.vendor,
    result: { id: taskId, kind: cached.request.kind, status: "failed", assets: [], raw: taskQueryFailureDetail(cached.raw), error: taskContinuationError(cached.mapping, cached.providerMeta) || '任务没有可取回的结果，请检查原任务。' },
  };
}

/** 提交时 projectId 空窗会毒化整个任务生命周期（cached.projectId 恒空 → 每次轮询都跳过本地化、
 *  终态只存易失 CDN url）。轮询 payload 带的 projectId / 主进程活动项目给它第二次机会。 */
function withProjectIdSecondChance(cached: CachedTask, pollProjectId: string): CachedTask {
  if (cached.projectId) return cached;
  const projectId = pollProjectId || activeTaskProjectFallback();
  return projectId ? { ...cached, projectId } : cached;
}

export async function fetchTaskResult(payload: unknown): Promise<{ vendor: string; result: TaskResult }> {
  const raw = payload as JsonRecord;
  const taskId = trim(raw.taskId);
  const cached = taskCache.get(taskId);
  const resumeDoubao = raw.resumeDoubao === true;
  if (cached) {
    // A desktop receipt may be copied with a canvas. Check caller scope before using
    // the cached request, which otherwise supplies the original project's identity.
    const projectId = trim(raw.projectId), vendor = trim(raw.vendor), kind = trim(raw.taskKind);
    if (projectId && cached.projectId && projectId !== cached.projectId)
      throw new Error('任务与当前项目不匹配，已停止查询。');
    if ((isDoubaoMediaVendor(cached.vendor) || isDoubaoMediaVendor(vendor)) &&
        ((vendor && vendor !== cached.vendor) || (kind && kind !== cached.request.kind)))
      throw new Error('豆包任务与原生成通道或类型不匹配，已停止查询。');
    return executeTaskQuery(taskId, withProjectIdSecondChance(cached, projectId), resumeDoubao);
  }

  // 缓存 miss：先试无状态重建（重启/驱逐后仍能续查的治本点）。重建得了就走同一段 query。
  const rebuilt = rebuildCachedTaskFromPayload(taskId, raw);
  if (rebuilt) {
    // Canvas polling has a bounded free-query retry policy and a recoverable state.
    if (raw.nodeId) return executeTaskQuery(taskId, rebuilt, resumeDoubao);
    try {
      return await executeTaskQuery(taskId, rebuilt, resumeDoubao);
    } catch (error) {
      return { vendor: rebuilt.vendor, result: {
        id: taskId, kind: rebuilt.request.kind, status: 'failed', assets: [],
        raw: { code: 'task_query_failed', retryable: true },
        error: '原任务查询或下载未完成，可继续找回，无需重新生成：' + (error instanceof Error ? error.message : String(error)),
      } };
    }
  }

  // 区分两种 miss：曾受理但被驱逐/过期(可能 vendor 侧已完成) vs 真·未知 id（修 P1）。
  const miss = classifyTaskCacheMiss(taskId, wasTaskAdmitted(taskId));
  return {
    vendor: trim(raw.vendor),
    result: {
      id: taskId,
      kind: (raw.taskKind as ProfileKind) || "text_to_image",
      status: miss.status,
      assets: [],
      raw: miss.raw,
      error: miss.error,
    },
  };
}
