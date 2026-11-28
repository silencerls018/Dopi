// 6home 两条链路共用的「任务身份判据」单测。
//
// 这组判据是 2026-11-01 真机事故的直接补丁：并发提交时「比提交前更大的任务号」
// 会把**别人的任务**领走（6 个节点绑错、3 条任务的图没人看，每条 40 积分）。
// 现在靠**提示词自证身份**——线上卡片存的就是提交原文（整段，不截断）。
import { describe, expect, it } from "vitest";
import {
  SIXHOME_PROMPT_MATCH_MIN_CHARS,
  claimFreshSixhomeCard,
  decodeSixhomeHtmlEntities,
  extractSixhomeCardPrompt,
  normalizeSixhomePrompt,
  sameSixhomePrompt,
} from "./sixhomeTaskIdentity";

describe("提示词归一与比对", () => {
  it("空白差异不算差异（线上卡片是 CRLF/多行，我们发的是 LF）", () => {
    expect(normalizeSixhomePrompt("  社区\r\n会议室\t白天  ")).toBe("社区 会议室 白天");
    expect(sameSixhomePrompt("社区\r\n会议室", "社区\n会议室")).toBe(true);
  });

  it("完全相等 → 同一条（线上实测就是这个口径：一字不差）", () => {
    expect(sameSixhomePrompt("临街快递代收点门面，下午", "临街快递代收点门面，下午")).toBe(true);
  });

  it("前缀够长（≥16 字）→ 也算同一条（站点可能截断展示）", () => {
    const full = "社区服务中心会议室，白天上午，无人物，真实摄影";
    const cut = full.slice(0, 20);
    expect(cut.length).toBeGreaterThanOrEqual(SIXHOME_PROMPT_MATCH_MIN_CHARS);
    expect(sameSixhomePrompt(cut, full)).toBe(true);
    expect(sameSixhomePrompt(full, cut)).toBe(true);
  });

  it("前缀太短 → 不算同一条（同题材批量出图里「社区服务中心」这种会撞车）", () => {
    expect(sameSixhomePrompt("社区服务中心", "社区服务中心会议室，白天上午，无人物，真实摄影")).toBe(false);
  });

  it("内容不同 → 不是同一条", () => {
    expect(sameSixhomePrompt("社区服务中心会议室，白天上午", "临街快递代收点门面，下午")).toBe(false);
  });

  it("任一侧为空 → 不是同一条（没有凭证就别硬认）", () => {
    expect(sameSixhomePrompt("", "社区服务中心会议室")).toBe(false);
    expect(sameSixhomePrompt("社区服务中心会议室", "")).toBe(false);
  });
});

describe("claimFreshSixhomeCard：并发提交时按提示词认领任务", () => {
  const cards = [
    { id: "9686", prompt: "社区服务中心会议室，白天上午，无人物" },
    { id: "9687", prompt: "临街快递代收点门面，下午，无人物" },
  ];

  it("提示词对得上 → 认它（哪怕它不是最大的 ID：这才是并发时的正解）", () => {
    const claim = claimFreshSixhomeCard(cards, 9685, "社区服务中心会议室，白天上午，无人物");
    expect(claim?.card.id).toBe("9686");
    expect(claim?.strategy).toBe("prompt");
  });

  it("提示词都对不上 → 回落最大 ID（宁可猜最新那条，也不让节点空着）", () => {
    const claim = claimFreshSixhomeCard(cards, 9685, "完全不相干的另一条提示词内容");
    expect(claim?.card.id).toBe("9687");
    expect(claim?.strategy).toBe("fallback-max-id");
  });

  it("候选里有多个提示词相同 → 取其中最新的一个", () => {
    const dup = [
      { id: "9700", prompt: "同一个提示词" },
      { id: "9701", prompt: "同一个提示词" },
    ];
    const claim = claimFreshSixhomeCard(dup, 9699, "同一个提示词");
    expect(claim?.card.id).toBe("9701");
    expect(claim?.strategy).toBe("prompt");
  });

  it("没有比提交前更大的任务号 → null（提交压根没建出任务）", () => {
    expect(claimFreshSixhomeCard(cards, 9999, "社区服务中心会议室，白天上午，无人物")).toBeNull();
  });

  it("卡片没带提示词（站点不展示 / 解析失败）→ 回落最大 ID", () => {
    const noPrompt = [{ id: "9686" }, { id: "9687" }];
    const claim = claimFreshSixhomeCard(noPrompt, 9685, "社区服务中心会议室，白天上午，无人物");
    expect(claim?.card.id).toBe("9687");
    expect(claim?.strategy).toBe("fallback-max-id");
  });
});

describe("extractSixhomeCardPrompt：认 title 属性里的全文", () => {
  it("视频卡：title 是全文、内层正文被 CSS 截断 → 取 title（原样保留换行，比对时再归一）", () => {
    const block = [
      '<h5 class="cv-task-prompt" title="第一行\n第二行 @图1 是场景">',
      "第一行 第二行 @图1 是场景",
      "</h5>",
    ].join("");
    expect(extractSixhomeCardPrompt(block, "h5", "cv-task-prompt")).toBe("第一行\n第二行 @图1 是场景");
  });

  it("生图卡：title 与正文等长 → 取 title", () => {
    const block = '<div class="cv-card-prompt" title="灵堂，白天，无人物">灵堂，白天，无人物</div>';
    expect(extractSixhomeCardPrompt(block, "div", "cv-card-prompt")).toBe("灵堂，白天，无人物");
  });

  it("没有 title 属性 → 回落内层正文", () => {
    const block = '<div class="cv-card-prompt">灵堂，白天，无人物</div>';
    expect(extractSixhomeCardPrompt(block, "div", "cv-card-prompt")).toBe("灵堂，白天，无人物");
  });

  it("标签不在 → 空串（不瞎猜）", () => {
    expect(extractSixhomeCardPrompt("<div class=\"other\">x</div>", "div", "cv-card-prompt")).toBe("");
  });
});

describe("decodeSixhomeHtmlEntities", () => {
  it("认常见实体与数字实体", () => {
    expect(decodeSixhomeHtmlEntities("a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;")).toBe("a & b <c> \"d\" 'e'");
    expect(decodeSixhomeHtmlEntities("&#x4E2D;&#25991;")).toBe("中文");
    expect(decodeSixhomeHtmlEntities("a&nbsp;b")).toBe("a b");
  });

  it("&amp; 放最后解（不二次解码）", () => {
    expect(decodeSixhomeHtmlEntities("&amp;lt;")).toBe("&lt;");
  });

  it("空值 → 空串", () => {
    expect(decodeSixhomeHtmlEntities("")).toBe("");
  });
});
