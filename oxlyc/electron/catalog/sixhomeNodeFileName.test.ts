// 「落盘文件名 = 节点的文件名」的单测（6home 通道用）。
//
// 6home 的成品 URL 自带的名字是任务号（9667_0_1793507967007.png），落到项目里
// 和画布节点（「22 社区调解室」）对不上号；这里锁住「节点标题 → 落盘文件名」的换算。
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readProject: vi.fn() }));
vi.mock("../projects/repository", () => ({ readProject: mocks.readProject }));

import {
  readSixhomeNodeTitle,
  resolveSixhomeNodeFileName,
  sixhomeNodeFileName,
  sixhomeNodeIdFromContext,
} from "./sixhomeNodeFileName";

describe("sixhomeNodeFileName：节点标题 → 落盘文件名", () => {
  it("生成节点没有扩展名 → 按媒体类型补一个", () => {
    expect(sixhomeNodeFileName("22 社区调解室", "image")).toBe("22 社区调解室.png");
    expect(sixhomeNodeFileName("01 周家客厅（白天）", "video")).toBe("01 周家客厅（白天）.mp4");
  });

  it("标题自带扩展名 → 原样用（别再补一个 .png.png）", () => {
    expect(sixhomeNodeFileName("周向东.png", "image")).toBe("周向东.png");
  });

  it("标题为空 / 只有空白 → 空串（调用方据此不传文件名，走老行为）", () => {
    expect(sixhomeNodeFileName("", "image")).toBe("");
    expect(sixhomeNodeFileName("   ", "image")).toBe("");
  });
});

describe("readSixhomeNodeTitle：从项目画布里找节点", () => {
  it("活动画布（payload.generationCanvas.nodes）里找得到", () => {
    mocks.readProject.mockReturnValue({
      payload: { generationCanvas: { nodes: [{ id: "n1", title: "22 社区调解室" }] } },
    });
    expect(readSixhomeNodeTitle("p1", "n1")).toBe("22 社区调解室");
  });

  it("场次画布（payload.generationCanvases[].snapshot.nodes）里也找得到", () => {
    mocks.readProject.mockReturnValue({
      payload: { generationCanvases: [{ id: "c1", name: "1-1", snapshot: { nodes: [{ id: "n2", title: "36 城郊修车铺" }] } }] },
    });
    expect(readSixhomeNodeTitle("p1", "n2")).toBe("36 城郊修车铺");
  });

  it("节点不在 / 项目读不到 → 空串（不编名字）", () => {
    mocks.readProject.mockReturnValue({ payload: { generationCanvas: { nodes: [{ id: "n1", title: "x" }] } } });
    expect(readSixhomeNodeTitle("p1", "nope")).toBe("");
    mocks.readProject.mockReturnValue(null);
    expect(readSixhomeNodeTitle("p1", "n1")).toBe("");
    mocks.readProject.mockImplementation(() => {
      throw new Error("项目读不了");
    });
    expect(readSixhomeNodeTitle("p1", "n1")).toBe("");
  });

  it("resolveSixhomeNodeFileName 一步到位", () => {
    mocks.readProject.mockReturnValue({
      payload: { generationCanvas: { nodes: [{ id: "n1", title: "22 社区调解室" }] } },
    });
    expect(resolveSixhomeNodeFileName("p1", "n1", "image")).toBe("22 社区调解室.png");
    expect(resolveSixhomeNodeFileName("p1", "n1", "video")).toBe("22 社区调解室.mp4");
  });
});

describe("sixhomeNodeIdFromContext：从模板 context 取节点 id", () => {
  it("取 request.extras.nodeId", () => {
    expect(sixhomeNodeIdFromContext({ request: { extras: { nodeId: "gen-v2-image-abc" } } })).toBe("gen-v2-image-abc");
  });

  it("没有 / 结构不对 → 空串", () => {
    expect(sixhomeNodeIdFromContext(undefined)).toBe("");
    expect(sixhomeNodeIdFromContext({})).toBe("");
    expect(sixhomeNodeIdFromContext({ request: {} })).toBe("");
  });
});
