import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseFinalVideoPromptPackage, videoPromptVariantText } from "./videoPromptPackage";
import type { FinalVideoPromptPackage } from "./videoPromptPackage";
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
import { crewAcceptanceEnabled } from './crewAcceptance';
import { DEFAULT_PROMPT_TARGET_DURATION_SECONDS, promptTargetDurationSeconds, promptVariantKey, promptVariantKeys, promptVariantLabel, selectedPromptVariant, type PromptVariantKey } from '../shared/promptDuration';
import {
  finalPromptArtifactFileName,
  sanitizePromptPathSegment,
  singlePromptMarkdown,
} from "./promptMarkdown";

export type FinalPromptPayload = {
  schema: "final-prompt/v1";
  script_title: string;
  first_actor: string;
  prompt: string;
};

export type ExportableFinalPromptPayload = FinalPromptPayload | FinalVideoPromptPackage;
export type FinalPromptArtifactKey = "single" | PromptVariantKey;
export type FinalPromptArtifact = { key: FinalPromptArtifactKey; filenameLabel: string; content: string };

export type AtomicWriteResult =
  | { ok: true; path: string; sha256: string; unchanged: boolean }
  | { ok: false; path: string; error: string };

const FINAL_PROMPT_KEYS = new Set(["schema", "script_title", "first_actor", "prompt"]);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function sha256Text(value: string | Buffer): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/**
 * Parse the exact director hand-off contract. Markdown fences, arrays, unknown
 * properties, missing keys, and incorrectly typed properties are rejected on purpose:
 * only a real `final-prompt/v1` result is eligible for automatic disk writes.
 * The prompt itself is returned byte-for-byte as decoded from JSON; this layer
 * never translates or rewrites Chinese prompt content.
 */
export function parseFinalPromptResult(result: string, env: NodeJS.ProcessEnv = process.env): ExportableFinalPromptPayload | null {
  const acceptanceEnabled = crewAcceptanceEnabled(env);
  try {
    const parsed: unknown = JSON.parse(result);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      try { result = JSON.stringify(normalizeCrewDelivery(parsed as Record<string, unknown>)); }
      catch (error) { if (acceptanceEnabled) throw error; }
    }
  } catch { return null; }
  if (!acceptanceEnabled) return parseUncheckedFinalPrompt(result);
  // Saved v2 deliveries remain readable/exportable. New v3 cards still enforce
  // their current schema at submission; history does not require both variants.
  if (JSON.parse(result).schema === 'final-video-prompts/v2') return parseUncheckedFinalPrompt(result);
  const videoPackage = parseFinalVideoPromptPackage(result, [], "prompt-export");
  if (videoPackage) return videoPackage;
  let value: unknown;
  try {
    value = JSON.parse(result.trim());
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== FINAL_PROMPT_KEYS.size || keys.some((key) => !FINAL_PROMPT_KEYS.has(key))) return null;
  if (record.schema !== "final-prompt/v1") return null;
  if (typeof record.prompt !== "string" || !record.prompt.trim()) return null;
  if (typeof record.script_title !== "string" || typeof record.first_actor !== "string") return null;
  return {
    schema: "final-prompt/v1",
    script_title: record.script_title.trim(),
    first_actor: record.first_actor.trim(),
    prompt: record.prompt,
  };
}

/** Decode enough structure to write files; do not judge wording, references or coverage. */
export function parseUncheckedFinalPrompt(result: string): ExportableFinalPromptPayload | null {
  const record = JSON.parse(result);
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (typeof record.script_title !== 'string' || typeof record.first_actor !== 'string') return null;
  if (record.schema === 'final-prompt/v1') {
    return typeof record.prompt === 'string' && record.prompt.trim() ? record : null;
  }
  if (!['final-video-prompts/v2', 'final-video-prompts/v3'].includes(record.schema) || !record.variants) return null;
  const variants = promptVariantKeys(record.variants);
  const selected = selectedPromptVariant(record);
  if (!variants.length || (record.schema === 'final-video-prompts/v3' && !selected)) return null;
  if (record.target_duration_seconds !== undefined && promptTargetDurationSeconds(record.target_duration_seconds) === null) return null;
  for (const variant of variants) {
    const units = record.variants[variant];
    if (!Array.isArray(units) || !units.length || units.some(unit => !unit ||
      typeof unit.prompt !== 'string' || !unit.prompt.trim() || typeof unit.unit_id !== 'string' ||
      promptTargetDurationSeconds(unit.duration_seconds) === null ||
      !Array.isArray(unit.shot_ids) || !unit.shot_ids.length || unit.shot_ids.some((id: unknown) => typeof id !== 'string'))) return null;
  }
  return { ...record, shots: Array.isArray(record.shots) ? record.shots : [],
    ...(selected ? { target_duration_seconds: selected.targetDurationSeconds } : {}),
    staging_assets: Array.isArray(record.staging_assets) ? record.staging_assets : [],
    delivery_warnings: Array.isArray(record.delivery_warnings)
      ? record.delivery_warnings.filter((value: unknown) => typeof value === 'string') : [] };
}

/** Make one portable Windows path segment without touching the source text. */
export function sanitizeWindowsPathSegment(value: string, fallback: string, maxLength = 80): string {
  return sanitizePromptPathSegment(value, fallback, maxLength);
}

export function finalPromptText(payload: FinalPromptPayload): string {
  return singlePromptMarkdown(payload.prompt);
}

export function finalPromptArtifacts(payload: ExportableFinalPromptPayload): FinalPromptArtifact[] {
  if (payload.schema === "final-video-prompts/v3" || payload.schema === "final-video-prompts/v2") {
    const selected = selectedPromptVariant(payload);
    const legacyKeys = promptVariantKeys(payload.variants);
    const preferred = promptVariantKey(payload.target_duration_seconds ?? DEFAULT_PROMPT_TARGET_DURATION_SECONDS);
    const key = selected?.key ?? (legacyKeys.includes(preferred) ? preferred : legacyKeys[0]);
    if (!key || (payload.schema === 'final-video-prompts/v3' && !selected)) return [];
    return [{ key, filenameLabel: promptVariantLabel(key), content: videoPromptVariantText(payload, key) }];
  }
  if (payload.schema === "final-prompt/v1") {
    return [{ key: "single", filenameLabel: "", content: finalPromptText(payload) }];
  }
  return [];
}

export function buildFinalPromptRelativePath(input: {
  taskId: string;
  taskTitle: string;
  payload: ExportableFinalPromptPayload;
  filenameLabel?: string;
}): string {
  const folderName = sanitizeWindowsPathSegment(
    input.payload.script_title || input.payload.first_actor || "",
    "未命名剧本",
    80,
  );
  return path.join(folderName, finalPromptArtifactFileName({
    taskId: input.taskId,
    taskTitle: input.taskTitle,
    filenameLabel: input.filenameLabel,
  }));
}

export function buildFinalPromptDestinationPaths(input: {
  taskId: string;
  taskTitle: string;
  payload: ExportableFinalPromptPayload;
  projectRoot: string;
  desktopRoot: string;
}): { project: string; desktop: string } {
  const relativePath = buildFinalPromptRelativePath(input);
  return {
    project: path.join(path.resolve(input.projectRoot), ".oxlyc", "prompts", relativePath),
    desktop: path.join(path.resolve(input.desktopRoot), relativePath),
  };
}


export function buildFinalPromptArtifactDestinationPaths(input: {
  taskId: string;
  taskTitle: string;
  payload: ExportableFinalPromptPayload;
  projectRoot: string;
  desktopRoot: string;
}): { project: Record<FinalPromptArtifactKey, string>; desktop: Record<FinalPromptArtifactKey, string> } {
  const project = {} as Record<FinalPromptArtifactKey, string>;
  const desktop = {} as Record<FinalPromptArtifactKey, string>;
  for (const artifact of finalPromptArtifacts(input.payload)) {
    const relativePath = buildFinalPromptRelativePath({
      taskId: input.taskId,
      taskTitle: input.taskTitle,
      payload: input.payload,
      filenameLabel: artifact.filenameLabel,
    });
    project[artifact.key] = path.join(path.resolve(input.projectRoot), ".oxlyc", "prompts", relativePath);
    desktop[artifact.key] = path.join(path.resolve(input.desktopRoot), relativePath);
  }
  return { project, desktop };
}

export function fileMatchesSha256(filePath: string, expectedSha256: string): boolean {
  try {
    return sha256Text(fs.readFileSync(filePath)) === expectedSha256;
  } catch {
    return false;
  }
}

/**
 * Write in the destination directory, fsync the temporary file, atomically
 * rename it into place, then read it back and verify its SHA-256.
 */
export function writeFileAtomicVerified(filePath: string, content: string): AtomicWriteResult {
  const destination = path.resolve(filePath);
  const expectedSha256 = sha256Text(Buffer.from(content, "utf8"));
  if (fileMatchesSha256(destination, expectedSha256)) {
    return { ok: true, path: destination, sha256: expectedSha256, unchanged: true };
  }

  const folder = path.dirname(destination);
  const tempPath = path.join(folder, `.${path.basename(destination)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  let descriptor: number | undefined;
  try {
    fs.mkdirSync(folder, { recursive: true });
    descriptor = fs.openSync(tempPath, "wx", 0o600);
    fs.writeFileSync(descriptor, content, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(tempPath, destination);
    const actualSha256 = sha256Text(fs.readFileSync(destination));
    if (actualSha256 !== expectedSha256) {
      throw new Error(`SHA-256 read-back mismatch for ${destination}`);
    }
    return { ok: true, path: destination, sha256: actualSha256, unchanged: false };
  } catch (error) {
    return { ok: false, path: destination, error: errorMessage(error) };
  } finally {
    if (descriptor !== undefined) {
      try {
        fs.closeSync(descriptor);
      } catch {
        /* best effort */
      }
    }
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      /* a later scan will use a fresh, uniquely named temporary file */
    }
  }
}
