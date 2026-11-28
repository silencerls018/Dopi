// 6home 两条链路（视频 / 生图）共用的「这条任务是不是我刚提交的那条」判据。
//
// 为什么需要它（2026-11-01 真机事故）：DOPI 画布会**并发提交多个节点**，而 6home 的提交
// 成功后只回一个 303 跳列表页（生图）或一个结果页（视频）——**都不带新任务号**。
// 于是通道只能靠「列表页里比提交前更大的 ID」来认领自己的任务：
//
//   提交 A（任务 9686）┐ 并发
//   提交 B（任务 9687）┘ → A 解析列表页时 9687 已经在了 → A 领走了 B 的任务
//
// 后果不是报错，而是**静默拿错图**：节点显示的是别人的成片，自己那条任务的图白等、
// 白扣积分（真机实测：6 个节点绑错，3 条任务的图彻底没人看，每条 40 积分）。
//
// 唯一可靠的身份凭证是**提示词**：线上卡片存的就是提交时的原文（整段，不截断）。
// 实测（2026-11-01 登录态抓原始 HTML）：
//   - 视频卡 `<h5 class="cv-task-prompt" title="…">`：**title 属性是全文**（最长 2933 字），
//     内层正文被 CSS 截断（20/20 张卡的内层都比 title 短）→ 只能认 title。
//   - 生图卡 `<div class="cv-card-prompt" title="…">`：title 与正文等长且都是全文。
// 所以认领顺序改成：
//   ① 提示词对得上的（并发时唯一能自证的字段）→ 取其中最新的一条；
//   ② 没有提示词可对（站点不展示提示词 / 解析失败）→ 回落「最大 ID」（老行为，宁可错也不空）。

/** 提示词归一：压掉空白差异（线上卡片的换行/缩进与我们提交串可能不同）。 */
export function normalizeSixhomePrompt(text: string | null | undefined): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * 两段提示词是否同一条任务。
 *
 * - 归一后**完全相等** → 同一条（线上实测就是这个口径：卡片里的提示词 = 我们提交的那句，一字不差）。
 * - 一段是另一段的**前缀** → 也算同一条（站点可能截断展示）。但前缀至少要有
 *   {@link SIXHOME_PROMPT_MATCH_MIN_CHARS} 个字——更短的前缀（"社区服务中心"这种）
 *   在同题材批量出图里很容易撞车，会把两条不同的任务认成一条。
 */
export const SIXHOME_PROMPT_MATCH_MIN_CHARS = 16;

export function sameSixhomePrompt(
  cardPrompt: string | null | undefined,
  sentPrompt: string | null | undefined,
): boolean {
  const card = normalizeSixhomePrompt(cardPrompt);
  const sent = normalizeSixhomePrompt(sentPrompt);
  if (!card || !sent) return false;
  if (card === sent) return true;
  const shorter = card.length <= sent.length ? card : sent;
  const longer = card.length <= sent.length ? sent : card;
  if (shorter.length < SIXHOME_PROMPT_MATCH_MIN_CHARS) return false;
  return longer.startsWith(shorter);
}

/**
 * 解 HTML 实体（提示词是从 title 属性里抠出来的，线上会转义 `&` `<` `"` 等）。
 *
 * 为什么单独一份、不复用 sixhomeContract.ts 里那份：那份服务于**表单字段值**解析
 * （口径固定、只认 5 个实体）；这份服务于**提示词比对**，需要额外认 `&nbsp;` 与数字实体
 * （`&#39;` / `&#x27;`），两者用途不同，混用会顺手改掉表单解析的行为。
 */
export function decodeSixhomeHtmlEntities(text: string): string {
  return String(text ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_all, hex: string) => codePointOf(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_all, dec: string) => codePointOf(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    // &amp; 必须放最后：先解它会把 "&amp;lt;" 误解成 "<"。
    .replace(/&amp;/g, "&");
}

function codePointOf(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

/**
 * 从一段卡片 HTML 里抠出提示词（**优先 title 属性**，其次内层正文）。
 *
 * 为什么必须优先 title：线上视频卡的正文被 CSS 截断（实测 20/20 张卡的内层正文都比 title 短），
 * 拿正文比对会认不出任务。生图卡两者等长，但同样按 title 取（口径统一）。
 *
 * @param tag       标签名（视频是 h5，生图是 div）
 * @param className 承载提示词的 class（视频是 cv-task-prompt，生图是 cv-card-prompt）
 */
export function extractSixhomeCardPrompt(block: string, tag: "h5" | "div", className: string): string {
  const re = new RegExp(
    `<${tag} class="[^"]*\\b${className}\\b[^"]*"(?:\\s+title="([^"]*)")?[^>]*>([\\s\\S]*?)<\\/${tag}>`,
  );
  const match = re.exec(String(block ?? ""));
  if (!match) return "";
  const title = decodeSixhomeHtmlEntities(match[1] ?? "").trim();
  if (title) return title;
  return decodeSixhomeHtmlEntities(match[2] ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 认领策略：靠提示词认出来的，还是只能回落「最大 ID」。 */
export type SixhomeClaimStrategy = "prompt" | "fallback-max-id";

export type SixhomeClaimedCard<T> = {
  card: T;
  strategy: SixhomeClaimStrategy;
};

/**
 * 在列表页里认领「属于本次提交」的那张卡（纯函数，可单测）。
 *
 * @param cards      列表页解析出的全部卡片
 * @param beforeMax  提交前的最大任务号（只有比它新的才是候选）
 * @param sentPrompt 本次提交**实际发出去**的提示词（视频侧要传补完 @ 引用之后的那句）
 */
export function claimFreshSixhomeCard<T extends { id: string; prompt?: string }>(
  cards: T[],
  beforeMax: number,
  sentPrompt: string | null | undefined,
): SixhomeClaimedCard<T> | null {
  const fresh = cards.filter((card) => Number(card.id) > beforeMax);
  if (!fresh.length) return null;
  const matched = fresh.filter((card) => sameSixhomePrompt(card.prompt, sentPrompt));
  // 提示词对不上 → 回落「最大 ID」（老行为：宁可猜最新那条，也不让节点空着）。
  const pool = matched.length ? matched : fresh;
  const card = pool.reduce((best, item) => (Number(item.id) > Number(best.id) ? item : best));
  return { card, strategy: matched.length ? "prompt" : "fallback-max-id" };
}
