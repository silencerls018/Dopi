import { describe, expect, it, vi } from "vitest";
import { HermesClient, assessHermesCompatibility, assessHermesOxlycToolsCompatibility, detectHermesFeatureSupport } from "./client";
import { readHermesConnectionConfig } from "./connectionConfig";
import { consumeHermesSse } from "./sse";
import { HermesClientError, type HermesCapabilities, type HermesRunEvent } from "./types";
import { persistProjectBoardBinding } from "./projectBoardBinding";

vi.mock("./projectBoardBinding", () => ({ persistProjectBoardBinding: vi.fn() }));

const encoder = new TextEncoder();

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function streamResponse(chunks: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
}

function compatibleCapabilities(): HermesCapabilities {
  return {
    object: "hermes.api_server.capabilities",
    platform: "hermes-agent",
    auth: { type: "bearer", required: true },
    runtime: { mode: "server_agent", tool_execution: "server", split_runtime: false },
    features: { run_submission: true, run_status: true, run_events_sse: true, run_stop: true, run_tool_mode_disabled: true },
    endpoints: {},
  };
}

function emptyToolsetsResponse(): Response {
  return jsonResponse({ object: "list", platform: "api_server", data: [] });
}

describe("consumeHermesSse", () => {
  it("handles split UTF-8 data, CRLF, comments, and terminal events", async () => {
    const seen: HermesRunEvent[] = [];
    const first = 'data: {"event":"message.delta","run_id":"run_abc","delta":"你';
    const second = '好"}\r\n\r\n: keepalive\r\n\r\ndata: {"event":"run.completed","run_id":"run_abc","output":"你好"}\n\n';
    const bytes = encoder.encode(first + second);
    const split = bytes.findIndex((value, index) => index > 0 && value >= 0x80);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, split + 1));
        controller.enqueue(bytes.slice(split + 1));
        controller.close();
      },
    });
    await consumeHermesSse(body, (event) => { seen.push(event); });
    expect(seen).toEqual([
      { type: "content", runId: "run_abc", delta: "你好" },
      { type: "completed", runId: "run_abc", output: "你好", usage: undefined },
    ]);
  });

  it("rejects malformed event JSON", async () => {
    const response = streamResponse(['data: {"event":\n\n']);
    await expect(consumeHermesSse(response.body!, () => {})).rejects.toMatchObject({ code: "invalid-response" });
  });
});

describe("assessHermesCompatibility", () => {
  it("accepts the server-agent Runs contract", () => {
    expect(assessHermesCompatibility(compatibleCapabilities())).toEqual({ compatible: true, issues: [] });
  });

  it("rejects an unauthenticated split runtime without stop support", () => {
    const capabilities = compatibleCapabilities();
    capabilities.auth.required = false;
    capabilities.runtime.split_runtime = true;
    capabilities.features.run_stop = false;
    expect(assessHermesCompatibility(capabilities)).toMatchObject({ compatible: false });
  });
});

describe("assessHermesOxlycToolsCompatibility", () => {
  it("uses the official Runs compatibility contract", () => {
    expect(assessHermesOxlycToolsCompatibility(compatibleCapabilities())).toEqual({ compatible: true, issues: [] });
  });
});

describe("detectHermesFeatureSupport", () => {
  it("detects optional Hermes 0.21 capabilities without making them hard requirements", () => {
    const capabilities = compatibleCapabilities();
    capabilities.features = {
      ...capabilities.features,
      session_resources: true,
      session_continuity_header: "X-Hermes-Session-Id",
      run_steer: true,
      tool_progress_events: true,
      session_chat: true,
      browser_extension_control: { enabled: false },
    };
    expect(detectHermesFeatureSupport(capabilities)).toEqual({
      sessionContinuity: true,
      runSteer: true,
      toolProgressEvents: true,
      sessionChat: true,
      browserControl: false,
    });
    expect(assessHermesCompatibility(capabilities).compatible).toBe(true);
  });
});

describe("HermesClient", () => {
  it("requires an authenticated exact-loopback configuration", () => {
    expect(() => new HermesClient({ baseUrl: "http://localhost:8642", apiKey: "secret" }))
      .toThrowError(HermesClientError);
    expect(() => new HermesClient({ baseUrl: "http://127.0.0.1:8642", apiKey: "" }))
      .toThrowError(HermesClientError);
    expect(() => new HermesClient({ baseUrl: "http://127.0.0.1:8642", apiKey: "密钥" }))
      .toThrowError(HermesClientError);
  });

  it("probes health and capabilities with bearer auth", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ status: "ok", platform: "hermes-agent", version: "0.2.0" }))
      .mockResolvedValueOnce(jsonResponse(compatibleCapabilities()))
      .mockResolvedValueOnce(emptyToolsetsResponse());
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    const result = await client.assertCompatible();
    expect(result.health.version).toBe("0.2.0");
    expect(result.compatibility.compatible).toBe(true);
    const headers = new Headers(fetchImpl.mock.calls[1]?.[1]?.headers);
    expect(headers.get("authorization")).toBe("Bearer secret-token");
  });

  it("accepts configured host tools because every oxlyc run enforces disabled tool mode", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ status: "ok", platform: "hermes-agent" }))
      .mockResolvedValueOnce(jsonResponse(compatibleCapabilities()))
      .mockResolvedValueOnce(jsonResponse({
        object: "list",
        platform: "api_server",
        data: [{ name: "terminal", enabled: true, tools: ["terminal", "process"] }],
      }));
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    await expect(client.assertCompatible()).resolves.toMatchObject({ compatibility: { compatible: true } });
  });

  it("starts a named run through the official profile toolset contract", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ run_id: "run_oxlyc123", status: "started" }, 202));
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    const started = await client.startRun({
      input: "把这场戏铺到画布",
      sessionId: "project:director:thread",
      sessionKey: "oxlyc:project:generation:director",
      toolMode: "oxlyc",
    });
    expect(started).toEqual({ runId: "run_oxlyc123", status: "started" });
    const init = fetchImpl.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("x-hermes-oxlyc-tools")).toBeNull();
    expect(JSON.parse(String(init?.body))).not.toHaveProperty("tool_mode");
  });

  it("starts a named run and never puts the bearer token in the body", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ run_id: "run_abc123", status: "started" }, 202));
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    const started = await client.startRun({
      input: "检查这一场",
      instructions: "你是导演",
      sessionId: "project:director:thread",
      sessionKey: "oxlyc:project:creation:director",
      model: "gpt-custom",
      provider: "custom",
      baseUrl: "https://custom.example/v1",
      apiKey: "role-api-key",
      workingDirectory: "C:\\Films\\Project A",
      kanbanBoard: "oxlyc-0123456789abcdefabcd",
      kanbanBoardName: "雨夜重逢",
      projectId: "project-a",
    });
    expect(started).toEqual({ runId: "run_abc123", status: "started" });
    const init = fetchImpl.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("x-hermes-session-key")).toBe("oxlyc:project:creation:director");
    expect(String(init?.body)).not.toContain("secret-token");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "gpt-custom",
      provider: "custom",
      base_url: "https://custom.example/v1",
      api_key: "role-api-key",
    });
    expect(JSON.parse(String(init?.body))).not.toHaveProperty("cwd");
    expect(JSON.parse(String(init?.body))).not.toHaveProperty("kanban_board");
    expect(persistProjectBoardBinding).toHaveBeenCalledWith(expect.objectContaining({
      kanbanBoard: "oxlyc-0123456789abcdefabcd", projectId: "project-a",
    }));
    expect(JSON.parse(String(init?.body))).not.toHaveProperty("project_id");
  });

  it("streams events, then polls the authoritative terminal status", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(streamResponse([
        'data: {"event":"message.delta","run_id":"run_abc","delta":"方案"}\n\n',
        'data: {"event":"run.completed","run_id":"run_abc","output":"方案","pending_steer":"保留原稿"}\n\n',
        ': stream closed\n\n',
      ]))
      .mockResolvedValueOnce(jsonResponse({ object: "hermes.run", run_id: "run_abc", status: "completed", output: "方案", pending_steer: "保留原稿" }));
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    const seen: HermesRunEvent[] = [];
    const status = await client.streamRun("run_abc", (event) => { seen.push(event); });
    expect(seen.map((event) => event.type)).toEqual(["content", "completed"]);
    expect(seen.at(-1)).toMatchObject({ type: 'completed', pendingSteer: '保留原稿' });
    expect(status).toMatchObject({ runId: "run_abc", status: "completed", output: "方案", pendingSteer: "保留原稿" });
  });

  it.each([{ run_id: 'other' }, { run_id: undefined }, { object: 'other' }, { accepted: 'true' }])(
    'rejects malformed or unscoped guidance receipts %j', async bad => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
        object: 'hermes.run.steer', run_id: 'run_abc', accepted: true, ...bad,
      }));
      const client = new HermesClient({ apiKey: 'fixture', fetchImpl });
      await expect(client.steerRun('run_abc', '补充')).rejects.toMatchObject({ code: 'invalid-response' });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

  it("steers an active Hermes 0.21 run without stopping it", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      object: "hermes.run.steer", run_id: "run_abc", accepted: true,
    }));
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    await expect(client.steerRun("run_abc", "保留台词，把情绪收敛一点")).resolves.toEqual({ runId: "run_abc", accepted: true });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({ input: "保留台词，把情绪收敛一点" });
  });

  it("forwards the upstream Desktop capability request without exposing the bearer", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse([{ name: "memory" }]));
    const client = new HermesClient({ baseUrl: "http://127.0.0.1:8642/p/bot-a", apiKey: "secret-token", fetchImpl });
    await expect(client.requestDesktopApi({ path: "/api/tools/toolsets/memory", method: "PUT", body: { enabled: true } }))
      .resolves.toEqual([{ name: "memory" }]);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe("http://127.0.0.1:8642/p/bot-a/api/tools/toolsets/memory");
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({ enabled: true });
    expect(new Headers(fetchImpl.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer secret-token");
    await expect(client.requestDesktopApi({ path: "https://example.com/steal" })).rejects.toMatchObject({ code: "invalid-config" });
  });

  it("keeps the caller abort signal attached after SSE headers arrive", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => {
      const signal = init?.signal;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    });
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl });
    const controller = new AbortController();
    const pending = client.streamRun("run_abc", () => {}, controller.signal);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("classifies bounded request timeouts", async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    const client = new HermesClient({ apiKey: "secret-token", fetchImpl, requestTimeoutMs: 5 });
    await expect(client.probe()).rejects.toMatchObject({ code: "timeout" });
  });

  it("surfaces Hermes authentication errors without leaking the token", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ error: { message: "Invalid API key" } }, 401));
    const client = new HermesClient({ apiKey: "never-log-this", fetchImpl });
    await expect(client.probe()).rejects.toMatchObject({ code: "unauthorized", status: 401 });
    await expect(client.probe()).rejects.not.toThrow("never-log-this");
  });
});

describe("readHermesConnectionConfig", () => {
  it("reads the same loopback environment contract as Hermes gateway", () => {
    expect(readHermesConnectionConfig({ API_SERVER_KEY: "local-secret", API_SERVER_PORT: "9123" }))
      .toEqual({ baseUrl: "http://127.0.0.1:9123/p/oxlyc", apiKey: "local-secret" });
    expect(readHermesConnectionConfig({ API_SERVER_KEY: "local-secret", OXLYC_HERMES_PROFILE: "oxlyc-film" }))
      .toEqual({ baseUrl: "http://127.0.0.1:8642/p/oxlyc-film", apiKey: "local-secret" });
  });

  it("rejects missing keys, remote binding, and invalid ports", () => {
    expect(() => readHermesConnectionConfig({})).toThrow(/API_SERVER_KEY/);
    expect(() => readHermesConnectionConfig({ API_SERVER_KEY: "key", API_SERVER_HOST: "0.0.0.0" }))
      .toThrow(/127\.0\.0\.1/);
    expect(() => readHermesConnectionConfig({ API_SERVER_KEY: "key", API_SERVER_PORT: "70000" }))
      .toThrow(/65535/);
    expect(() => readHermesConnectionConfig({ API_SERVER_KEY: "key", OXLYC_HERMES_PROFILE: "../default" }))
      .toThrow(/safe profile/);
  });
});


describe('Astra native request contract', () => {
  it.each(['gpt-6-astra', 'deepseek-flash'])('omits the default sentinel on a %s run', async model => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ run_id: 'run_default', status: 'started' }))
    const client = new HermesClient({ apiKey: 'gateway-secret', fetchImpl })
    await client.startRun({ input: 'fixture', sessionId: 'canvas', sessionKey: 'canvas', model, provider: 'custom', reasoningEffort: 'default' })
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).not.toHaveProperty('model_options')
  })
  it.each(['none', 'low', 'high', 'max'])('preserves the selected DeepSeek effort %s in the official Runs request', async effort => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ run_id: 'run_deepseek', status: 'started' }))
    const client = new HermesClient({ apiKey: 'gateway-secret', fetchImpl })
    await client.startRun({ input: 'fixture', sessionId: 'deepseek', sessionKey: 'deepseek', model: 'deepseek-flash', provider: 'custom', baseUrl: 'https://api.deepseek.com/v1', reasoningEffort: effort })
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))
    expect(body).toMatchObject({ model: 'deepseek-flash', model_options: { reasoning: { effort } } })
  })
  it.each([
    ['custom', 'custom:oxlyc-responses'], ['openai-codex', 'openai-codex'],
  ])('routes %s and reasoning through fields accepted by Hermes', async (provider, expectedProvider) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ run_id: 'run_astra', status: 'started' }));
    const client = new HermesClient({ apiKey: 'gateway-secret', fetchImpl });
    await client.startRun({ input: 'Read a receipt', sessionId: 'astra', sessionKey: 'astra', model: 'gpt-6-astra', provider, reasoningEffort: 'ultra' });
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ provider: expectedProvider, model: 'gpt-6-astra', model_options: { reasoning: { effort: 'max' } } });
    expect(body).not.toHaveProperty('api_mode');
    expect(body).not.toHaveProperty('api_type');
    expect(body).not.toHaveProperty('api_key');
  });
});
