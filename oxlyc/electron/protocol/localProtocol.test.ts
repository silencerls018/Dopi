import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  protocol: { handle: vi.fn() },
  net: {
    fetch: vi.fn(async (url: string, init?: RequestInit) => {
      const filePath = new URL(url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
      const bytes = fs.readFileSync(decodeURIComponent(filePath));
      const range = new Headers(init?.headers).get("range");
      if (!range) return new Response(bytes, { headers: { "Content-Type": "video/mp4" } });
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${bytes.length}` } });
      const suffix = !match[1] && match[2] ? Number(match[2]) : null;
      const start = suffix == null ? Number(match[1]) : Math.max(0, bytes.length - suffix);
      const end = suffix == null ? Number(match[2] || bytes.length - 1) : bytes.length - 1;
      if (start >= bytes.length || end < start) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${bytes.length}` } });
      return new Response(bytes.subarray(start, Math.min(end, bytes.length - 1) + 1), {
        status: 206,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(Math.min(end, bytes.length - 1) - start + 1),
          "Content-Range": `bytes ${start}-${Math.min(end, bytes.length - 1)}/${bytes.length}`,
        },
      });
    }),
  },
}));

let projectRoot = "";
let assetPath = "";

vi.mock("../projects/repository", () => ({
  resolveProjectRelativePath: vi.fn((_projectId: string, relativePath: string) => path.join(projectRoot, relativePath)),
}));

import { net } from "electron";
import { handleOxlycLocalRequest, hermesMediaPathFromUrl, setHermesRendererOrigin } from "./localProtocol";

beforeAll(() => {
  projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-local-protocol-"));
  assetPath = path.join(projectRoot, "assets", "generated", "clip.mp4");
  fs.mkdirSync(path.dirname(assetPath), { recursive: true });
  fs.writeFileSync(assetPath, Buffer.from("0123456789"));
});

afterAll(() => {
  if (projectRoot) fs.rmSync(projectRoot, { recursive: true, force: true });
});

function assetUrl(relativePath = "assets/generated/clip.mp4"): string {
  return `oxlyc-local://asset/project-a/${relativePath}`;
}

describe("handleOxlycLocalRequest", () => {
  it('allows transcript playback from the current renderer origin without trusting other local servers', async () => {
    setHermesRendererOrigin('http://127.0.0.1:44444/token/index.html');
    const url = `hermes-media://stream/${encodeURIComponent(assetPath)}`;
    for (const origin of ['http://127.0.0.1:44444', 'http://127.0.0.1:44445', 'https://untrusted.example']) {
      const response = await handleOxlycLocalRequest(new Request(url, {headers: {Origin: origin}}));
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin.endsWith(':44444') ? origin : 'oxlyc-local://hermes');
    }
  });
  it('serves the original Hermes transcript media scheme with seekable byte ranges', async () => {
    const url = `hermes-media://stream/${encodeURIComponent(assetPath)}`;
    expect(hermesMediaPathFromUrl(url)).toBe(assetPath);
    const response = await handleOxlycLocalRequest(new Request(url, { headers: { Range: 'bytes=3-5' } }));
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe('bytes 3-5/10');
    expect(await response.text()).toBe('345');
    const head = await handleOxlycLocalRequest(new Request(url, { method: 'HEAD' }));
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(await head.text()).toBe('');
    expect((await handleOxlycLocalRequest(new Request(url, { headers: { Range: 'bytes=20-' } }))).status).toBe(416);
  });
  it('rejects non-media and malformed Hermes stream targets', async () => {
    for (const target of ['relative.mp4', path.join(projectRoot, 'config.yaml'), path.join(projectRoot, 'index.html')]) {
      const url = `hermes-media://stream/${encodeURIComponent(target)}`;
      expect(hermesMediaPathFromUrl(url)).toBeNull();
      expect((await handleOxlycLocalRequest(new Request(url))).status).toBe(404);
    }
    expect(hermesMediaPathFromUrl('hermes-media://other/file.mp4')).toBeNull();
    expect(hermesMediaPathFromUrl('hermes-media://stream/%GG')).toBeNull();
    expect((await handleOxlycLocalRequest(new Request(`hermes-media://stream/${encodeURIComponent(assetPath)}`, { method: 'POST' }))).status).toBe(405);
  });
  it("serves byte ranges for video playback", async () => {
    const response = await handleOxlycLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=0-0" } }));

    expect(response.status).toBe(206);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Content-Range")).toBe("bytes 0-0/10");
    expect(response.headers.get("Content-Length")).toBe("1");
    expect(await response.text()).toBe("0");
    expect(vi.mocked(net.fetch).mock.calls.at(-1)?.[1]?.headers).toBeInstanceOf(Headers);
    expect(new Headers(vi.mocked(net.fetch).mock.calls.at(-1)?.[1]?.headers).get("range")).toBe("bytes=0-0");
  });

  it("serves suffix ranges", async () => {
    const response = await handleOxlycLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=-3" } }));

    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 7-9/10");
    expect(await response.text()).toBe("789");
  });

  it("rejects unsatisfiable ranges", async () => {
    const response = await handleOxlycLocalRequest(new Request(assetUrl(), { headers: { Range: "bytes=20-30" } }));

    expect(response.status).toBe(416);
    expect(response.headers.get("Content-Range")).toBe("bytes */10");
  });

  it("keeps full-file responses working", async () => {
    const response = await handleOxlycLocalRequest(new Request(assetUrl()));

    expect(response.status).toBe(200);
    expect(response.headers.get("Accept-Ranges")).toBe("bytes");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await response.text()).toBe("0123456789");
  });
});
