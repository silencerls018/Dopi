import { extractTaskId as extractTaskIdShared } from "../ai/requestPipeline";
import { localizedTaskAssetFileName, probeLocalizedDurationSeconds } from "../assets/localizedAsset";
import { importRemoteAsset } from "../assets/projectAssetStore";
import { trustedLocalOutputOrigin } from "../catalog/assetLocalization";
import type { BillingModelKind, HttpOperation, Mapping, Model, Vendor } from "../catalog/types";
import { firstString, isJsonRecord, type JsonRecord } from "../jsonUtils";
import { scheduleTechnicalReview } from "../review/reviewTrace";
import type { TaskRequest, TaskResult } from "../runtime";
import { sixhomeShot4kDelivery } from "../shared/sixhomeShot4k";
import { buildTaskProvenance } from "../vendor/provenance";
import { shouldDeferTaskAssetLocalization, unlocalizedTaskAsset } from "./activeProjectFallback";
import { extractAssetUrl } from "./assetUrlExtract";
import {
  collectAssetUrls,
  firstMappedString,
  providerMetaFromResponse,
  taskFailureMessageFromResponse,
  taskStatusFromResponse,
  valuesFromMapping,
} from "./responseParsing";
import { applyResponseTransform } from "./responseTransforms";

export async function localizeTaskAsset(
  projectId: string,
  assetUrl: string,
  type: "image" | "video" | "audio" | "model3d",
  nodeId?: string, vendor?: Pick<Vendor, "key" | "baseUrlHint">, sceneName?: string, nodeTitle?: string,
  preferredFileName?: string,
  shotBlocking4kDelivery = false,
): Promise<TaskResult["assets"][number]> {
  const imported = (await importRemoteAsset({
    projectId,
    url: assetUrl,
    kind: "generated",
    ownerNodeId: nodeId || null,
    fileName: localizedTaskAssetFileName(type, assetUrl),
    nodeTitle,
    preferredFileName,
    sceneName: sceneName || null,
  }, { trustedPrivateOrigin: trustedLocalOutputOrigin(vendor) || undefined, shotBlocking4kDelivery })) as {
    id?: string; name?: string; data?: { url?: string; absolutePath?: string; width?: number; height?: number }
  };
  const durationSeconds = await probeLocalizedDurationSeconds(type, imported.data?.absolutePath);
  if (type === "image" || type === "video")
    scheduleTechnicalReview({
      projectId,
      nodeId,
      absolutePath: String(imported.data?.absolutePath || ""),
      assetUrl: String(imported.data?.url || assetUrl),
      type,
    }); // S4-2b:落地技术自检,仅图像/视频（3D 模型不送 VLM）
  return {
    type,
    url: String(imported.data?.url || assetUrl),
    thumbnailUrl: type === "image" ? String(imported.data?.url || assetUrl) : null,
    assetId: imported.id || null,
    assetName: imported.name || null,
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    ...(shotBlocking4kDelivery && imported.data?.width && imported.data.height ? {width:imported.data.width, height:imported.data.height} : {}),
    // 原始 CDN URL 留存：任何 vendor 都能直接使用，不需要再上传或转 base64。
    providerUrl: /^https?:\/\//i.test(assetUrl) ? assetUrl : null,
  };
}

/** 归一上游响应成 TaskResult：命名响应变换（可选）→ 点路径 mapping（kie 等返 JSON 字符串已透明 parse）。 */
export async function buildProfileTaskResult(input: {
  response: unknown;
  mapping: Mapping;
  operation: HttpOperation;
  request: TaskRequest;
  taskIdFallback: string;
  wantedKind: BillingModelKind;
  projectId?: string;
  nodeId?: string;
  /** S4-1:provenance 统一在本出口写(修主路径漏写根因),需要 vendor/model。 */
  vendor?: Vendor;
  model?: Model;
}): Promise<{ result: TaskResult; providerMeta: JsonRecord }> {
  // 命名响应变换（P4，如 ComfyUI /history 归一）：response_mapping 前对 raw response 应用一次；未声明→原样。
  const response = applyResponseTransform(input.operation.response_transform, input.response, {
    wantedKind: input.wantedKind,
    baseUrl: String(input.vendor?.baseUrlHint || ""),
  });
  const { response_mapping: rawResponseMapping, provider_meta_mapping: rawMetaMapping } = input.operation;
  const responseMapping = isJsonRecord(rawResponseMapping) ? rawResponseMapping : null;
  const providerMetaMapping = isJsonRecord(rawMetaMapping) ? rawMetaMapping : null;
  const providerMeta = providerMetaFromResponse(response, providerMetaMapping);
  const taskId = firstString(
    firstMappedString(response, responseMapping, "task_id"),
    providerMeta.task_id,
    providerMeta.query_id,
    extractTaskIdShared(response),
    input.taskIdFallback,
  );
  const mappedAssetValues = ["assets", "image_url", "video_url", "audio_url", "model_url"].flatMap((key) =>
    valuesFromMapping(response, responseMapping, key),
  );
  const assetUrls = Array.from(
    new Set([...mappedAssetValues.flatMap(collectAssetUrls), ...collectAssetUrls(extractAssetUrl(response))]),
  );
  const status = taskStatusFromResponse(response, responseMapping, input.mapping.statusMapping, assetUrls);
  const type: "image" | "video" | "audio" | "model3d" =
    input.wantedKind === "video" ? "video" : input.wantedKind === "audio" ? "audio" : input.wantedKind === "model3d" ? "model3d" : "image";
  // 通道可选地给成品起名（response_mapping.asset_name）：6home 给的是**节点的文件名**。
  const assetFileName = firstMappedString(response, responseMapping, "asset_name");
  const shot4k = type === 'image' && sixhomeShot4kDelivery(input.vendor?.key, input.request);
  const assets = input.projectId && (shot4k || !shouldDeferTaskAssetLocalization(input.request))
    ? await Promise.all(assetUrls.map((url) => localizeTaskAsset(input.projectId || "", url, type, input.nodeId, input.vendor,
      String(input.request.extras?.sceneName || ""), String(input.request.extras?.nodeTitle || ""), assetFileName || undefined, shot4k)))
    : assetUrls.map((url) => ({ ...unlocalizedTaskAsset(type, url), ...(assetFileName ? { assetName: assetFileName } : {}) }));
  return {
    providerMeta,
    result: {
      id: taskId,
      kind: input.request.kind,
      status,
      assets,
      raw: input.response,
      ...(status === "failed" ? { error: taskFailureMessageFromResponse(response, responseMapping) } : {}),
      // S4-1:profile 主路径补 provenance(与 fallback 共用 buildTaskProvenance,单一真相)。
      ...(status === "succeeded" && input.vendor && input.model
        ? {
            provenance: buildTaskProvenance({
              vendor: input.vendor,
              model: input.model,
              request: input.request,
              vendorRequestId: taskId,
            }),
          }
        : {}),
    },
  };
}
