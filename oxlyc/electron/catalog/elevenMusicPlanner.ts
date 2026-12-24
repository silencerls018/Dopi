import { apiSecret, elevenRequest, ElevenConnectionError, sameElevenAccess } from "./elevenAccess";
import { elevenLabsCredential } from "./elevenLabsCatalog";
import { BUILTIN_MUSIC_MODELS } from "./elevenLabsSchema";
import { buildArrangement, musicDuration, readArrangement, type PlanRequest } from "./elevenMusicArrangement";
import { elevenLabsHttpError } from "./elevenLabsErrors";

/** Free planning only. Audio generation and uploads always use the paid task pipeline. */
export async function composeElevenPlan(value: PlanRequest) {
  if (!BUILTIN_MUSIC_MODELS.includes(value?.model)) throw new Error("请选择支持编曲的音乐模型。");
  if (typeof value.prompt !== "string" || !value.prompt.trim() || value.prompt.length > 4100)
    throw new Error("请填写 1–4100 字的编曲要求。");
  const body = {
    model_id: value.model,
    prompt: value.prompt.trim(),
    ...(value.duration == null ? {} : { music_length_ms: musicDuration(value.duration) }),
    ...(value.source ? { source_composition_plan: buildArrangement(value.model, value.source) } : {}),
  };
  const key = elevenLabsCredential();
  const response = await elevenRequest(key,
    "/v1/music/plan" + (value.privateMode === true ? "?enable_logging=false" : ""),
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(120000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  ).catch(error => {
    if (error instanceof ElevenConnectionError) throw error;
    throw new Error("无法获取编曲方案，请检查网络后重试。");
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(elevenLabsHttpError(response.status, result, [apiSecret(key)]));
  if (!sameElevenAccess(key, elevenLabsCredential())) throw new Error("音乐账号已切换，请重新生成方案。");
  return readArrangement(result);
}
