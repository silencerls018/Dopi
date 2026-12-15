import { sourceText } from '../i18n/uiText'
import { VIDEO_PROMPT_SECTION_HEADINGS } from './videoPromptHeadings'
import { DELIVERY_FIRST, deliveryIssues } from './crewDeliveryPolicy'
import { type ActorBlockingPlan } from './actorBlocking'
import { parseSwsPromptLayout, swsSoundValid, diagnoseSwsPromptLayout, type SwsPromptLayout } from './swsPromptLayout'
import { videoPromptVariantMarkdown } from './promptMarkdown'
import { crewDurationSeconds } from './crewValueNormalization'
import { unitSpeakers, type GenerationPlan, type UnitFrame } from './videoUnitPlanning'
import { CREW_TEMPLATE_PROSE_DEPENDENCY } from './crewPromptTemplate'
import { assetReferenceTagRegex, isAssetReferenceTag } from '../shared/assetReferenceName'
import { promptTargetDurationSeconds, selectedPromptVariant, type PromptVariantKey } from '../shared/promptDuration'

export { VIDEO_PROMPT_SECTION_HEADINGS } from './videoPromptHeadings'

export type VideoPromptShot = {
  shot_id: string;
  duration_seconds: number;
  audible_speaker: string;
  audible_speakers?: string[];
};

export type VideoPromptUnit = {
  unit_id: string;
  shot_ids: string[];
  duration_seconds: number;
  audible_speaker?: string;
  audible_speakers?: string[];
  start_frame?: UnitFrame;
  end_frame?: UnitFrame;
  end_reason?: string;
  prompt: string;
};

export type FinalVideoPromptPackage = {
  delivery_policy?: typeof DELIVERY_FIRST;
  blocking_plan?: ActorBlockingPlan;
  delivery_warnings?: string[];
  schema: "final-video-prompts/v2" | "final-video-prompts/v3";
  script_title: string;
  first_actor: string;
  target_duration_seconds?: number;
  shots: VideoPromptShot[];
  variants: Record<PromptVariantKey, VideoPromptUnit[]>;
  staging_assets: DirectorStagingAsset[];
  generation_plan?: GenerationPlan;
};

export type DirectorStagingAsset = {
  assetId: string;
  referenceTag: string;
  sourceReferenceTags: string[];
  title: string;
  prompt: string;
  params?: Record<string, unknown>;
};

export type VideoPromptReferenceAsset = {
  asset_id: string;
  name: string;
  reference_tag: string;
  asset_type: "character" | "scene" | "prop" | "staging";
  shot_ids: string[];
};

export type VideoPromptPackageIssue = {
  severity?: 'error' | 'warning';
  autoRework?: boolean;
  code: string;
  path: string;
  message: string;
  taskId?: string;
};

const HAN_CHARACTER = /\p{Script=Han}/u;
// A dot is allowed inside a tag but never as trailing sentence punctuation.
const REFERENCE_TAG = assetReferenceTagRegex();
const TOP_LEVEL_KEYS = ["first_actor", "schema", "script_title", "shots", "variants"];
const TOP_LEVEL_ALLOWED_KEYS = new Set([...TOP_LEVEL_KEYS, 'staging_assets', 'target_duration_seconds', 'delivery_warnings']);
const SHOT_KEYS = ["audible_speaker", "duration_seconds", "shot_id"];
const UNIT_KEYS = ["audible_speaker", "duration_seconds", "prompt", "shot_ids", "unit_id"];
const CONTEXT_LEAK_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: sourceText('crossUnitChineseReferences'),
    pattern: /(?:同一场(?:景|戏)?|上段(?:画面|镜头|提示词|视频|片段|内容|结尾|结束|生成)|(?:上|前)(?:一|一个)(?:次)?(?:生成)?(?:单元|片段|条(?:提示词|视频|记录|生成|内容)|镜头|镜)|(?:上|前)(?:一|一个)(?:次)?生成段|上一段|(?:承接|延续|沿用|接续|相较于|相比于|比|与|从)前一段|前一段(?:画面|镜头|提示词|视频|结尾|结束|里|中)|(?:上|前)(?:一)?次生成|(?:承接|延续|沿用)(?:上段|前段|上一镜|前一镜|上一个镜头|前一个镜头)|与(?:上段|前段|上一镜|前一镜|上一个镜头|前一个镜头).{0,12}一致|第[二三四五六七八九十\d]+(?:个生成单元|生成段|段))/gu,
  },
  {
    label: sourceText('crossUnitEnglishReferences'),
    pattern: /\b(?:continuation|continues?\s+from|same\s+as\s+(?:before|previous(?:\s+(?:shot|segment|frame))?)|(?:previous|preceding|prior|last)\s+(?:generated\s+|generation\s+)?(?:shot|segment|frame|clip|unit|generation)|as\s+above|segment\s+[2-9]\d*\s*(?:\/\s*\d+)?)\b/giu,
  },
];
const TIME_RANGE = /(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)\s*(?:秒|s)?\s*(?:—|–|-|至|到|~|～|→|to)\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)\s*(?:秒|s)?/giu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(record: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(record).sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function issue(
  issues: VideoPromptPackageIssue[],
  taskId: string,
  code: string,
  path: string,
  message: string,
): void {
  issues.push({ code, path, message, taskId });
}

function parseJsonObject(result: unknown): Record<string, unknown> | null {
  if (typeof result !== "string") return null;
  const source = result.trim();
  if (!source.startsWith("{") || !source.endsWith("}")) return null;
  try {
    const value: unknown = JSON.parse(source);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function promptStructureValid(prompt: string): boolean {
  return parseSwsPromptLayout(prompt) !== null;
}

function normalizePromptLayout(value: string): string {
  return value.replace(/\r\n/g, '\n').trim();
}

function promptSection(prompt: string, index: number): string {
  const headings = VIDEO_PROMPT_SECTION_HEADINGS;
  if (!prompt.startsWith(headings[0])) return "";
  const heading = headings[index];
  const next = headings[index + 1];
  const start = prompt.indexOf(heading);
  if (start < 0) return "";
  const contentStart = start + heading.length;
  const end = next ? prompt.indexOf(next, contentStart) : prompt.length;
  return end < 0 ? "" : prompt.slice(contentStart, end).trim();
}

function contextLeakTerms(prompt: string): string[] {
  // A character may say these exact words. Only instructions, not quoted
  // screenplay dialogue, are subject to the standalone-prompt rules.
  const instructions = prompt.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"/gu, '');
  const matches: string[] = [];
  for (const { pattern } of CONTEXT_LEAK_PATTERNS) {
    for (const match of instructions.matchAll(new RegExp(pattern.source, pattern.flags))) {
      if (match[0]?.trim()) matches.push(match[0].trim());
    }
  }
  if (parseSwsPromptLayout(prompt)?.template) {
    for (const match of instructions.matchAll(new RegExp(CREW_TEMPLATE_PROSE_DEPENDENCY.source, 'gu'))) matches.push(match[0]);
  }
  return [...new Set(matches)];
}

function timeSeconds(token: string): number | null {
  const parts = token.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function validateUnitIsolation(
  prompt: string,
  duration: number,
  issues: VideoPromptPackageIssue[],
  taskId: string,
  path: string,
  sourceDurations?: readonly number[],
): boolean {
  const leaked = contextLeakTerms(prompt);
  if (leaked.length > 0) {
    issues.push({
      code: "video_unit_context_leak",
      severity: 'warning',
      path,
      message: sourceText('everyGenerationUnitMustBeSelfContainedAnd', { value1: leaked.join("、") }),
      taskId,
    });
  }

  const sws = parseSwsPromptLayout(prompt);
  const timingSections = sws ? sws.timing.map(section => sws.layoutVersion >= 4 ? section.heading : section.body) : [promptSection(prompt, 7)];
  // Local time applies to every model-facing section, not only ACTION TIMING.
  // Quoted dialogue may legitimately mention a longer wait than this clip.
  // In the current template each timing section is the entire shot, including
  // camera, action and lighting. Exclude only its declared duration line, so
  // stray whole-scene timestamps in those fields remain visible to this check.
  const timingDeclarations = sws?.template
    ? timingSections.map(timing => timing.split(/\r?\n/u)[0]) : timingSections;
  const unquoted = timingDeclarations.reduce((source, timing) => source.replace(timing, ''), prompt)
    .replace(/“[^”]*”|‘[^’]*’|"[^"\n]*"/gu, '');
  const outsideRanges = [...unquoted.matchAll(new RegExp(TIME_RANGE.source, TIME_RANGE.flags))]
    .filter(match => {
      // Outside ACTION TIMING, unqualified ranges may be Kelvin, optics,
      // distances or lighting ratios. Require seconds or two clock tokens.
      const before = unquoted[(match.index ?? 0) - 1] || '';
      if (/[\d.:/]/u.test(before)) return false;
      const after = unquoted[(match.index ?? 0) + match[0].length] || '';
      const seconds = /秒|s\s*(?:[—–\-至到~～→]|to|$)/iu.test(match[0])
        && !(/s\s*$/iu.test(match[0]) && /[a-z]/iu.test(after));
      const clock = /^\d+(?::\d{2}){1,2}(?:\.\d+)?$/u;
      return seconds || (clock.test(match[1]) && clock.test(match[2]));
    })
    .filter(match => (timeSeconds(match[1]) ?? -1) > duration || (timeSeconds(match[2]) ?? -1) > duration)
    .map(match => match[0].trim());
  const outsideEvents = [...unquoted.matchAll(/(?<![\d./])\b(\d+(?:\.\d+)?)\s*秒\s*(?:处|时|硬切|切镜|开始|结束)/gu)]
    .filter(match => Number(match[1]) > duration).map(match => match[0].trim());
  if (outsideRanges.length || outsideEvents.length) {
    issue(issues, taskId, 'video_unit_section_timing_not_local', path,
      `正文每个栏目都只使用本单元0—${duration}秒时码；首末帧只写当前可见状态，灯光、摄影和正向约束不得残留整场时码。命中：${[...new Set([...outsideRanges, ...outsideEvents])].slice(0, 5).join('、')}`);
    return false;
  }

  const ranges = timingSections.flatMap((timing) => {
    const source = sws
      ? sws.template ? timing.split(/\r?\n/u)[0] : timing.split(/\r?\n/u).find((line) => /镜头时长\s*\/\s*Duration/u.test(line)) ?? ''
      : timing;
    return [...source.matchAll(new RegExp(TIME_RANGE.source, TIME_RANGE.flags))]
      .map((match) => ({ start: timeSeconds(match[1]), end: timeSeconds(match[2]) }));
  });
  if (sws?.template && sws.layoutVersion < 4 && timingSections.some((timing, index) => {
    const declared = timing.split(/\r?\n/u)[0].match(/（(\d+(?:\.\d+)?)秒）/u);
    const range = ranges[index];
    return !declared || !range || range.start === null || range.end === null
      || Math.abs(Number(declared[1]) - (range.end - range.start)) > 1e-6;
  })) {
    issue(issues, taskId, 'video_unit_timing_mismatch', `${path}.ACTION_TIMING`, '镜头括号内时长必须等于该镜头结束时间减开始时间');
    return false;
  }
  if (ranges.length === 0) {
    issue(issues, taskId, "video_unit_timing_missing", `${path}.ACTION_TIMING`, "动作时间轴必须使用当前生成单元的本地时间，至少包含一个从 0 秒开始的时间区间");
    return false;
  }
  const validRanges = ranges.every(({ start, end }) => start !== null && end !== null && start >= 0 && start < end && end <= duration);
  const firstStartsAtZero = ranges[0].start === 0;
  const coversUnitEnd = Math.max(...ranges.map(({ end }) => end ?? -1)) === duration;
  const contiguous = ranges.every((range, index) => index === 0 || range.start === ranges[index - 1].end);
  if (!validRanges || !firstStartsAtZero || !coversUnitEnd || !contiguous) {
    issue(
      issues,
      taskId,
      "video_unit_timing_not_local",
      `${path}.ACTION_TIMING`,
      `动作时间轴必须按当前 ${duration} 秒生成单元重新归零并覆盖 0—${duration} 秒；不得使用整场或上一单元的全局时码`,
    );
    return false;
  }
  if (sourceDurations) {
    let covered = 0;
    for (const range of [...ranges].sort((a, b) => a.start! - b.start!)) {
      if (range.start! > covered) {
        issue(issues, taskId, 'video_unit_timing_gap', `${path}.ACTION_TIMING`, '合并后的本地动作时间轴存在空缺；完整保留每一段动作与反应，不用空白填时长');
        return false;
      }
      covered = Math.max(covered, range.end!);
    }
    let boundary = 0;
    for (const part of sourceDurations.slice(0, -1)) {
      boundary += part;
      if (!ranges.some(range => range.start === boundary || range.end === boundary)) {
        issue(issues, taskId, 'video_unit_timing_boundary', `${path}.ACTION_TIMING`, `合并后的 ${boundary} 秒技术段边界没有体现在本地表演时间轴；逐段重算时码，技术段边界不自动切镜`);
        return false;
      }
    }
  }
  return true;
}

function referenceTags(prompt: string): Array<{ tag: string; index: number }> {
  return [...prompt.matchAll(new RegExp(REFERENCE_TAG.source, "gu"))].map((match) => ({
    tag: match[0],
    index: match.index,
  }));
}

function referenceDescriptionIssue(_asset: VideoPromptReferenceAsset | undefined, description: string, _current = true): string | null {
  const source = description.trim();
  return !source || /\[|\]|待定|占位|同上/u.test(source) ? '参考说明须填写当前素材的具体事实' : null;
}

function validVoiceReferenceTagIndexes(
  prompt: string,
  sws: SwsPromptLayout | null,
  audibleSpeakers: readonly string[],
  issues: VideoPromptPackageIssue[],
  taskId: string,
  path: string,
): Set<number> {
  const audioHeading = sws?.sound.heading ?? VIDEO_PROMPT_SECTION_HEADINGS[11];
  const nextHeading = sws ? sws.sections[sws.sections.indexOf(sws.sound) + 1]?.heading : VIDEO_PROMPT_SECTION_HEADINGS[12];
  const headingStart = prompt.indexOf(audioHeading);
  const contentStart = headingStart < 0 ? -1 : headingStart + audioHeading.length;
  const contentEnd = contentStart < 0 ? -1 : nextHeading ? prompt.indexOf(nextHeading, contentStart) : prompt.length;
  const indexes = new Set<number>();
  const names: string[] = [];
  if (contentStart >= 0 && contentEnd >= 0) {
    const content = prompt.slice(contentStart, contentEnd);
    const linePattern = /^\s*(.+?)\s*音色参考\s*[：:]\s*(@[\p{L}\p{N}（）()](?:[\p{L}\p{N}_\\/（）()-]|\.(?=[\p{L}\p{N}_\\/（）()-]))*)\s*$/gmu;
    let match: RegExpExecArray | null;
    while ((match = linePattern.exec(content)) !== null) {
      const name = match[1].trim();
      const tag = match[2];
      if (tag !== `@${name}`) {
        issue(issues, taskId, "video_unit_voice_reference_format", `${path}.AUDIO`, "音色参考必须使用“角色名音色参考：@同名音频节点”格式");
        continue;
      }
      names.push(name);
      indexes.add(contentStart + match.index + match[0].indexOf(tag));
    }
  }
  if (!sws) {
    for (const audibleSpeaker of audibleSpeakers) {
      const count = names.filter((name) => name === audibleSpeaker).length;
      if (count !== 1) {
        issue(issues, taskId, "video_unit_voice_reference_missing", `${path}.AUDIO`, `有对白时必须且只能写一行“${audibleSpeaker}音色参考：@${audibleSpeaker}”`);
      }
    }
  }
  if (audibleSpeakers.length === 0 && names.length > 0) {
    issue(issues, taskId, "video_unit_voice_reference_unexpected", `${path}.AUDIO`, "本单元无人说话，不应添加音色参考");
  } else if (names.some((name) => !audibleSpeakers.includes(name))) {
    issue(issues, taskId, sws ? "video_unit_voice_reference_format" : "video_unit_voice_reference_unexpected",
      `${path}.AUDIO`, sws ? "音色参考必须与本单元说话人同名" : "只为本单元实际说话的人物添加音色参考");
  }
  return indexes;
}

function validateReferenceTags(
  prompt: string,
  shotIds: readonly string[],
  referenceAssets: readonly VideoPromptReferenceAsset[] | undefined,
  audibleSpeakers: readonly string[],
  issues: VideoPromptPackageIssue[],
  taskId: string,
  path: string,
  unitId?: string,
): boolean {
  if (referenceAssets?.some(asset => !Array.isArray(asset.shot_ids))) {
    issue(issues, taskId, 'video_reference_manifest', `${path}.ACTIVE_REFERENCES`, '资产清单缺少镜头关联，须补齐shot_ids');
    return false;
  }
  const unitScope = unitId
    ? `unit_id=${unitId}；镜头 ${shotIds.join("、") || "（空）"}`
    : `镜头 ${shotIds.join("、") || "（空）"}`;
  const sws = parseSwsPromptLayout(prompt);
  const headings = VIDEO_PROMPT_SECTION_HEADINGS;
  if (!sws && !prompt.startsWith(headings[0])) return false;
  const activeHeading = sws?.references.heading ?? headings[1];
  const nextHeading = sws ? sws.sections[sws.sections.indexOf(sws.references) + 1]?.heading : headings[2];
  if (!nextHeading) return false;
  const start = prompt.indexOf(activeHeading);
  const end = prompt.indexOf(nextHeading, start + activeHeading.length);
  if (start < 0 || end < 0) return false;
  const activeStart = start + activeHeading.length;
  const activeSection = prompt.slice(activeStart, end).trim();
  // Compact declarations carry the stable display name beside a pinned image.
  // A multiline art description may name another person without declaring a second asset.
  const compact = sws && sws.layoutVersion >= 4;
  const referenceLines = compact ? activeSection.split(/\r?\n(?=- )/u)
    .map(line => line.replace(/^- @\[asset:[^\]\r\n]+\] ([^：\r\n]+)：/u, '- @$1：'))
    : activeSection.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const declaration = (line: string) => /^- (@[^：\r\n]+)：/u.exec(line)?.[1];
  const all = compact ? [
    ...referenceTags(prompt).filter(item => item.index < activeStart || item.index >= end),
    ...referenceLines.flatMap(line => {
      const tag = declaration(line);
      return tag ? [{ tag, index: activeStart }] : [];
    }),
  ] : referenceTags(prompt);
  const voiceTagIndexes = validVoiceReferenceTagIndexes(prompt, sws, audibleSpeakers, issues, taskId, path);
  // This is a program-owned first-frame placeholder, not an art-manifest asset.
  const firstFrameStart = sws?.template ? sws.timing[0]?.start : undefined;
  const firstFrameEnd = sws?.template ? sws.timing[0]?.end : undefined;
  const assetReferences = all.filter((item) => !voiceTagIndexes.has(item.index)
    && !(item.tag === '@首帧图片' && firstFrameStart !== undefined && firstFrameEnd !== undefined
      && item.index >= firstFrameStart && item.index < firstFrameEnd));
  let valid = true;
  if (issues.some((item) => item.taskId === taskId && item.path === `${path}.AUDIO`)) valid = false;
  const outside = [...new Set(assetReferences.filter((item) => item.index < activeStart || item.index >= end).map((item) => item.tag))];
  if (outside.length > 0) {
    issue(issues, taskId, "video_unit_reference_outside_active", `${path}.ACTIVE_REFERENCES`, `@标签只能在有效参考中出现；越界标签：${outside.join("、")}`);
    valid = false;
  }
  const counts = new Map<string, number>();
  for (const item of assetReferences) counts.set(item.tag, (counts.get(item.tag) || 0) + 1);
  const duplicated = [...counts].filter(([, count]) => count > 1).map(([tag]) => tag);
  if (duplicated.length > 0) {
    issue(issues, taskId, "video_unit_reference_duplicate", `${path}.ACTIVE_REFERENCES`, `每个 @标签整条提示词只能出现一次；重复：${duplicated.join("、")}`);
    valid = false;
  }
  for (const line of referenceLines) {
    const lineTags = compact ? [declaration(line)].filter(Boolean) : referenceTags(line).map((item) => item.tag);
    const assetLine = lineTags.length === 1 && /^-\s*@[^：:]+[：:]\s*\S/u.test(line);
    const textLine = lineTags.length === 0 && /^-\s*[^：:]+（文字设定）[：:]\s*\S/u.test(line);
    if (!assetLine && !textLine) {
      issue(issues, taskId, 'video_unit_reference_line_format', `${path}.ACTIVE_REFERENCES`, '参考逐行填写“- @真实资产名：具体描述”；未绑定素材使用“类别（文字设定）”');
      valid = false;
    }
  }
  if (referenceAssets && referenceAssets.length > 0) {
    const allowed = new Set(referenceAssets.map((asset) => asset.reference_tag));
    const unknown = [...counts.keys()].filter((tag) => !allowed.has(tag));
    if (unknown.length > 0) {
      issue(issues, taskId, "video_unit_reference_unknown", `${path}.ACTIVE_REFERENCES`, `使用了当前项目资产清单中不存在的标签：${unknown.join("、")}`);
      valid = false;
    }
    const expected = referenceAssets
      .filter((asset) => Array.isArray(asset.shot_ids) && asset.shot_ids.some((shotId) => shotIds.includes(shotId)))
      .map((asset) => asset.reference_tag);
    const expectedSet = new Set(expected);
    if (sws?.template && !referenceAssets.some(asset => asset.asset_type === 'scene' && counts.has(asset.reference_tag))) {
      issue(issues, taskId, 'video_unit_scene_reference_missing', `${path}.ACTIVE_REFERENCES`, '当前有效参考素材必须包含本段场景资产引用');
      valid = false;
    }
    const inactive = [...counts.keys()].filter((tag) => allowed.has(tag) && !expectedSet.has(tag));
    if (inactive.length > 0) {
      issue(issues, taskId, "video_unit_reference_inactive", `${path}.ACTIVE_REFERENCES`, `${unitScope}：标签属于本项目但未规划用于当前镜头：${inactive.join("、")}。请只修正该单元（删除或替换为当前镜头已规划资产）`);
      valid = false;
    }
    const missing = expected.filter((tag) => !counts.has(tag));
    if (missing.length > 0) {
      issue(issues, taskId, "video_unit_asset_reference_missing", `${path}.ACTIVE_REFERENCES`, `${unitScope}：当前镜头使用的已规划资产缺少 @标签：${missing.join("、")}。请只在该单元参考引用中补全`);
      valid = false;
    }
    const unnamed = [...counts.keys()].filter((tag) => {
      const asset = referenceAssets.find((candidate) => candidate.reference_tag === tag);
      return asset && tag !== `@${asset.name}`;
    });
    if (unnamed.length > 0) {
      issue(
        issues,
        taskId,
        "video_unit_reference_name_mismatch",
        `${path}.ACTIVE_REFERENCES`,
        `@ 后必须使用画布资产名称，不得暴露内部机器键：${unnamed.join("、")}`,
      );
      valid = false;
    }
  }
  for (const tag of counts.keys()) {
    const line = referenceLines.find((candidate) => compact ? declaration(candidate) === tag : referenceTags(candidate).some((item) => item.tag === tag));
    const description = sws
      ? line?.split(/说明\s*[：:]/u, 2)[1] ?? line?.slice(line.indexOf(tag) + tag.length).replace(/^\s*[：:]\s*/u, '') ?? ''
      : line?.split(/[：:]/u, 2)[1]?.trim() ?? line?.replace(new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[：:]\\s*`, "u"), "") ?? "";
    const asset = referenceAssets?.find((candidate) => candidate.reference_tag === tag);
    const message = referenceDescriptionIssue(asset, description, Boolean(sws));
    if (message) {
      issue(issues, taskId, "video_unit_reference_description", `${path}.ACTIVE_REFERENCES.${tag}`, message);
      valid = false;
    }
  }
  return valid;
}

function parseShots(
  value: unknown,
  issues: VideoPromptPackageIssue[],
  taskId: string,
): VideoPromptShot[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    issue(issues, taskId, "video_shots", "finalTask.result.shots", "视频最终包必须包含非空原子镜头表");
    return null;
  }
  const shots: VideoPromptShot[] = [];
  const ids = new Set<string>();
  value.forEach((item, index) => {
    const path = `finalTask.result.shots[${index}]`;
    if (!isRecord(item) || !(hasExactKeys(item, SHOT_KEYS) || hasExactKeys(item, [...SHOT_KEYS, 'audible_speakers'].sort()))) {
      issue(issues, taskId, "video_shot_keys", path, "每个 shot 只能包含 shot_id、duration_seconds、audible_speaker");
      return;
    }
    const shotId = typeof item.shot_id === "string" ? item.shot_id.trim() : "";
    const duration = crewDurationSeconds(item.duration_seconds);
    const speaker = typeof item.audible_speaker === "string" ? item.audible_speaker.trim() : "";
    if (!shotId || ids.has(shotId)) {
      issue(issues, taskId, "video_shot_id", `${path}.shot_id`, "shot_id 必须非空且唯一");
      return;
    }
    if (duration === null || !Number.isSafeInteger(duration) || duration <= 0) {
      issue(issues, taskId, "video_shot_duration", `${path}.duration_seconds`, '每个原子镜头必须为正整数秒；目标时长不截断剧情');
      return;
    }
    if (typeof item.audible_speaker !== "string") {
      issue(issues, taskId, "video_shot_speaker", `${path}.audible_speaker`, "audible_speaker 必须是字符串；无对白为空字符串");
      return;
    }
    if (item.audible_speakers !== undefined && (!Array.isArray(item.audible_speakers)
      || item.audible_speakers.some(s => typeof s !== 'string' || !s.trim())
      || new Set(item.audible_speakers).size !== item.audible_speakers.length
      || speaker !== (item.audible_speakers[0] || ''))) {
      issue(issues, taskId, 'video_shot_speaker', path, '声音列表须按首次发声顺序列出，主说话人等于首项；无人声两者均空'); return;
    }
    ids.add(shotId);
    shots.push({ shot_id: shotId, duration_seconds: duration as number, audible_speaker: speaker,
      ...(Array.isArray(item.audible_speakers) ? { audible_speakers: item.audible_speakers as string[] } : {}) });
  });
  return shots.length === value.length ? shots : null;
}

function parseStagingAssets(
  value: unknown,
  issues: VideoPromptPackageIssue[],
  taskId: string,
): DirectorStagingAsset[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issue(issues, taskId, "video_staging_assets", "finalTask.result.staging_assets", "staging_assets 必须是数组");
    return null;
  }
  const assets: DirectorStagingAsset[] = [];
  const ids = new Set<string>();
  const tags = new Set<string>();
  value.forEach((item, index) => {
    const path = `finalTask.result.staging_assets[${index}]`;
    if (!isRecord(item)) {
      issue(issues, taskId, "video_staging_asset", path, "导演调度资产必须是对象");
      return;
    }
    const allowed = new Set(["assetId", "referenceTag", "sourceReferenceTags", "title", "prompt", "params"]);
    if (Object.keys(item).some((key) => !allowed.has(key))) {
      issue(issues, taskId, "video_staging_asset_keys", path, "导演调度资产包含未知字段");
      return;
    }
    const assetId = typeof item.assetId === "string" ? item.assetId.trim() : "";
    const referenceTag = typeof item.referenceTag === "string" ? item.referenceTag.trim() : "";
    const sourceReferenceTags = Array.isArray(item.sourceReferenceTags)
      && item.sourceReferenceTags.every((tag) => typeof tag === "string" && isAssetReferenceTag(tag.trim()))
      ? [...new Set(item.sourceReferenceTags.map((tag) => String(tag).trim()))]
      : [];
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
    if (!assetId || ids.has(assetId) || !isAssetReferenceTag(referenceTag) || referenceTag !== `@${title}` || tags.has(referenceTag)
      || sourceReferenceTags.length === 0 || sourceReferenceTags.includes(referenceTag) || !title || !prompt
      || (item.params !== undefined && !isRecord(item.params))) {
      issue(issues, taskId, "video_staging_asset", path, "调度资产须有唯一 assetId、referenceTag 必须等于 @title，并含非空来源标签与 prompt");
      return;
    }
    ids.add(assetId);
    tags.add(referenceTag);
    assets.push({
      assetId,
      referenceTag,
      sourceReferenceTags,
      title,
      prompt,
      ...(isRecord(item.params) ? { params: item.params } : {}),
    });
  });
  return assets.length === value.length ? assets : null;
}

function parseUnits(
  value: unknown,
  shots: VideoPromptShot[],
  variant: PromptVariantKey,
  issues: VideoPromptPackageIssue[],
  taskId: string,
  referenceAssets?: readonly VideoPromptReferenceAsset[],
  deliveryFirst = false,
): VideoPromptUnit[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    issue(issues, taskId, "video_units", `finalTask.result.variants.${variant}`, `${variant} 版本必须包含生成单元`);
    return null;
  }
  const shotById = new Map(shots.map((shot) => [shot.shot_id, shot]));
  const units: VideoPromptUnit[] = [];
  const unitIds = new Set<string>();
  value.forEach((item, index) => {
    const path = `finalTask.result.variants.${variant}[${index}]`;
    if (!isRecord(item) || !(hasExactKeys(item, UNIT_KEYS) || hasExactKeys(item, ['audible_speakers', 'duration_seconds', 'prompt', 'shot_ids', 'unit_id']))) {
      issue(issues, taskId, 'video_unit_keys', path, 'unit 只填写身份、镜头、时长、说话人和当前模板正文');
      return;
    }
    const unitId = typeof item.unit_id === "string" ? item.unit_id.trim() : "";
    const shotIds = Array.isArray(item.shot_ids) && item.shot_ids.every((id) => typeof id === "string")
      ? item.shot_ids.map((id) => id.trim())
      : [];
    const prompt = typeof item.prompt === "string" ? normalizePromptLayout(item.prompt) : "";
    const suppliedSpeakers = unitSpeakers(item);
    const groupShots = shotIds.map((id) => shotById.get(id)).filter((shot): shot is VideoPromptShot => Boolean(shot));
    const duration = groupShots.reduce((sum, shot) => sum + shot.duration_seconds, 0);
    const speakers = [...new Set(groupShots.flatMap(shot => shot.audible_speakers ?? [shot.audible_speaker.trim()]).filter(Boolean))];
    if (!unitId || unitIds.has(unitId) || shotIds.length === 0 || groupShots.length !== shotIds.length) {
      issue(issues, taskId, "video_unit_identity", path, "unit_id 必须非空，shot_ids 必须全部引用真实镜头");
      return;
    }
    unitIds.add(unitId);
    const suppliedDuration = crewDurationSeconds(item.duration_seconds);
    if (suppliedDuration === null || !Number.isSafeInteger(suppliedDuration) || suppliedDuration !== duration || duration <= 0) {
      issue(issues, taskId, 'video_unit_duration', `${path}.duration_seconds`, '单元时长须为正整数秒并等于镜头之和，完整保留剧情');
      return;
    }
    if (!suppliedSpeakers || JSON.stringify(suppliedSpeakers) !== JSON.stringify(speakers)) {
      issue(issues, taskId, 'video_unit_speaker', `${path}.audible_speakers`, '须按首次发声顺序列全所含镜头的说话人');
      return;
    }
    // Do not turn an empty result into apparently valid boilerplate.
    const hasContent = prompt.split(/\r?\n/).some(line => line.trim() && !VIDEO_PROMPT_SECTION_HEADINGS.includes(line.trim() as never));
    if (!hasContent || !HAN_CHARACTER.test(prompt) || !promptStructureValid(prompt)) {
      const diagnosis = diagnoseSwsPromptLayout(prompt);
      issue(issues, taskId, diagnosis?.code ?? 'video_unit_prompt_layout', `${path}.prompt`, diagnosis?.message ?? '须填写完整当前模板正文');
      return;
    }
    if (!swsSoundValid(parseSwsPromptLayout(prompt))) {
      issue(issues, taskId, 'video_unit_sound', `${path}.prompt.AUDIO`, '声音栏须完整：新版明确配乐选择与环境声，旧版保留原有固定声音要求');
      return;
    }
    const unitIssues: VideoPromptPackageIssue[] = [];
    validateUnitIsolation(prompt, duration, unitIssues, taskId, `${path}.prompt`, groupShots.map(shot => shot.duration_seconds));
    validateReferenceTags(prompt, shotIds, referenceAssets, speakers, unitIssues, taskId, `${path}.prompt`, unitId);
    const errors = deliveryIssues(unitIssues, deliveryFirst);
    issues.push(...unitIssues);
    if (errors.length) return;
    units.push({
      unit_id: unitId,
      shot_ids: shotIds,
      duration_seconds: duration,
      ...(Array.isArray(item.audible_speakers) ? { audible_speakers: speakers } : { audible_speaker: speakers[0] || '' }),
      prompt,
    });
  });
  if (units.length !== value.length) return null;
  const actualShotIds = units.flatMap((unit) => unit.shot_ids);
  const expectedShotIds = shots.map((shot) => shot.shot_id);
  if (JSON.stringify(actualShotIds) !== JSON.stringify(expectedShotIds)) {
    issue(issues, taskId, "video_unit_grouping", `finalTask.result.variants.${variant}`, `${variant} 必须按原顺序、无遗漏无重复覆盖全部镜头；单元不必填满时长上限`);
    return null;
  }
  return units;
}

export function parseFinalVideoPromptPackage(
  result: unknown,
  issues: VideoPromptPackageIssue[],
  taskId: string,
  referenceAssets?: readonly VideoPromptReferenceAsset[],
  options?: { deliveryFirst: boolean; blockingPlan?: ActorBlockingPlan },
): FinalVideoPromptPackage | null {
  const record = parseJsonObject(result);
  if (!record) {
    issue(issues, taskId, "video_result_json", "finalTask.result", "视频最终 result 必须是无 Markdown 围栏的 JSON 对象");
    return null;
  }
  // Only the caller can enable the scoped advisory policy. A model cannot
  // enable it through an extra field in the final result.
  const schema = record.schema;
  if (schema !== 'final-video-prompts/v3') {
    issue(issues, taskId, 'video_result_schema', 'finalTask.result', '只接受当前 final-video-prompts/v3 单版交付');
    return null;
  }
  if (TOP_LEVEL_KEYS.some(key => !Object.prototype.hasOwnProperty.call(record, key)) || Object.keys(record).some(key => !TOP_LEVEL_ALLOWED_KEYS.has(key))) {
    issue(issues, taskId, 'video_result_schema', 'finalTask.result', '当前最终包字段不符合契约');
    return null;
  }
  if (typeof record.script_title !== "string" || typeof record.first_actor !== "string") {
    issue(issues, taskId, "video_result_identity", "finalTask.result", "script_title 与 first_actor 必须是字符串");
    return null;
  }
  const shots = parseShots(record.shots, issues, taskId);
  const selected = selectedPromptVariant(record);
  if (!shots || !selected) {
    if (!selected) issue(issues, taskId, "video_variants", "finalTask.result.variants", 'variants 须仅包含一个正整数秒版本，且与所选目标时长一致');
    return null;
  }
  const units = parseUnits((record.variants as Record<string, unknown>)[selected.key], shots, selected.key, issues, taskId, referenceAssets, options?.deliveryFirst === true);
  const stagingAssets = parseStagingAssets(record.staging_assets, issues, taskId);
  if (!units || !stagingAssets) return null;
  if (record.delivery_warnings !== undefined && (!Array.isArray(record.delivery_warnings) || record.delivery_warnings.some(value => typeof value !== 'string'))) {
    issue(issues, taskId, 'video_result_schema', 'finalTask.result.delivery_warnings', '交付提醒须为文本数组'); return null;
  }
  const advisoryWarnings = options?.deliveryFirst ? issues.filter(entry => entry.severity === 'warning').map(entry => entry.message) : [];
  const durationWarnings = units.filter(unit => unit.duration_seconds !== selected.targetDurationSeconds).map(unit => {
    const message = `单元 ${unit.unit_id} 实际 ${unit.duration_seconds} 秒，目标 ${selected.targetDurationSeconds} 秒；已保留完整剧情，请复核生成参数。`;
    issues.push({ severity: 'warning', code: 'video_unit_target_duration', taskId,
      path: `finalTask.result.variants.${selected.key}.${unit.unit_id}.duration_seconds`, message });
    return message;
  });
  const promptTags = new Set(units.flatMap((unit) => referenceTags(unit.prompt).map((item) => item.tag)));
  const referencesByTag = new Map((referenceAssets ?? []).map((asset) => [asset.reference_tag, asset]));
  for (const asset of stagingAssets) {
    if (!promptTags.has(asset.referenceTag)) {
      issue(issues, taskId, "video_staging_reference_missing", "finalTask.result.staging_assets", `调度资产 ${asset.referenceTag} 未被任何生成单元引用`);
      return null;
    }
    if (referenceAssets && referenceAssets.length > 0) {
      const manifestAsset = referencesByTag.get(asset.referenceTag);
      const invalidSources = asset.sourceReferenceTags.filter((tag) => !referencesByTag.has(tag));
      if (!manifestAsset || manifestAsset.asset_type !== "staging" || manifestAsset.asset_id !== asset.assetId || invalidSources.length > 0) {
        issue(issues, taskId, "video_staging_manifest", "finalTask.result.staging_assets", `调度资产 ${asset.referenceTag} 必须逐项匹配资产清单，且所有来源标签必须存在`);
        return null;
      }
    }
  }
  return {
    schema,
    script_title: record.script_title.trim(),
    first_actor: record.first_actor.trim(),
    target_duration_seconds: selected.targetDurationSeconds,
    shots,
    variants: { [selected.key]: units },
    staging_assets: stagingAssets,
    ...((durationWarnings.length || advisoryWarnings.length || Array.isArray(record.delivery_warnings)) ? {
      delivery_warnings: [...new Set([...(record.delivery_warnings as string[] ?? []), ...durationWarnings, ...advisoryWarnings])],
    } : {}),
  };
}

export function videoPromptVariantText(payload: FinalVideoPromptPackage, variant: PromptVariantKey): string {
  if (!payload.variants[variant]) return '';
  return videoPromptVariantMarkdown(payload, variant);
}

/** Unit-scoped current template + sealed-unit + reference checks for save-time preflight. */
export function validateVideoPromptUnit(input: {
  prompt: string
  schema?: FinalVideoPromptPackage['schema']
  durationSeconds: number
  targetDurationSeconds?: number
  shotIds: readonly string[]
  audibleSpeakers?: readonly string[]
  referenceAssets?: readonly VideoPromptReferenceAsset[]
  taskId?: string
  unitId?: string
  structuredTiming?: boolean
}): VideoPromptPackageIssue[] {
  const taskId = input.taskId || 'save-unit'
  const schema = input.schema || 'final-video-prompts/v3'
  const path = 'unit.prompt'
  const issues: VideoPromptPackageIssue[] = []
  const prompt = typeof input.prompt === 'string' ? normalizePromptLayout(input.prompt) : ''
  const speakers = [...(input.audibleSpeakers || [])].map((item) => item.trim()).filter(Boolean)
  if (schema !== 'final-video-prompts/v3') {
    issue(issues, taskId, 'video_result_schema', path, '只接受当前final-video-prompts/v3');
    return issues;
  }
  const diagnosis = diagnoseSwsPromptLayout(prompt);
  if (diagnosis) { issues.push({ code: diagnosis.code, path, message: diagnosis.message, taskId }); return issues; }
  if (!swsSoundValid(parseSwsPromptLayout(prompt))) {
    issue(issues, taskId, 'video_unit_sound', path, '声音栏须完整：新版明确配乐选择与环境声，旧版保留原有固定声音要求'); return issues;
  }
  const isolation: VideoPromptPackageIssue[] = []
  validateUnitIsolation(prompt, input.durationSeconds, isolation, taskId, path)
  if (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds <= 0) {
    issue(issues, taskId, 'video_unit_duration', 'unit.duration_seconds', '生成单元实际时长须为正整数秒')
  }
  if (input.targetDurationSeconds !== undefined) {
    const target = promptTargetDurationSeconds(input.targetDurationSeconds)
    if (target === null) issue(issues, taskId, 'video_target_duration', 'unit.target_duration_seconds', '目标时长须为正整数秒')
    else if (target !== input.durationSeconds) issues.push({ severity: 'warning', code: 'video_unit_target_duration',
      path: 'unit.duration_seconds', taskId, message: sourceText('actualDurationSecondsTargetSecondsPreserveTheComplete', { value1: input.durationSeconds, value2: target }) })
  }
  // The approved handoff owns timing; model-facing prose owns action order.
  issues.push(...isolation)
  const references: VideoPromptPackageIssue[] = []
  validateReferenceTags(prompt, input.shotIds, input.referenceAssets, speakers, references, taskId, path, input.unitId)
  issues.push(...references)
  return issues
}
