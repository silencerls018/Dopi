import { existsSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { elevenCliFetch } from "./elevenCliTransport";

const run = vi.hoisted(() => vi.fn<(args: string[], opts: { stdin?: string }) => Promise<Buffer>>());
vi.mock("./elevenCliRuntime", () => ({ runElevenCli: run }));

function reply(body: Buffer | string, contentType = "application/json", status = 200) {
  return Buffer.concat([
    Buffer.from(
      `HTTP/1.1 ${status} Response\r\ncontent-type: ${contentType}\r\nsong-id: abc\r\nx-request-id: xyz\r\nset-cookie: secret\r\n\r\n`,
    ),
    Buffer.from(body),
  ]);
}
const data = Buffer.from([73, 68, 51, 255, 254, 128, 0, 13, 10]);
const form = (field: string, values: string[] = ["one"]) => {
  const body = new FormData();
  for (const value of values) body.append(field, new Blob([value], { type: "audio/wav" }), "../private file.wav");
  return body;
};
const httpFlags = ["--format", "http", "--no-retry", "--no-extract"];

beforeEach(() => {
  run.mockReset().mockResolvedValue(reply('{"ok":true}'));
});

describe("ElevenLabs CLI service operations", () => {
  it.each([
    ["/v1/models", "models list"],
    ["/v1/user", "user get"],
    ["/v1/user/subscription", "user subscription get"],
    ["/v2/voices?page_size=100&next_page_token=ab%2B%3D", "voices search --page-size=100 --next-page-token=ab+="],
    ["/v1/voices/voice-1", "voices get --voice-id=voice-1"],
    [
      "/v1/music/finetunes?sort=created_at&sort_direction=desc&page_size=150&cursor=abc",
      "music finetunes list --sort=created_at --sort-direction=desc --page-size=150 --cursor=abc",
    ],
    ["/v1/music/finetunes/id", "music finetunes get --finetune-id=id"],
  ])("queries only the declared list or resource at %s", async (path, cmd) => {
    const response = await elevenCliFetch(path, { headers: { "xi-api-key": "must-not-reach-cli" } });
    expect(run).toHaveBeenCalledWith(
      [...cmd.split(" "), ...httpFlags],
      expect.objectContaining({ httpResponse: true }),
    );
    expect(JSON.stringify(run.mock.calls)).not.toContain("must-not-reach-cli");
    expect(await response.json()).toEqual({ ok: true });
  });
  it.each([
    ["/v1/voices/voice1", "voices delete --voice-id=voice1"],
    ["/v1/music/finetunes/fin1", "music finetunes delete --finetune-id=fin1"],
  ])("retains a 204 deletion result from %s", async (endpoint, cmd) => {
    run.mockResolvedValue(reply("", "application/json", 204));
    const response = await elevenCliFetch(endpoint, { method: "DELETE" });
    expect(run).toHaveBeenCalledWith([...cmd.split(" "), ...httpFlags], expect.anything());
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });
  it.each([
    [
      "/v1/text-to-speech/v_id?output_format=wav_44100",
      "text-to-speech convert --voice-id=v_id --output-format=wav_44100",
      "audio/wav",
    ],
    [
      "/v1/music?output_format=auto&enable_logging=false",
      "music compose --output-format=auto --enable-logging=false",
      "audio/mpeg",
    ],
    ["/v1/music/stream", "music stream --no-stream", "audio/mpeg"],
    ["/v1/music/detailed", "music compose_detailed", "multipart/mixed; boundary=test"],
    ["/v1/music/detailed/stream", "music compose_detailed_stream --no-stream", "text/event-stream"],
    ["/v1/music/plan", "music composition-plan create", "application/json"],
    ["/v1/music/finetunes/fin1", "music finetunes update --finetune-id=fin1", "application/json"],
  ])("keeps request JSON out of argv and returns untouched response bytes at %s", async (path, cmd, type) => {
    const body = JSON.stringify({ text: "台词", composition_plan: { chunks: [{ duration_ms: 15000 }] } });
    run.mockResolvedValue(reply(data, type));
    const response = await elevenCliFetch(path, { method: path.endsWith("fin1") ? "PATCH" : "POST", body });
    expect(run).toHaveBeenCalledWith(
      [...cmd.split(" "), "--json", "-", ...httpFlags],
      expect.objectContaining({ stdin: body, httpResponse: true }),
    );
    expect(response.headers.get("content-type")).toBe(type);
    expect(response.headers.get("song-id")).toBe("abc");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(Buffer.from(await response.arrayBuffer())).toEqual(data);
  });
  it.each([
    ["/v1/music/upload", "file", "music upload", "extract_composition_plan", "music_v2_5"],
    ["/v1/speech-to-speech/v", "audio", "speech-to-speech convert --voice-id=v", "model_id", "eleven_sts_v2"],
    ["/v1/music/stem-separation", "file", "music separate_stems", "stem_variation_id", "six_stems_v1"],
    ["/v1/voices/add", "files", "voices ivc create", "name", "--debug"],
    ["/v1/music/video-to-music", "videos", "music video_to_music", "description", "旅行配乐"],
    ["/v1/music/finetunes", "files", "music finetunes create", "primary_genre", "rock"],
  ])("prepares ordered private multipart files and cleans them up for %s", async (endpoint, field, cmd, key, value) => {
    const parts = field.endsWith("s") ? ["one", "two"] : ["one"];
    const body = form(field, parts);
    body.append(key, value);
    const paths: string[] = [];
    run.mockImplementation(async (args) => {
      expect(args.join(" ")).not.toContain("private file");
      const prefix = "--" + field + "=";
      paths.push(...args.filter((arg) => arg.startsWith(prefix)).map((arg) => arg.slice(prefix.length)));
      expect(paths.map((name) => readFileSync(name, "utf8"))).toEqual(parts);
      expect(args).toEqual([
        ...cmd.split(" "),
        ...paths.map((name) => prefix + name),
        "--" + key.replaceAll("_", "-") + "=" + value,
        ...httpFlags,
      ]);
      return reply(data, "application/zip");
    });
    const result = await elevenCliFetch(endpoint, { method: "POST", body });
    expect(Buffer.from(await result.arrayBuffer())).toEqual(data);
    expect(paths.some((name) => existsSync(name))).toBe(false);
  });
  it("uses the MIME extension for downloaded audio without a usable filename", async () => {
    const body = new FormData();
    body.append("file", new Blob(["sample"], { type: "audio/mpeg" }), "source.audio");
    await elevenCliFetch("/v1/music/upload", { method: "POST", body });
    expect(run.mock.calls[0][0]).toContainEqual(expect.stringMatching(/^--file=.+media-1\.mp3$/));
  });
  it("deletes temporary samples and never retries when the result is uncertain", async () => {
    let media = "";
    run.mockImplementation(async (args) => {
      media = args.find((a) => a.startsWith("--files="))!.slice(8);
      expect(existsSync(media)).toBe(true);
      throw new Error("timeout");
    });
    await expect(elevenCliFetch("/v1/voices/add", { method: "POST", body: form("files") })).rejects.toThrow("timeout");
    expect(media).toBeTruthy();
    expect(existsSync(media)).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("performs a last account check and honors cancellation before subprocess launch", async () => {
    const request = { method: "POST", body: form("file") };
    const guard = vi.fn().mockRejectedValue(new Error("account changed"));
    await expect(elevenCliFetch("/v1/music/upload", request, guard)).rejects.toThrow("account changed");
    expect(guard).toHaveBeenCalledOnce();
    await expect(elevenCliFetch("/v1/music/upload", { ...request, signal: AbortSignal.abort() })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
  it("rejects unsupported endpoints and CLI options before execution", async () => {
    const bad = form("file");
    bad.append("base_url", "https://example.invalid");
    for (const [path, init] of [
      ["https://example.invalid/v1/models", {}],
      ["/v1/voices/:id", {}],
      ["/v1/voices/../models", {}],
      ["/v1/models?base_url=https://example.invalid", {}],
      ["/v1/models", { method: "POST" }],
      ["/v1/music/upload", { method: "POST", body: bad }],
      ["/v1/music/upload", { method: "POST", body: form("debug") }],
      ["/v1/music/upload", { method: "POST", body: form("file", ["a", "b"]) }],
    ] as const) {
      await expect(elevenCliFetch(path, init)).rejects.toThrow("未提交");
    }
    expect(run).not.toHaveBeenCalled();
  });
  it("keeps actionable HTTP status while dropping raw diagnostics and user content", async () => {
    run.mockResolvedValue(
      reply(
        JSON.stringify({ detail: { code: "quota_exceeded", message: "echo: private transcript" } }),
        "application/json",
        429,
      ),
    );
    const response = await elevenCliFetch("/v1/music", { method: "POST", body: "{}" });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ detail: { code: "quota_exceeded" } });
    expect(run).toHaveBeenCalledOnce();
  });
  it("keeps a missing permission and request ID without echoing credentials", async () => {
    const request_id = "ed2f309a-4bf8-4de9-8ad0-144f091adcfe";
    const detail = { request_id, message: "Missing permission voices_write. sk_private transcript" };
    run.mockResolvedValue(reply(JSON.stringify({ detail }), "application/json", 401));
    const response = await elevenCliFetch("/v1/voices/add", { method: "POST", body: form("files") });
    expect(await response.json()).toEqual({ detail: { request_id, message: "Missing permission voices_write" } });
  });
  it("rejects malformed HTTP output without dumping the command or response", async () => {
    run.mockResolvedValue(Buffer.from("an untrusted diagnostic"));
    await expect(elevenCliFetch("/v1/user")).rejects.toThrow(/未返回有效/);
    expect(run).toHaveBeenCalledOnce();
  });
});
