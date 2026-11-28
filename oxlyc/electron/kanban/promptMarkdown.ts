import { promptVariantLabel, type PromptVariantKey } from '../shared/promptDuration';

export type MarkdownPromptUnit = {
  unit_id: string;
  shot_ids: string[];
  duration_seconds: number;
  prompt: string;
};

export type MarkdownVideoPromptPackage = {
  schema?: string;
  script_title: string;
  delivery_warnings?: string[];
  variants: Record<PromptVariantKey, MarkdownPromptUnit[]>;
};

const WINDOWS_RESERVED_SEGMENT = /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\..*)?$/i;

/** Pure filename sanitizer shared by Electron disk export and renderer canvas delivery. */
export function sanitizePromptPathSegment(value: string, fallback: string, maxLength = 80): string {
  const limit = Math.max(1, Math.floor(maxLength));
  const clean = (source: string): string => {
    const withoutControlCharacters = Array.from(source, (character) =>
      character.charCodeAt(0) < 32 ? " " : character,
    ).join("");
    const replaced = withoutControlCharacters
      .replace(/[<>:"/\\|?*]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[. ]+$/g, "");
    const sliced = Array.from(replaced)
      .slice(0, limit)
      .join("")
      .replace(/[. ]+$/g, "");
    if (!sliced || sliced === "." || sliced === "..") return "";
    return WINDOWS_RESERVED_SEGMENT.test(sliced) ? `_${sliced}` : sliced;
  };
  return clean(String(value || "")) || clean(String(fallback || "")) || "未命名";
}

export function finalPromptArtifactFileName(input: {
  taskId: string;
  taskTitle: string;
  filenameLabel?: string;
}): string {
  const title = sanitizePromptPathSegment(input.taskTitle, "最终提示词", 80);
  const taskId = sanitizePromptPathSegment(input.taskId, "task", 64);
  const label = input.filenameLabel ? `-${sanitizePromptPathSegment(input.filenameLabel, "", 24)}` : "";
  return `${title}${label}-${taskId}.md`;
}

function markdownFence(content: string): string {
  const longest = Math.max(0, ...[...content.matchAll(/`+/g)].map((match) => match[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

function fencedPrompt(prompt: string): string {
  const content = String(prompt || "").trim();
  const fence = markdownFence(content);
  return `${fence}text\n${content}\n${fence}`;
}

/** Fenced model input; modern exports keep orchestration metadata outside the document. */
export function videoPromptVariantMarkdown(
  payload: MarkdownVideoPromptPackage,
  variant: PromptVariantKey,
): string {
  if (payload.schema === 'final-video-prompts/v3') {
    return `${(payload.variants[variant] ?? []).map(unit => fencedPrompt(unit.prompt)).join("\n\n---\n\n")}\n`;
  }
  const limit = promptVariantLabel(variant);
  const title = String(payload.script_title || "").trim() || "最终视频提示词";
  const sections = (payload.variants[variant] ?? []).map((unit, index) => [
    `## 生成单元 ${index + 1} · ${unit.unit_id} · ${unit.duration_seconds} 秒 · 镜头 ${unit.shot_ids.join(" + ")}`,
    fencedPrompt(unit.prompt),
  ].join("\n\n"));
  const warnings = payload.delivery_warnings?.length
    ? `交付提醒：${payload.delivery_warnings.length} 项可复核内容，提示词已交付。提醒不属于视频提示词。\n\n<details>\n<summary>查看提醒</summary>\n\n${payload.delivery_warnings.map(warning => `- ${warning.replace(/\r?\n/g, ' ')}`).join('\n')}\n\n</details>\n\n` : '';
  return `# ${title} · ${limit}\n\n${warnings}${sections.join("\n\n")}\n`;
}

export function singlePromptMarkdown(prompt: string): string {
  return `# 最终提示词\n\n${fencedPrompt(prompt)}\n`;
}
