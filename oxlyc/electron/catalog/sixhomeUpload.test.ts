import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProcessOperationInput } from "./processOperation";
import { SIXHOME_ENDPOINTS as video } from "./sixhomeContract";
import { writeSixhomeDiagnostics } from "./sixhomeDiagnostics";
import { SIXHOME_IMAGE_ENDPOINTS as image } from "./sixhomeImageContract";
import { writeSixhomeImageDiagnostics } from "./sixhomeImageDiagnostics";
import { submitSixhomeImageTask } from "./sixhomeImageJobs";
import { submitSixhomeTask } from "./sixhomeJobs";
import { ensureSixhomeSession, sixhomeFetch } from "./sixhomeSession";
import { uploadSixhomeFile, type SixhomeUploadAttempt } from "./sixhomeUpload";

vi.mock("./sixhomeSession", async load => ({
  ...await load<typeof import("./sixhomeSession")>(),
  ensureSixhomeSession: vi.fn(), sixhomeFetch: vi.fn(),
}));
vi.mock("./sixhomeDiagnostics", () => ({ writeSixhomeDiagnostics: vi.fn() }));
vi.mock("./sixhomeImageDiagnostics", () => ({ writeSixhomeImageDiagnostics: vi.fn() }));

const fetch = vi.mocked(sixhomeFetch);
const file = { fileName: "海岸.png", contentType: "image/png", bytes: Buffer.from("fixture") };
const loginPage = "<html><form><input type=password name=password><input name='username'></form></html>";
const imageData = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgOHEWhCAUACkmBlXbtu6WAAAAAElFTkSuQmCC";
function response(status: number, text: string, contentType = "application/json", path: string = video.uploadImage) {
  return { status, bytes: Buffer.from(text), contentType, finalUrl: new URL(path, "https://fixture.invalid").href };
}
function task(params: Record<string, unknown>, kind: "image_edit" | "image_to_video"): ProcessOperationInput {
  return { projectId: "fixture", context: { request: { kind, prompt: "海岸", params } }, writeAsset: vi.fn(),
    process: { bin: "sixhome", parser: kind === "image_edit" ? "sixhome-image" : "sixhome", args: ["create"] } };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(ensureSixhomeSession).mockResolvedValue("session");
});

describe("6home upload replies", () => {
  it.each([
    ["videoImage", video.uploadImage, video.createPage, "imgfile", { status: 0, data: { fileId: 21 } }],
    ["videoAudio", video.uploadAudio, video.createPage, "file", { code: 200, fileId: 21 }],
    ["imageReference", image.uploadImage, image.createPage, "file", { code: 200, data: { fileId: 21 } }],
  ] as const)("accepts BOM-prefixed JSON through the %s contract", async (kind, endpoint, page, field, payload) => {
    fetch.mockResolvedValueOnce(response(200, "\uFEFF" + JSON.stringify(payload), "text/plain", endpoint));
    const attempts: SixhomeUploadAttempt[] = [];
    await expect(uploadSixhomeFile(kind, 1, file, attempts)).resolves.toEqual({ fileId: 21, payload });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(endpoint);
    expect(init?.headers?.Referer).toMatch(page);
    expect(init?.body?.toString()).toContain(`name="${field}"; filename="海岸.png"`);
    expect(attempts[0]).toMatchObject({ slot: 1, fileId: 21, endpoint });
  });

  it.each([
    [204, "", "", "空响应"],
    [200, "<html>Maintenance</html>", "text/html", "返回了网页"],
    [200, "{broken", "application/json", "格式异常"],
    [200, '{"status":0,"data":{}}', "application/json", "文件编号"],
    [400, '{"status":1,"message":"图片过大"}', "application/json", "图片过大"],
    [403, "<html>Forbidden</html>", "text/html", "上传权限"],
    [413, "", "", "上传限制"],
    [429, loginPage, "text/html", "过于频繁"],
    [502, "<html>Bad Gateway</html>", "text/html", "服务暂时不可用"],
    [503, '{"status":0,"data":{"fileId":99}}', "application/json", "服务暂时不可用"],
  ] as const)("reports HTTP %i %s and does not resubmit", async (status, text, type, expected) => {
    fetch.mockResolvedValueOnce(response(status, text, type, video.uploadImage + "?token=private"));
    const attempts: SixhomeUploadAttempt[] = [];
    const result = uploadSixhomeFile("videoImage", 2, file, attempts);
    await expect(result).rejects.toThrow(`第 2 张参考图上传失败（HTTP ${status}）`);
    await expect(result).rejects.toThrow(expected);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(ensureSixhomeSession).not.toHaveBeenCalled();
    expect(attempts).toEqual([{ endpoint: video.uploadImage, slot: 2, fileName: file.fileName,
      sentBytes: file.bytes.length, status, contentType: type, responseBytes: Buffer.byteLength(text) }]);
  });

  it("stops after one session check when the next response is also a login page", async () => {
    fetch.mockResolvedValueOnce(response(401, "", ""))
      .mockResolvedValueOnce(response(200, loginPage, "text/html", "/login?returnTo=private"));
    const attempts: SixhomeUploadAttempt[] = [];
    await expect(uploadSixhomeFile("videoImage", 1, file, attempts)).rejects.toThrow(/HTTP 200.*请重新登录 6home/);
    expect(attempts[1]).toMatchObject({ loginRequired: true, redirectPath: "/login" });
    expect(ensureSixhomeSession).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("asks for sign-in without sending the file again if session renewal fails", async () => {
    fetch.mockResolvedValueOnce(response(200, loginPage, "text/html"));
    vi.mocked(ensureSixhomeSession).mockRejectedValueOnce(new Error("expired"));
    await expect(uploadSixhomeFile("imageReference", 2, file, [])).rejects.toThrow(/第 2 张参考图.*请重新登录 6home/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("6home task submission", () => {
  it("recovers only the rejected audio upload and creates one video task", async () => {
    fetch.mockResolvedValueOnce(response(200, "<html></html>", "text/html", video.taskList))
      .mockResolvedValueOnce(response(200, '{"status":0,"data":{"fileId":51}}'))
      .mockResolvedValueOnce(response(200, loginPage, "text/html", "/login"))
      .mockResolvedValueOnce(response(200, '\uFEFF{"code":200,"fileId":52}', "application/json", video.uploadAudio))
      .mockResolvedValueOnce(response(200, '<form id="addform"><input name="title"></form>', "text/html", video.createPage))
      .mockResolvedValueOnce(response(200, '{"taskId":53}', "application/json", video.submit));
    const input = task({ reference_image_urls: [imageData], reference_audio_urls: ["data:audio/mpeg;base64,SUQz"] }, "image_to_video");
    await expect(submitSixhomeTask(input)).resolves.toBe("53");
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      video.taskList, video.uploadImage, video.uploadAudio, video.uploadAudio, video.createPage, video.submit,
    ]);
    expect(writeSixhomeDiagnostics).toHaveBeenCalledWith(expect.objectContaining({ referenceFileIds: [51], audioFileIds: [52] }));
  });

  it.each([
    ["image_to_video", submitSixhomeTask, video, '{"status":0,"data":{"fileId":7}}', writeSixhomeDiagnostics],
    ["image_edit", submitSixhomeImageTask, image, '{"code":200,"data":{"fileId":7}}', writeSixhomeImageDiagnostics],
  ] as const)("records partial uploads and stops before %s creation", async (kind, submit, endpoints, first, write) => {
    fetch.mockResolvedValueOnce(response(200, "<html></html>", "text/html", endpoints.taskList))
      .mockResolvedValueOnce(response(200, first, "application/json", endpoints.uploadImage))
      .mockResolvedValueOnce(response(502, "<html>Bad Gateway</html>", "text/html", endpoints.uploadImage));
    await expect(submit(task({ reference_image_urls: [imageData, imageData] }, kind))).rejects.toThrow(/第 2 张参考图.*HTTP 502/);
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([endpoints.taskList, endpoints.uploadImage, endpoints.uploadImage]);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ uploadAttempts: [
      expect.objectContaining({ slot: 1, fileId: 7 }),
      expect.objectContaining({ slot: 2, status: 502, contentType: "text/html", endpoint: endpoints.uploadImage }),
    ] }));
  });
});
