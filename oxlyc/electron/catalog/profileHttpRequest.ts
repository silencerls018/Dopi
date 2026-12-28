// 生成 profile 请求的构造层（从 runtime 抽出，减负 giant shell + 让 JSON/multipart 两路共用同一份构造）。
// wizard 测试与生产同一份；params 经 taskTemplateParams 归一。TaskRequest 走 type-only 回引（编译期擦除，不成环）。

import { isDeepStrictEqual } from "node:util";
import { buildTemplateContext, buildHttpRequest, type AuthType, type JsonRecord } from "../ai/requestPipeline";
import { extractVendorExtraHeaders } from "./catalogStore";
import { taskTemplateParams } from "./taskParams";
import { applyParamMap, type ParamMap } from "./paramTranslate";
import { NEWAPI_IMAGE_EDIT_OP } from "./newapiTransport";
import { isJsonRecord } from "../jsonUtils";
import { requestedImageRatio } from "./requestedImageRatio";
import { runningHubImageRatioOperation } from "./runninghubImageRatio";
import { MODELSCOPE_EDIT_TEMPLATE } from "./modelscopeImages";
import { isRequestedImageRatio, portraitPixelSize } from "../shared/imagePortraitRatios";
import type { HttpOperation, Model, Vendor } from "./types";
import type { TaskRequest } from "../runtime";
import { record } from './elevenLabsSchema';
import { protocolParameterValues } from './protocolParameterValues';

/** 共享 requestPipeline context 构造。铁律翻译层：渲染 body 前按 codec 的 paramMap 把档案中性参数译成该站 wire 字段。 */
export function templateContext(
  request: TaskRequest,
  model: Model,
  apiKey: string,
  providerMeta: JsonRecord = {},
  paramMap?: ParamMap,
): JsonRecord {
  return buildTemplateContext({
    request: request as unknown as JsonRecord,
    params: applyParamMap(paramMap, protocolParameterValues(model, taskTemplateParams(request)), request.kind),
    model: model as unknown as JsonRecord,
    modelKey: model.modelAlias || model.modelKey,
    apiKey,
    providerMeta,
  });
}

/** Apply optional output dimensions to the built-in templates, including persisted copies. */
function imageOperation(vendor: string, operation: HttpOperation, request: TaskRequest): HttpOperation {
  if (vendor === "runninghub") return runningHubImageRatioOperation(operation, request);
  const selected = request.extras?.aspect_ratio;
  if (vendor === "modelscope" && request.kind === "image_edit" && isRequestedImageRatio(selected)
    && operation.method === MODELSCOPE_EDIT_TEMPLATE.method && operation.path === MODELSCOPE_EDIT_TEMPLATE.path
    && isJsonRecord(operation.body) && isDeepStrictEqual(operation.body, MODELSCOPE_EDIT_TEMPLATE.body)) {
    return { ...operation, body: { ...operation.body, size: portraitPixelSize(selected, 1024 ** 2) } };
  }
  if (operation.path !== NEWAPI_IMAGE_EDIT_OP.path) return operation;
  const ratio = requestedImageRatio(request.kind, request.extras);
  const body = operation.body;
  if (!ratio || !isJsonRecord(body) || "image_config" in body || !isDeepStrictEqual(body, NEWAPI_IMAGE_EDIT_OP.body)) return operation;
  return { ...operation, body: { ...body, image_config: { aspect_ratio: ratio } } };
}

/** 从 (vendor, model, request, operation) 构造一次 profile HTTP 请求（method/url/headers/query/body + 脱敏 preview）。
 *  extraHeaders（relay/网关自定义鉴权头）透传进 profile 路径（与文本路径同源）。 */
export function buildProfileHttpRequest(input: {
  vendor: Vendor;
  model: Model;
  apiKey: string;
  request: TaskRequest;
  operation: HttpOperation;
  providerMeta?: JsonRecord;
}): {
  method: string;
  url: string;
  headers: Record<string, string>;
  query: Record<string, unknown>;
  body: unknown;
  preview: unknown;
} {
  const deletedVoices = record(record(input.model.meta).elevenLabs).deletedVoiceIds;
  if (input.vendor.key === 'elevenlabs' && Array.isArray(deletedVoices) && deletedVoices.includes(taskTemplateParams(input.request).voice_id))
    throw new Error('所选 ElevenLabs 音色已删除，请重新选择音色后生成。已有配音文件不受影响。');
  const extraHeaders = extractVendorExtraHeaders(input.vendor);
  return buildHttpRequest({
    baseUrl: String(input.vendor.baseUrlHint || ""),
    authType: input.vendor.authType as AuthType,
    authHeaderName: input.vendor.authHeader ?? undefined,
    apiKey: input.apiKey,
    context: templateContext(input.request, input.model, input.apiKey, input.providerMeta || {}, input.operation.paramMap),
    operation: imageOperation(input.vendor.key, input.operation, input.request),
    ...(extraHeaders ? { extraHeaders } : {}),
  });
}
