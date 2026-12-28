import { isDeepStrictEqual } from "node:util";
import { renderTemplateValue } from "../ai/requestPipeline";
import { hardenedFetch } from "../hardenedFetch";
import { firstString, isJsonRecord, type JsonRecord } from "../jsonUtils";
import type { TaskRequest } from "../runtime";
import { readCatalog } from "./catalogStore";
import { templateContext } from "./profileHttpRequest";
import { RUNNINGHUB_HDR, RUNNINGHUB_VENDOR_SEED } from "./runninghubShared";
import { runningHubAccessDenied, runningHubCredentialIdentity } from "./runninghubAccess";
import { RUNNINGHUB_IMAGE_CURATED_MAPPINGS } from "./runninghubImages";
import { isRequestedRatioControl } from "./requestedImageRatio";
import { runningHubImageRatioOperation } from "./runninghubImageRatio";
import { rhRecord, type RunningHubSchema } from "./runninghubSchema";
import { selectRunningHubTaskMapping } from "./runninghubTaskMapping";
import { RUNNINGHUB_VIDEO_CURATED_MAPPINGS } from "./runninghubVideos";
import { decryptApiKeyRecord } from "./secrets";
import { applyHeadlessParamDefaults, hasImageEditReferences } from "./taskParams";
import { billingKindForTaskKind, selectExecutableModel, type Mapping, type Model } from "./types";

type Quote = { amount: number; unit: string; free?: boolean; remainingFree?: number };
const curated = [
  ...RUNNINGHUB_IMAGE_CURATED_MAPPINGS,
  ...RUNNINGHUB_VIDEO_CURATED_MAPPINGS,
];
const routes = {
  text_to_image: /^text-to-image(?:-[\w.]+)*$/,
  text_to_video: /^(?:text-to-video(?:-[\w.]+)*|t2v-(?:pro|standard))$/,
};
const placeholder = "A blue sky";
const dimensions = /^(?:auto|\d{2,5}[x*]\d{2,5})$/i;

/** For built-ins without a live parameter schema, allow only the known scalar controls. */
function curatedValue(key: string, value: unknown): boolean {
  switch (key) {
    case "aspectRatio":
    case "ratio":
      return /^(?:auto|adaptive|\d+(?:\.\d+)?:\d+)$/.test(String(value));
    case "size":
      return dimensions.test(String(value));
    case "resolution":
      return /^(?:\d+(?:\.\d+)?[kp]|hd|fhd)$/i.test(String(value));
    case "duration":
      return /^[1-9]\d{0,7}$/.test(String(value));
    case "quality":
      return ["auto", "low", "medium", "high", "xhigh"].includes(String(value));
    default:
      return typeof value === "boolean";
  }
}

function previewBody(request: TaskRequest, model: Model, mapping: Mapping): JsonRecord | null {
  const { create, taskKind } = mapping;
  if (
    !Object.hasOwn(routes, taskKind) ||
    !/^\/(?:[\w-][\w.-]*\/)+[\w.-]+$/.test(create.path) ||
    !routes[taskKind as keyof typeof routes].test(create.path.split("/").at(-1)!) ||
    create.method !== "POST" ||
    create.process ||
    create.multipart ||
    create.pathFrom ||
    create.query ||
    create.paramMap ||
    create.request_transform ||
    !isDeepStrictEqual(create.headers, RUNNINGHUB_HDR) ||
    !isJsonRecord(create.body) ||
    create.body.prompt !== "{{request.prompt}}"
  )
    return null;

  const meta = rhRecord(model.meta);
  const schema = meta.runninghubSchema as RunningHubSchema | undefined;
  const endpoint =
    create.catalogSource === "runninghub-registry" && schema?.version === 1 && schema.modelKey === model.modelKey
      ? schema.endpoints.find((e) => "/" + e.endpoint === create.path && e.kind === model.kind)
      : undefined;
  if (
    !endpoint &&
    !curated.some(
      (row) =>
        row.id === mapping.id &&
        row.modelKey === model.modelKey &&
        row.taskKind === taskKind &&
        row.create.path === create.path &&
        isDeepStrictEqual(row.create.body, create.body),
    )
  )
    return null;

  // Mirror runTask's defaults and exact field projection. Never localize assets, execute a transform,
  // render an API key into the body, or send the user's text during an unattended preview.
  const extras = applyHeadlessParamDefaults(
    request.extras,
    meta.archetypeId as string | undefined,
    taskKind,
    "runninghub",
    create.defaultParams,
  );
  const safe = { ...request, extras, prompt: placeholder, negativePrompt: undefined };
  const projected = runningHubImageRatioOperation(create, safe);
  const body = renderTemplateValue(projected.body, templateContext(safe, model, ""));
  if (!isJsonRecord(body)) return null;
  const result: JsonRecord = { prompt: placeholder };
  for (const [key, value] of Object.entries(body)) {
    if (key === "prompt" || key === "negativePrompt" || key === "texturePrompt" || key === "safetyIdentifier") continue;
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "boolean" && typeof value !== "number" && typeof value !== "string") return null;
    if ((key === "duration" && !(Number(value) > 0)) || (key === "sequentialImageGeneration" && value !== "disabled"))
      return null;
    if (projected !== create && (key === "width" || key === "height")) {
      // These numbers are derived locally from the selected ratio and tier, never raw user input.
      if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 8192) return null;
    } else if (endpoint) {
      const control = endpoint.mode.params.find((p) => p.key === key);
      if (!control || create.body[key] !== "{{request.extras." + key + "}}") return null;
      if (control.type === "select") {
        if (
          (!control.options.some((o) => o.value === value) &&
            !isRequestedRatioControl(endpoint.kind, control, value)) ||
          (typeof value === "string" && !/^[\w.\-:*]{1,64}$/.test(value))
        )
          return null;
      } else if (control.type === "number") {
        if (
          typeof value !== "number" ||
          !Number.isFinite(value) ||
          value < (control.min ?? -Infinity) ||
          value > (control.max ?? Infinity) ||
          (control.step === 1 && !Number.isInteger(value))
        )
          return null;
      } else if (key !== "size" || !dimensions.test(String(value))) return null;
    } else if (!curatedValue(key, value)) return null;
    result[key] = value;
  }
  return result;
}

function quote(data: unknown): Quote | null {
  if (
    !isJsonRecord(data) ||
    (data.errorCode !== undefined && !["", "0"].includes(String(data.errorCode))) ||
    data.errorMessage ||
    data.success === false ||
    (data.code !== undefined && !["0", "200"].includes(String(data.code)))
  )
    return null;
  const { estimatedPrice, currency, isFreeThisCall, remainingFreeLimitCount } = data;
  if (
    typeof estimatedPrice !== "number" ||
    !Number.isFinite(estimatedPrice) ||
    estimatedPrice < 0 ||
    typeof currency !== "string" ||
    !/^[A-Z]{3}$/.test(currency)
  )
    return null;
  if (isFreeThisCall === true) {
    const valid =
      typeof remainingFreeLimitCount === "number" &&
      Number.isSafeInteger(remainingFreeLimitCount) &&
      remainingFreeLimitCount >= 0;
    return { amount: 0, unit: currency, free: true, ...(valid ? { remainingFree: remainingFreeLimitCount } : {}) };
  }
  return estimatedPrice > 0 ? { amount: estimatedPrice, unit: currency } : null;
}

// https://www.runninghub.cn/runninghub-api-doc-cn/api-454850620
export async function runningHubPricePreview(request: TaskRequest): Promise<Quote | null> {
  try {
    if (!Object.hasOwn(routes, request.kind) || hasImageEditReferences(request)) return null;
    const state = readCatalog();
    const vendor = state.vendors.find((v) => v.key === "runninghub" && v.enabled);
    const base = RUNNINGHUB_VENDOR_SEED.baseUrl;
    if (
      vendor?.baseUrlHint?.replace(/\/+$/, "") !== base ||
      vendor.authType !== "bearer" ||
      runningHubAccessDenied(state)
    )
      return null;
    const modelKey = firstString(request.extras?.modelKey, request.extras?.modelAlias);
    const model = selectExecutableModel(state.models, "runninghub", modelKey, billingKindForTaskKind(request.kind));
    if (!model || model.customCall?.script || model.modelKey !== modelKey) return null;
    const mapping = selectRunningHubTaskMapping(state.mappings, model, request.kind, modelKey);
    if (!mapping || mapping.modelKey !== modelKey) return null;
    const body = previewBody(request, model, mapping);
    if (!body) return null;
    const identity = runningHubCredentialIdentity(state);
    if (!identity) return null;
    const apiKey = decryptApiKeyRecord(state.apiKeysByVendor.runninghub);
    if (!apiKey) return null;
    const response = await hardenedFetch(base + "/price-preview" + mapping.create.path, {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body,
      timeoutMs: 8_000,
      maxBytes: 64 * 1024,
      allowContentTypes: ["application/json"],
      allowRedirect: false,
    });
    if (response.status !== 200 || response.truncated || runningHubCredentialIdentity(readCatalog()) !== identity)
      return null;
    return quote(JSON.parse(response.bytes.toString("utf8")));
  } catch {
    // The optional preview must not expose credentials, retry the real generation route or block a task.
    return null;
  }
}
