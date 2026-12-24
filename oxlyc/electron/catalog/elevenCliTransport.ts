import { createWriteStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { extensionFromContentType, mediaKindFromExtension } from "../assets/mediaTypes";
import { runElevenCli } from "./elevenCliRuntime";

const MiB = 1024 * 1024;
const headerLimit = 64 * 1024;
const audioLimit = 300 * MiB;
const queryAudio = ["output_format", "enable_logging"];

type FileRule = { field: string; count: number; total: number; text: string[] };
type Route = {
  command: string;
  query?: string[];
  json?: boolean;
  form?: FileRule;
  binary?: boolean;
};

// This is a closed mapping from Dopi's existing, validated service operations.
// Never let a URL, header, field name or caller-controlled value select a CLI flag.
const routes = new Map<string, Route>([
  ["GET /v1/models", { command: "models list" }],
  ["GET /v1/user", { command: "user get" }],
  ["GET /v1/user/subscription", { command: "user subscription get" }],
  ["GET /v2/voices", { command: "voices search", query: ["page_size", "next_page_token"] }],
  [
    "POST /v1/voices/add",
    {
      command: "voices ivc create",
      form: { field: "files", count: 20, total: 50 * MiB, text: ["name", "remove_background_noise"] },
    },
  ],
  ["GET /v1/voices/:id", { command: "voices get" }],
  ["DELETE /v1/voices/:id", { command: "voices delete" }],
  ["POST /v1/text-to-speech/:id", { command: "text-to-speech convert", json: true, binary: true, query: queryAudio }],
  [
    "POST /v1/speech-to-speech/:id",
    {
      command: "speech-to-speech convert",
      binary: true,
      query: queryAudio,
      form: { field: "audio", count: 1, total: 50 * MiB, text: ["model_id", "remove_background_noise"] },
    },
  ],
  ["POST /v1/music", { command: "music compose", json: true, binary: true, query: queryAudio }],
  ["POST /v1/music/stream", { command: "music stream --no-stream", json: true, binary: true, query: queryAudio }],
  ["POST /v1/music/detailed", { command: "music compose_detailed", json: true, binary: true, query: queryAudio }],
  [
    "POST /v1/music/detailed/stream",
    { command: "music compose_detailed_stream --no-stream", json: true, binary: true, query: queryAudio },
  ],
  ["POST /v1/music/plan", { command: "music composition-plan create", json: true, query: ["enable_logging"] }],
  [
    "POST /v1/music/upload",
    {
      command: "music upload",
      form: {
        field: "file",
        count: 1,
        total: 100 * MiB,
        text: ["extract_composition_plan", "with_timestamps", "with_waveform_visual"],
      },
    },
  ],
  [
    "POST /v1/music/stem-separation",
    {
      command: "music separate_stems",
      binary: true,
      query: queryAudio,
      form: { field: "file", count: 1, total: 100 * MiB, text: ["stem_variation_id", "sign_with_c2pa"] },
    },
  ],
  [
    "POST /v1/music/video-to-music",
    {
      command: "music video_to_music",
      binary: true,
      query: queryAudio,
      form: {
        field: "videos",
        count: 10,
        total: 200 * MiB,
        text: [
          "model_id",
          "description",
          "tags",
          "add_sfx",
          "separate_tracks",
          "use_audio_as_reference",
          "sign_with_c2pa",
          "finetune_id",
          "finetune_strength",
        ],
      },
    },
  ],
  [
    "GET /v1/music/finetunes",
    { command: "music finetunes list", query: ["page_size", "sort", "sort_direction", "cursor"] },
  ],
  [
    "POST /v1/music/finetunes",
    {
      command: "music finetunes create",
      form: {
        field: "files",
        count: 50,
        total: 1500 * MiB,
        text: ["model_id", "name", "primary_genre", "tags", "visibility"],
      },
    },
  ],
  ["GET /v1/music/finetunes/:id", { command: "music finetunes get" }],
  ["PATCH /v1/music/finetunes/:id", { command: "music finetunes update", json: true }],
  ["DELETE /v1/music/finetunes/:id", { command: "music finetunes delete" }],
]);

function unsupported(): never {
  throw new Error("此操作或参数暂不支持 ElevenLabs 账号登录方式，未提交请求。");
}

function flag(key: string, value: string) {
  if (value.includes("\0")) unsupported();
  // The equals form also keeps leading hyphens, spaces and quotes in a single argument.
  return `--${key.replaceAll("_", "-")}=${value}`;
}

function resolveRoute(endpoint: string, method: string) {
  if (endpoint.includes("#")) unsupported();
  const index = endpoint.indexOf("?");
  const pathname = index < 0 ? endpoint : endpoint.slice(0, index);
  const query = new URLSearchParams(index < 0 ? "" : endpoint.slice(index + 1));
  const resource = /^(\/v1\/(voices|text-to-speech|speech-to-speech|music\/finetunes))\/([\w-]{1,100})$/.exec(pathname);
  // The voice creation path is also a syntactically valid voice identifier.
  const key = method + " " + pathname;
  const direct = !pathname.includes(":") && routes.get(key);
  const route = direct || (resource && routes.get(method + " " + resource[1] + "/:id"));
  if (!route) unsupported();
  const args = route.command.split(" ");
  if (!direct && resource) args.push(flag(resource[2] === "music/finetunes" ? "finetune_id" : "voice_id", resource[3]));
  for (const [key, value] of query) {
    if (!route.query?.includes(key) || query.getAll(key).length !== 1) unsupported();
    args.push(flag(key, value));
  }
  return { route, args };
}

async function addForm(args: string[], rule: FileRule, body: FormData, directory: string, signal?: AbortSignal) {
  let count = 0;
  let total = 0;
  for (const [field, part] of body) {
    if (typeof part === "string") {
      if (!rule.text.includes(field) || (field !== "tags" && body.getAll(field).length > 1)) unsupported();
      args.push(flag(field, part));
      continue;
    }
    total += part.size;
    if (field !== rule.field || !part.size || ++count > rule.count || total > rule.total) unsupported();
    // Only the media extension is useful to the CLI. Keep original filenames off
    // the command line, and stream even the largest disk-backed files serially.
    // The CLI infers the MIME type solely from the filename. Imported audio
    // may be called source.audio even when its Blob has a precise audio type.
    const original = path.extname(part.name).toLowerCase();
    const ext =
      mediaKindFromExtension(original) === (field === "videos" ? "video" : "audio") || /^\.(aiff?|mkv)$/.test(original)
        ? original
        : "." + (extensionFromContentType(part.type) || "bin");
    const local = path.join(directory, `media-${count}${ext}`);
    await pipeline(part.stream(), createWriteStream(local, { flags: "wx", mode: 0o600 }), { signal }).catch(() => {
      signal?.throwIfAborted();
      throw new Error("无法准备 ElevenLabs 上传素材，请检查源文件和临时磁盘空间。未提交请求。");
    });
    args.push(flag(rule.field, local));
  }
  if (!count) unsupported();
}

function parseResponse(raw: Buffer, limit: number) {
  const invalid = () => new Error("ElevenLabs CLI 未返回有效的请求结果，请先核对官方记录，避免重复提交。");
  const separator = raw.subarray(0, headerLimit).indexOf("\r\n\r\n");
  if (separator < 0) throw invalid();
  const [line, ...fields] = raw.toString("latin1", 0, separator).split("\r\n");
  const status = Number(/^HTTP\/\d(?:\.\d)? ([2-5]\d\d)\b/.exec(line)?.[1]);
  if (!status || (status >= 300 && status < 400)) throw invalid();
  const headers = new Headers();
  for (const field of fields) {
    const matched = /^(content-type|song-id|request-id|x-request-id):\s*(.+)$/i.exec(field);
    if (matched) headers.set(matched[1], matched[2]);
  }
  const bytes = raw.subarray(separator + 4);
  if (bytes.length > limit) throw invalid();
  if (status >= 400) {
    // Return only machine-readable errors. A proxy page or an echoed command,
    // transcript or sample name must never become part of a task's error log.
    const detail: Record<string, unknown> = {};
    if (bytes.length < MiB) {
      try {
        const input = JSON.parse(bytes.toString("utf8"))?.detail;
        if (input && typeof input === "object") {
          for (const key of ["status", "code"]) {
            if (
              typeof input[key] === "string" &&
              /^[a-z][a-z0-9_]{0,79}$/.test(input[key]) &&
              !/^(sk|xi)_/.test(input[key])
            )
              detail[key] = input[key];
          }
          if (
            typeof input.request_id === "string" &&
            /^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(input.request_id)
          )
            detail.request_id = input.request_id;
          const scope =
            typeof input.message === "string" &&
            /\bpermission[:=\s]+['"\x60]?([a-z][a-z0-9_]{0,60})\b/i.exec(input.message);
          if (scope && !/^(sk|xi)_/i.test(scope[1])) detail.message = "Missing permission " + scope[1];
        }
      } catch {
        // The numeric status still provides a safe fallback for non-JSON gateways.
      }
    }
    headers.set("Content-Type", "application/json");
    return Response.json({ detail }, { status, headers });
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(status === 204 || status === 205 ? null : stream, { status, headers });
}

/** Never auto-replay a billable call. CLI HTTP mode preserves song IDs, MIME
 * boundaries, event frames and binary audio without auto-extracting archives. */
export async function elevenCliFetch(
  endpoint: string,
  init: RequestInit = {},
  beforeSend?: () => Promise<void>,
): Promise<Response> {
  const method = init.method?.toUpperCase() || "GET";
  const { body } = init;
  const signal = init.signal || undefined;
  signal?.throwIfAborted();
  const { route, args } = resolveRoute(endpoint, method);
  const limit = route.binary ? audioLimit : 16 * MiB;
  let directory: string | undefined;
  let stdin: string | undefined;
  try {
    if (route.json) {
      if (typeof body !== "string") unsupported();
      stdin = body;
      args.push("--json", "-");
    } else if (route.form) {
      if (!(body instanceof FormData)) unsupported();
      directory = await fs.mkdtemp(path.join(os.tmpdir(), "dopi-eleven-")).catch(() => {
        throw new Error("无法创建 ElevenLabs 上传临时目录。未提交请求。");
      });
      await addForm(args, route.form, body, directory, signal);
    } else if (body != null) unsupported();
    args.push("--format", "http", "--no-retry", "--no-extract");
    signal?.throwIfAborted();
    await beforeSend?.();
    signal?.throwIfAborted();
    const raw = await runElevenCli(args, {
      stdin,
      timeoutMs: method === "POST" ? 20 * 60_000 : 30_000,
      maxBytes: limit + headerLimit,
      signal,
      httpResponse: true,
    });
    return parseResponse(raw, limit);
  } finally {
    // A transient Windows lock must never turn a successful charge into a
    // failed operation or expose the local user profile in an error message.
    if (directory)
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 }).catch(() => {
        console.warn("ElevenLabs 上传临时目录未能清理，请检查系统临时目录。");
      });
  }
}
