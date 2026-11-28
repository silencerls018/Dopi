import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockedUserDataRoot = "";

vi.mock("electron", () => ({
  app: {
    getPath: () => mockedUserDataRoot,
    getAppPath: () => process.cwd(),
  },
}));

import { addUserPrompt, deleteUserPrompt, listUserPrompts, resetUserPromptCache, updateUserPrompt } from "./userPromptStore";

const tempRoots: string[] = [];

beforeEach(() => {
  mockedUserDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-userprompt-"));
  tempRoots.push(mockedUserDataRoot);
  resetUserPromptCache();
});

afterEach(() => {
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("userPromptStore", () => {
  it("视频封面保存、编辑和重新读取后保留，删除撤销可恢复", () => {
    const cover = { url: "oxlyc-local://asset/p/demo.mp4", type: "video" as const };
    const item = addUserPrompt({ prompt: "运镜", promptType: "video", cover });
    expect(item.mediaType).toBe("video");
    expect(item.referenceImages).toBeUndefined();
    updateUserPrompt(item.id, { title: "修改标题" });
    resetUserPromptCache();
    expect(listUserPrompts()[0]).toMatchObject({ mediaUrl: cover.url, mediaType: "video", title: "修改标题" });
    deleteUserPrompt(item.id);
    const restored = addUserPrompt({ prompt: item.prompt, promptType: item.promptType, cover });
    expect(restored.mediaUrl).toBe(cover.url);
    updateUserPrompt(restored.id, { cover: null });
    resetUserPromptCache();
    expect(listUserPrompts()[0].mediaUrl).toBe("");
  });

  it("图片提示词拒绝视频封面；视频切换图片时清除视频封面", () => {
    const cover = { url: "local://demo.mp4", type: "video" as const };
    expect(() => addUserPrompt({ prompt: "图片", promptType: "image", cover })).toThrow("图片提示词只支持图片封面");
    const item = addUserPrompt({ prompt: "视频", promptType: "video", cover });
    expect(updateUserPrompt(item.id, { promptType: "image" })[0].mediaUrl).toBe("");
  });

  it("视频封面优先于旧参考图，显式移除后不会恢复旧封面", () => {
    const item = addUserPrompt({ prompt: "视频", promptType: "video", referenceImages: [{ url: "local://old.png" }], cover: { url: "local://new.mp4", type: "video" } });
    expect(item.mediaUrl).toBe("local://new.mp4");
    expect(updateUserPrompt(item.id, { cover: null })[0].mediaUrl).toBe("");
  });
  it("add → list 落盘且可读回", () => {
    const item = addUserPrompt({ title: "黄昏剪影", prompt: "屋顶逆光少年", promptType: "image" });
    expect(item.id).toMatch(/^user-/);
    expect(item.origin).toBe("user");
    expect(item.source).toBe("我的");
    const list = listUserPrompts();
    expect(list).toHaveLength(1);
    expect(list[0]?.prompt).toBe("屋顶逆光少年");
    // 真落盘:重置内存缓存后从盘水合仍在
    resetUserPromptCache();
    expect(listUserPrompts()).toHaveLength(1);
  });

  it("空提示词拒绝写入", () => {
    expect(() => addUserPrompt({ prompt: "   ", promptType: "image" })).toThrow();
    expect(listUserPrompts()).toHaveLength(0);
  });

  it("无标题落「未命名提示词」,类型默认 image", () => {
    const item = addUserPrompt({ prompt: "纯文本", promptType: "video" });
    expect(item.title).toBe("未命名提示词");
    expect(item.promptType).toBe("video");
    expect(item.mediaType).toBe("video");
  });

  it("update 改内容 + 类型,mediaType 跟随,updatedAt 刷新", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const item = addUserPrompt({ title: "A", prompt: "old", promptType: "image" });
    const before = item.updatedAt;
    vi.setSystemTime(new Date("2026-01-01T00:00:01Z"));
    const after = updateUserPrompt(item.id, { prompt: "new", promptType: "video" });
    const updated = after.find((p) => p.id === item.id);
    expect(updated?.prompt).toBe("new");
    expect(updated?.promptType).toBe("video");
    expect(updated?.mediaType).toBe("video");
    expect(updated?.updatedAt).not.toBe(before);
    vi.useRealTimers();
  });

  it("update 可以新增、更换和移除卡片封面", () => {
    const item = addUserPrompt({ title: "A", prompt: "prompt", promptType: "image" });
    const withCover = updateUserPrompt(item.id, {
      referenceImages: [{ url: "oxlyc-local://asset/p/cover.png", title: "封面" }],
    }).find((prompt) => prompt.id === item.id);
    expect(withCover?.mediaUrl).toBe("oxlyc-local://asset/p/cover.png");
    expect(withCover?.mediaType).toBe("image");
    expect(withCover?.referenceImages).toEqual([{ url: "oxlyc-local://asset/p/cover.png", title: "封面" }]);

    const withoutCover = updateUserPrompt(item.id, { referenceImages: [] })
      .find((prompt) => prompt.id === item.id);
    expect(withoutCover?.mediaUrl).toBe("");
    expect(withoutCover?.referenceImages).toBeUndefined();
  });

  it("delete 移除指定条目,幂等", () => {
    const a = addUserPrompt({ prompt: "a", promptType: "image" });
    const b = addUserPrompt({ prompt: "b", promptType: "image" });
    const afterDel = deleteUserPrompt(a.id);
    expect(afterDel.map((p) => p.id)).toEqual([b.id]);
    expect(deleteUserPrompt(a.id).map((p) => p.id)).toEqual([b.id]); // 再删不报错
  });

  it("最近更新排前", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const a = addUserPrompt({ prompt: "first", promptType: "image" });
    vi.setSystemTime(new Date("2026-01-01T00:00:01Z"));
    addUserPrompt({ prompt: "second", promptType: "image" });
    vi.setSystemTime(new Date("2026-01-01T00:00:02Z"));
    updateUserPrompt(a.id, { prompt: "first-edited" });
    expect(listUserPrompts()[0]?.id).toBe(a.id); // a 刚编辑过,冒到顶
    vi.useRealTimers();
  });
});

describe("userPromptStore · 素材面收敛随迁字段(2026-07-22)", () => {
  it("referenceImages/tags 落盘,封面 mediaUrl 取首图", () => {
    const item = addUserPrompt({
      title: "赛博雨夜",
      prompt: "cyberpunk city, rainy night",
      promptType: "image",
      tags: ["网页提取", "画面复刻"],
      referenceImages: [
        { url: "oxlyc-local://asset/p1/a.png", title: "参考A", sourceUrl: "https://example.com/a" },
        { url: "oxlyc-local://asset/p1/b.png" },
      ],
    });
    expect(item.mediaUrl).toBe("oxlyc-local://asset/p1/a.png");
    expect(item.referenceImages).toHaveLength(2);
    expect(item.tags).toEqual(["网页提取", "画面复刻"]);
    resetUserPromptCache();
    const hydrated = listUserPrompts()[0];
    expect(hydrated?.referenceImages?.[0]?.url).toBe("oxlyc-local://asset/p1/a.png");
    expect(hydrated?.tags).toEqual(["网页提取", "画面复刻"]);
  });

  it("非法 referenceImages/超量 tags 被清洗,不落脏数据", () => {
    const item = addUserPrompt({
      prompt: "sanitize check",
      promptType: "video",
      tags: [" a ", "", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
      referenceImages: [{ url: "" } as { url: string }, { url: "ok://x" }, null as unknown as { url: string }],
    });
    expect(item.referenceImages).toHaveLength(1);
    expect(item.mediaUrl).toBe("ok://x");
    expect(item.tags).toHaveLength(8);
    expect(item.tags?.[0]).toBe("a");
  });
});
