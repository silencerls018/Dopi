import type { CrewContractIssue, CrewFinalPayload, CrewFinalPromptPayload } from "./crewContracts";
import { parseFinalVideoPromptPackage, type VideoPromptReferenceAsset } from "./videoPromptPackage";
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
export { VIDEO_PROMPT_SECTION_HEADINGS } from "./videoPromptPackage";

const FINAL_RESULT_KEYS = ["first_actor", "prompt", "schema", "script_title"];
const HAN_CHARACTER = /\p{Script=Han}/u;
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function report(issues: CrewContractIssue[], code: string, path: string, message: string, taskId: string): void {
  issues.push({ code, path, message, taskId });
}

function parseBareJsonObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null;
  const source = value.trim();
  if (!source.startsWith("{") || !source.endsWith("}")) return null;
  try {
    const parsed: unknown = JSON.parse(source);
    return isRecord(parsed) ? normalizeCrewDelivery(parsed) : null;
  } catch {
    return null;
  }
}

function decodeLooseJsonString(source: string): string | null {
  let output = "";
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character !== "\\") {
      output += character;
      continue;
    }
    const escaped = source[index + 1];
    if (escaped === undefined) return null;
    index += 1;
    const simple: Record<string, string> = {
      '"': '"',
      "\\": "\\",
      "/": "/",
      b: "\b",
      f: "\f",
      n: "\n",
      r: "\r",
      t: "\t",
    };
    if (escaped in simple) {
      output += simple[escaped];
      continue;
    }
    if (escaped !== "u") return null;
    const hex = source.slice(index + 1, index + 5);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
    output += String.fromCharCode(Number.parseInt(hex, 16));
    index += 4;
  }
  return output;
}

/**
 * Recover the one mechanical failure models commonly make in the fixed
 * final-prompt/v1 envelope: leaving dialogue quotes inside the final prompt
 * unescaped. The four-key order and scalar identity fields remain strict;
 * arbitrary JSON is never repaired or guessed.
 */
function recoverFixedFinalPromptEnvelope(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null;
  const source = value.trim();
  const header = source.match(
    /^\{\s*"schema"\s*:\s*"final-prompt\/v1"\s*,\s*"script_title"\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*"first_actor"\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*"prompt"\s*:\s*"/s,
  );
  const suffix = source.match(/"\s*\}\s*$/s);
  if (!header || !suffix || suffix.index === undefined || suffix.index < header[0].length) return null;
  let scriptTitle: unknown;
  let firstActor: unknown;
  try {
    scriptTitle = JSON.parse(header[1]);
    firstActor = JSON.parse(header[2]);
  } catch {
    return null;
  }
  const prompt = decodeLooseJsonString(source.slice(header[0].length, suffix.index));
  if (prompt === null) return null;
  return { schema: "final-prompt/v1", script_title: scriptTitle, first_actor: firstActor, prompt };
}

export function parseFinalPayload(
  result: unknown,
  issues: CrewContractIssue[],
  taskId: string,
  taskKind?: string,
  referenceAssets?: readonly VideoPromptReferenceAsset[],
  brief?: import('./crewContractTypes').CrewBriefContract,
): CrewFinalPayload | null {
  if (taskKind === "video_prompt") {
    const normalized = parseBareJsonObject(result);
    return parseFinalVideoPromptPackage(normalized ? JSON.stringify(normalized) : result, issues, taskId, referenceAssets,
      { deliveryFirst: brief?.delivery_policy === 'delivery-first/v1', blockingPlan: brief?.blocking_plan });
  }
  const record = parseBareJsonObject(result) ?? recoverFixedFinalPromptEnvelope(result);
  if (!record) {
    report(issues, "final_result_json", "finalTask.result", "最终 result 必须是无 Markdown 围栏的 JSON 对象", taskId);
    return null;
  }
  const keys = Object.keys(record).sort();
  const keysValid =
    keys.length === FINAL_RESULT_KEYS.length && keys.every((key, index) => key === FINAL_RESULT_KEYS[index]);
  if (!keysValid) {
    report(
      issues,
      "final_result_keys",
      "finalTask.result",
      "final-prompt/v1 必须恰好包含 schema、script_title、first_actor、prompt 四个键",
      taskId,
    );
  }
  if (record.schema !== "final-prompt/v1") {
    report(issues, "final_result_schema", "finalTask.result.schema", "最终 schema 必须是 final-prompt/v1", taskId);
  }
  const identityValid = typeof record.script_title === "string" && typeof record.first_actor === "string";
  if (!identityValid) {
    report(
      issues,
      "final_result_identity",
      "finalTask.result",
      "script_title 与 first_actor 必须是字符串（未知时为空字符串）",
      taskId,
    );
  }
  const promptValid = typeof record.prompt === "string" && Boolean(record.prompt.trim());
  const chineseValid = promptValid && HAN_CHARACTER.test(record.prompt as string);
  if (!promptValid) {
    report(issues, "final_prompt_empty", "finalTask.result.prompt", "最终 prompt 不得为空", taskId);
  } else if (!chineseValid) {
    report(issues, "final_prompt_not_chinese", "finalTask.result.prompt", "最终 prompt 必须包含中文内容", taskId);
  }
  if (
    !keysValid ||
    record.schema !== "final-prompt/v1" ||
    !identityValid ||
    !promptValid ||
    !chineseValid
  )
    return null;
  return record as CrewFinalPromptPayload;
}

export function resolvedDecisionIds(metadata: Record<string, unknown>): Set<string> {
  const resolutions = metadata.resolutions;
  const ids = new Set<string>();
  if (Array.isArray(resolutions)) {
    for (const item of resolutions) {
      if (!isRecord(item)) continue;
      const id = text(item.decision_id);
      const resolution = text(item.resolution);
      if (id && resolution) ids.add(id);
    }
  } else if (isRecord(resolutions)) {
    for (const [id, value] of Object.entries(resolutions)) {
      const resolution = typeof value === "string" ? value.trim() : isRecord(value) ? text(value.resolution) : "";
      if (id.trim() && resolution) ids.add(id.trim());
    }
  }
  return ids;
}
