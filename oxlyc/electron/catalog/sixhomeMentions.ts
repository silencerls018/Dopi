// 6home 提示词里的 **@ 引用**规范化 + 完整性补齐（提交前做，纯函数）。
//
// 为什么需要：官网**校验**提示词里的 @ 引用，两种情况都会被拒
//（"提示词中的 @ 引用无效，请检查参考图"，2026-10-31 真机实测两次）：
//   ① 标签写法对不上（6home 认 @图N / @音频N，不是 @imageN / @audioN）；
//   ② **槽位里有素材，却没有对应的 @ 引用**。
//
// 第 ② 种是怎么漏的：DOPI 侧 prompt 里存的是 `@[asset:<url>]` 标记，发送时投影成 @图N/@音频N；
// 而投影（src/workbench/assets/promptMentions.ts）在**url 对不上**时会把这个标记静默换成空串
// （那是「删 tile 时清理孤儿 chip」的设计）。于是槽位里的素材照常被上传（上游会看到文件），
// 但提示词里没有它的 @ 引用 → 上游直接拒。
//
// 官网网页端的对应行为是：素材进了槽位，前端就自动在【素材引用】里插上 chip，发送时变成 @图N/@音频N。
// 这里就是在**提交前**把官网那层补齐，顺带把 @ 标签的书写形态规范化（官方的 chip 后面带空格）。
//
// 纯函数，可单测；只在 6home 通道层调用，不影响其他渠道。

/** 一行里的 @ 标签（图/音频 + 序号）。 */
const SIXHOME_MENTION_RE = /@(图|音频)(\d+)/g;

/** 素材引用块的标题行（官网前端也是往这一块里插 chip）。 */
const SIXHOME_REFERENCE_BLOCK_TITLE = "【素材引用】";

export type SixhomeMentionCounts = {
  /** 已上传的参考图数量。 */
  images: number;
  /** 已上传的自定义音频段数。 */
  audios: number;
};

export type SixhomeMentionResult = {
  /** 规范化 + 补齐后的提示词。 */
  prompt: string;
  /** 原本就有的 @ 引用（去重、升序无关）。 */
  existing: string[];
  /** 本次补进去的 @ 引用。 */
  added: string[];
  /** 补齐后仍缺的引用（正常情况下为空）。 */
  missing: string[];
};

/**
 * 规范化 + 补齐：
 *   ① 行首空白 + @ 标签 → 去掉行首空白（官网的 chip 总在行首或行内空白处）；
 *   ② @ 标签后紧跟非空白字符 → 补一个空格（官网 chip 是独立元素，后面带空格）；
 *   ③ 槽位里有素材却没有 @ 引用 → 补进【素材引用】块末尾。
 */
export function normalizeSixhomeMentions(
  prompt: string,
  counts: SixhomeMentionCounts,
): SixhomeMentionResult {
  const normalized = prompt.replace(/@image(\d+)/g, "@图$1").replace(/@audio(\d+)/g, "@音频$1");
  const lines = normalized.split("\n").map((line) => {
    const trimmedStart = line.replace(/^[ \t]+(?=@)/, "");
    return trimmedStart.replace(/@(图|音频)(\d+)(?=[^\s\d])/g, "@$1$2 ");
  });
  let text = lines.join("\n");

  const existing = new Set<string>();
  for (const match of text.matchAll(SIXHOME_MENTION_RE)) {
    existing.add(`${match[1]}${match[2]}`);
  }

  const missing: string[] = [];
  for (let n = 1; n <= counts.images; n += 1) {
    if (!existing.has(`图${n}`)) missing.push(`@图${n}`);
  }
  for (let n = 1; n <= counts.audios; n += 1) {
    if (!existing.has(`音频${n}`)) missing.push(`@音频${n}`);
  }

  const added: string[] = [];
  if (missing.length) {
    text = appendToReferenceBlock(text, missing);
    added.push(...missing);
  }

  return { prompt: text, existing: [...existing], added, missing: [] };
}

/** 把引用追加到【素材引用】块末尾；找不到该块就追加到整段提示词末尾。 */
function appendToReferenceBlock(text: string, mentions: string[]): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.includes(SIXHOME_REFERENCE_BLOCK_TITLE));
  if (start < 0) {
    return `${text.replace(/\s+$/, "")}\n${mentions.join(" ")}`;
  }
  // 块 = 标题行之后、到下一个空行或下一个【…】标题行为止
  let end = start + 1;
  while (end < lines.length && lines[end].trim() && !lines[end].trim().startsWith("【")) end += 1;
  lines.splice(end, 0, mentions.join(" "));
  return lines.join("\n");
}
