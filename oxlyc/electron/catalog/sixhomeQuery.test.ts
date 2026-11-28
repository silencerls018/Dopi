// 6home **查询链路**（轮询 / 重新拉取）的回归测试。
//
// 根因（2026-11-01 用户实测：6home 的片子已经出了，关掉画布再打开就再也取不回来）：
// 6home 的登录态是**会话 cookie**——cookie 库不落盘，App 一重启就没了。重启后拉任务列表页
// 拿到的是 7,935 字节的**登录页**（解析出 0 张卡）→ 旧代码把「找不到这张卡」一律说成
// `running`（还在生成）→ 节点永远卡在「仍在生成 · 已超常规时长」，已经出了的片子永远取不回来。
//
// 修法两条：
//   ① 查询链路自己续登（与提交链路同一套 ensureSixhomeSession）；续不上就**如实报「会话已失效」**，
//      绝不再谎报「还在生成」。
//   ② 列表页 20 张/页，目标任务可能滚到后面几页 → 会翻页找（第 1 页没有就往后翻）。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock, ensureSessionMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  ensureSessionMock: vi.fn(),
}));

vi.mock("./sixhomeSession", () => ({
  sixhomeFetch: (...args: unknown[]) => fetchMock(...args),
  ensureSixhomeSession: (...args: unknown[]) => ensureSessionMock(...args),
  buildMultipartBody: () => ({ body: Buffer.alloc(0), contentType: "" }),
}));

import { querySixhomeTask } from "./sixhomeJobs";

/** 线上未登录时任意路径返回的登录页（7,935 字节那种）。 */
const LOGIN_PAGE = `<html><body><form action="/loginact" method="post">
  <input type="text" name="username" /><input type="password" name="password" />
  <button type="submit">登录</button></form></body></html>`;

/** 一张任务卡（线上结构：data-task-id / data-task-status，成片 URL 在 playVideo 里）。 */
const card = (id: string, status: number, videoUrl = "", error = ""): string => `
  <div class="panel panel-default cv-task-card" data-task-id="${id}" data-task-status="${status}">
    <div class="panel-body">
      ${videoUrl ? `<a onclick="playVideo('${videoUrl}', this)">播放</a>` : ""}
      ${error ? `<span class="cv-status-badge--fail">失败</span><div class="font-size-10">${error}</div>` : ""}
    </div>
  </div>`;

const page = (html: string): { status: number; finalUrl: string; contentType: string; bytes: Buffer } => ({
  status: 200,
  finalUrl: "https://createus.6home.cn/cretevideoTask/list",
  contentType: "text/html",
  bytes: Buffer.from(html, "utf8"),
});

beforeEach(() => {
  fetchMock.mockReset();
  ensureSessionMock.mockReset();
  ensureSessionMock.mockResolvedValue("password");
});

describe("6home 查询链路：会话掉了要自己续上，别谎报「还在生成」", () => {
  it("列表页是登录页 → 自动续登 → 重拉拿到成片（用户实测的回归场景）", async () => {
    fetchMock
      .mockResolvedValueOnce(page(LOGIN_PAGE))
      .mockResolvedValueOnce(page(card("15766", 2, "https://oss.example/15766_0_1.mp4")));

    const result = await querySixhomeTask("15766");

    expect(ensureSessionMock).toHaveBeenCalledTimes(1);
    expect(result.gen_status).toBe("succeeded");
    expect(result.video_url).toEqual(["https://oss.example/15766_0_1.mp4"]);
    expect(result.submit_id).toBe("15766");
  });

  it("续登也续不上 → 抛「会话已失效」人话错误（不是返回 running 干等）", async () => {
    fetchMock.mockResolvedValue(page(LOGIN_PAGE));
    ensureSessionMock.mockRejectedValue(new Error("6home 会话已失效，请重新登录 6home 账号。"));

    await expect(querySixhomeTask("15766")).rejects.toThrow(/会话已失效/);
  });

  it("续登后拿到的还是登录页 → 同样报「会话已失效」", async () => {
    fetchMock.mockResolvedValue(page(LOGIN_PAGE));

    await expect(querySixhomeTask("15766")).rejects.toThrow(/会话已失效/);
  });

  it("会话正常时不碰登录（轮询每 3 秒一次，不能每 tick 都去登录一次）", async () => {
    fetchMock.mockResolvedValue(page(card("15766", 1)));

    const result = await querySixhomeTask("15766");

    expect(ensureSessionMock).not.toHaveBeenCalled();
    expect(result.gen_status).toBe("running");
  });
});

describe("6home 查询链路：列表页会分页，目标任务不能只看第 1 页", () => {
  it("第 1 页没有、第 2 页有 → 翻页找到并返回成片", async () => {
    fetchMock
      .mockResolvedValueOnce(page(card("15766", 1)))
      .mockResolvedValueOnce(page(card("15765", 2, "https://oss.example/15765_0_1.mp4")));

    const result = await querySixhomeTask("15765");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("page=2");
    expect(result.gen_status).toBe("succeeded");
    expect(result.video_url).toEqual(["https://oss.example/15765_0_1.mp4"]);
  });

  it("翻遍几页都没有 → 如实说「还在生成」（不谎报失败，也绝不重发付费任务）", async () => {
    fetchMock.mockResolvedValue(page(card("15600", 2, "https://oss.example/15600.mp4")));

    const result = await querySixhomeTask("15766");

    expect(result.gen_status).toBe("running");
    expect(result.video_url).toEqual([]);
  });
});

describe("6home 查询链路：状态词照线上 data-task-status 归一", () => {
  it("成功 → succeeded + 成片直链", async () => {
    fetchMock.mockResolvedValue(page(card("15766", 2, "https://oss.example/15766_0_1.mp4")));
    const result = await querySixhomeTask("15766");
    expect(result.gen_status).toBe("succeeded");
    expect(result.fail_reason).toBe("");
  });

  it("失败 → failed + 上游的人话原因", async () => {
    fetchMock.mockResolvedValue(page(card("15766", 3, "", "积分不足，请充值")));
    const result = await querySixhomeTask("15766");
    expect(result.gen_status).toBe("failed");
    expect(result.fail_reason).toBe("积分不足，请充值");
  });
});
