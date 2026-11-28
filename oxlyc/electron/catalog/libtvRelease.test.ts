import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseLibtvRelease } from "./libtvRelease";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../hardenedFetch", () => ({ hardenedFetch: mocks.fetch }));
const skillUrl = "https://liblibai-web-static.liblib.cloud/cli/channel-release/official-skill.zip";
const metadata = (version = "1.2.0", skill = skillUrl) => ({ code: 0, data: { linkUrl: JSON.stringify({ version, skill }) } });
const fetched = (value: unknown) => ({ bytes: Buffer.from(JSON.stringify(value)) });

describe("LibTV official release discovery", () => {
  beforeEach(() => { vi.resetModules(); vi.resetAllMocks(); });

  it("uses the published full URL even when its path differs from the version", () => {
    expect(parseLibtvRelease(metadata())).toEqual({ version: "1.2.0", skillUrl });
  });

  it.each([null, { code: 1, data: metadata().data }, { code: 0 }, metadata("../1.2.0"), metadata("1.0.0"), metadata("latest")])("rejects malformed or unsupported release metadata: %j", value => {
    expect(() => parseLibtvRelease(value)).toThrow();
  });

  it.each([
    "http://liblibai-web-static.liblib.cloud/cli/a.zip",
    "https://liblibai-web-static.liblib.cloud.evil.test/cli/a.zip",
    "https://liblibai-web-static.liblib.cloud:8443/cli/a.zip",
    "https://user:password@liblibai-web-static.liblib.cloud/cli/a.zip",
    "https://liblibai-web-static.liblib.cloud/other/a.zip",
    "https://liblibai-web-static.liblib.cloud/cli/a.ps1",
    "file:///cli/a.zip", "",
  ])("rejects an untrusted executable-package URL: %s", url => {
    expect(() => parseLibtvRelease(metadata("1.2.0", url))).toThrow();
  });

  it("coalesces checks, caches success and refreshes before installation", async () => {
    mocks.fetch.mockResolvedValueOnce(fetched(metadata())).mockResolvedValueOnce(fetched(metadata("1.3.0")));
    const { getLibtvRelease, LIBTV_RELEASE_URL } = await import("./libtvRelease");
    const first = getLibtvRelease();
    expect(getLibtvRelease()).toBe(first);
    expect(await first).toEqual({ version: "1.2.0", skillUrl });
    await getLibtvRelease();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.fetch).toHaveBeenCalledWith(LIBTV_RELEASE_URL, expect.objectContaining({ allowRedirect: false, maxBytes: 128 * 1024 }));
    expect(await getLibtvRelease(true)).toEqual({ version: "1.3.0", skillUrl });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("backs off after an outage but lets an explicit install retry immediately", async () => {
    mocks.fetch.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(fetched(metadata()));
    const { getLibtvRelease } = await import("./libtvRelease");
    await expect(getLibtvRelease()).rejects.toThrow("offline");
    await expect(getLibtvRelease()).rejects.toThrow("offline");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    await expect(getLibtvRelease(true)).resolves.toMatchObject({ version: "1.2.0" });
  });
});
