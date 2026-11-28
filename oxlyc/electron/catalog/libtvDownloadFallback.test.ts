import { describe, expect, it } from "vitest";
import { isLibtvResultUrl, libtvDownloadFallbackTestUtils } from "./libtvDownloadFallback";

describe("libtvDownloadFallback", () => {
  it("只接受 LibLib 官方 HTTPS 资源域", () => {
    expect(isLibtvResultUrl("https://libtv-res.liblib.art/a.png")).toBe(true);
    expect(isLibtvResultUrl("https://evil.example/a.png")).toBe(false);
    expect(isLibtvResultUrl("http://libtv-res.liblib.art/a.png")).toBe(false);
  });

  it("候选只取生成输出节点并按新到旧排序", () => {
    const rows = libtvDownloadFallbackTestUtils.outputNodeRows({ nodes: [
      { id: "old", name: "oxlyc-100", type: "image" },
      { id: "ref", name: "oxlyc-ref-200-image-0", type: "image" },
      { id: "new", name: "oxlyc-300", type: "video" },
    ] });
    expect(rows.map((row) => row.id)).toEqual(["new", "old"]);
  });

  it("详情匹配必须是完整 URL，不用模糊字符串猜节点", () => {
    const detail = { data: { url: ["https://cdn/a.png"], prompt: "https://cdn/a.png extra" } };
    expect(libtvDownloadFallbackTestUtils.containsExactUrl(detail, "https://cdn/a.png")).toBe(true);
    expect(libtvDownloadFallbackTestUtils.containsExactUrl(detail, "https://cdn/a")).toBe(false);
  });

  it("官方通道兜底下载必须请求无水印原链", () => {
    expect(libtvDownloadFallbackTestUtils.libtvDownloadArgs("node-1", "project-1", "C:\\out")).toEqual([
      "download",
      "-n", "node-1",
      "-p", "project-1",
      "-o", "C:\\out",
      "--watermark",
      "false",
    ]);
  });

  it('resolves output URLs without mistaking another node input for the original', () => {
    const source = 'https://cdn/source.mp4';
    expect(libtvDownloadFallbackTestUtils.hasOutputUrl({ data: { url: [source] } }, source)).toBe(true);
    expect(libtvDownloadFallbackTestUtils.hasOutputUrl({ data: { url: ['https://cdn/hd.mp4'], videoList: [source], prompt: source } }, source)).toBe(false);
  });

  it('retains the original-file flags for older compatible clients', () => {
    expect(libtvDownloadFallbackTestUtils.libtvDownloadArgs('n', 'p', 'out', false).slice(-2)).toEqual(['--without-ai-watermark', '--vip']);
  });
});
