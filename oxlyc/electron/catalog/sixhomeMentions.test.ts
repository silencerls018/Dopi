// 6home 提示词 **@ 引用**的规范化 + 补齐（提交前，纯逻辑）。
//
// 官网会校验提示词里的 @ 引用：标签写法对不上、或者**槽位里有素材却没有被引用**，都会被拒
//（"提示词中的 @ 引用无效，请检查参考图"，2026-10-31 真机实测两次）。
// 这层补齐就是官网前端「素材进槽位就自动插 chip」的等价物，放在提交前做，不拿请求去撞上游的闸。

import { describe, expect, it } from "vitest";
import { normalizeSixhomeMentions } from "./sixhomeMentions";

describe("@ 引用形态规范化", () => {
  it("转换画布引用并保留引用位置", () => {
    const out = normalizeSixhomeMentions("在 @image1 后播放 @audio1", { images: 1, audios: 1 });
    expect(out.prompt).toBe("在 @图1 后播放 @音频1");
    expect(out.added).toEqual([]);
  });

  it("@ 标签后紧跟文字 → 补一个空格（官网 chip 是独立元素，后面带空格）", () => {
    const out = normalizeSixhomeMentions("@图1是男性角色\n@图2是场景", { images: 2, audios: 0 });
    expect(out.prompt).toContain("@图1 是男性角色");
    expect(out.prompt).toContain("@图2 是场景");
  });

  it("行首空白 + @ 标签 → 去掉行首空白", () => {
    const out = normalizeSixhomeMentions("【素材引用】\n @图1 是男性角色", { images: 1, audios: 0 });
    expect(out.prompt).toContain("\n@图1 是男性角色");
    expect(out.prompt).not.toContain("\n @图1");
  });

  it("已经在行内的引用不动（不重复补空格）", () => {
    const out = normalizeSixhomeMentions("@图1 是男性角色", { images: 1, audios: 0 });
    expect(out.prompt).toBe("@图1 是男性角色");
    expect(out.added).toEqual([]);
  });
});

describe("@ 引用完整性补齐", () => {
  it("音频已上传但提示词里没引用 → 补进【素材引用】块（这正是真机被拒的那次）", () => {
    const out = normalizeSixhomeMentions(
      "【素材引用】\n@图1 是男性角色：伊莱\n@图2 是场景：维修站\n\n特写 close-up",
      { images: 2, audios: 1 },
    );
    expect(out.existing).toEqual(["图1", "图2"]);
    expect(out.added).toEqual(["@音频1"]);
    expect(out.prompt).toContain("@音频1");
    // 补在【素材引用】块内（下一个空行之前），不是塞到提示词最末尾
    const lines = out.prompt.split("\n");
    expect(lines[lines.findIndex((l) => l.includes("【素材引用】")) + 3]).toContain("@音频1");
    expect(lines[lines.length - 1]).toContain("特写 close-up");
  });

  it("缺好几张图的引用 → 一次全补上（上游看到的素材都要被引用）", () => {
    const out = normalizeSixhomeMentions("【素材引用】\n@图1 是角色", { images: 3, audios: 0 });
    expect(out.added).toEqual(["@图2", "@图3"]);
    expect(out.prompt).toContain("@图2 @图3");
  });

  it("引用都齐 → 一行不改", () => {
    const prompt = "【素材引用】\n@图1 是角色\n@图2 是场景\n@音频1 是音色";
    const out = normalizeSixhomeMentions(prompt, { images: 2, audios: 1 });
    expect(out.added).toEqual([]);
    expect(out.prompt).toBe(prompt);
  });

  it("提示词里没有【素材引用】块 → 补到末尾", () => {
    const out = normalizeSixhomeMentions("一个戴眼镜的男人在维修站", { images: 1, audios: 0 });
    expect(out.added).toEqual(["@图1"]);
    expect(out.prompt.endsWith("@图1")).toBe(true);
  });

  it("没有任何素材 → 提示词原样返回（不乱加东西）", () => {
    const prompt = "一个戴眼镜的男人在维修站";
    const out = normalizeSixhomeMentions(prompt, { images: 0, audios: 0 });
    expect(out.prompt).toBe(prompt);
    expect(out.added).toEqual([]);
  });
});
