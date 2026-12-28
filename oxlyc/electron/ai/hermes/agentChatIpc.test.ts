import { readRoleWorkspaceSettings, setRoleProfileDirResolverForTests } from '../../roles/roleProfileStore';
import fs from 'node:fs';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HermesRunEvent } from "./types";
import { ProfileSyncError } from './profileSyncError';
import { PortableRuntimeError } from './portable/manifest';
import { prepareCanvasThreadHistory } from './canvasThreadHistory';
import { assertCanvasAssistantAction, observeCanvasAssistantCall, scopedCanvasParams, resolveCanvasAssistantAttachment } from '../../capabilityCore/canvasAssistantScope';
import { readCanvasChatAttachment } from '../../capabilityCore/canvasAttachmentReader';
import { priorCanvasDocuments } from '../../shared/canvasAttachments';
import { canvasAssistantReplyGuidance } from '../../shared/canvasOperatingGuidance';
import { loadCanvasCreativeSkill } from '../../capabilityCore/canvasCreativeSkills';
import { snapshotWritingSkill } from '../nativeCanvas/boundWritingSkills';
import { describeNativeSkill } from '../nativeCanvas/skillPackage';
import { installNativeCanvasSkillPackage } from '../nativeCanvas/skills';
import { beginDramaDraft, endDramaDraft } from '../../dramaAssets/draftLease';
import { readWritingSkillResource } from '../../dramaAssets/skillBinding';
import { readWritingSkillFiles } from '../../../src/workbench/dramaAssets/writingSkillReader';
import { reserveCanvasTurn } from '../canvasTurnReservation';

type IpcHandler = (...args: unknown[]) => unknown;
type SentPayload = { sessionId: string; event: { type: string } & Record<string, unknown> };

const handlers = new Map<string, IpcHandler>();
const sent: Array<{ channel: string; payload: SentPayload }> = [];
const canvasApi = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('./canvasTextApi', () => ({ resolveCanvasTextApi: canvasApi.resolve }));
vi.mock('./canvasThreadHistory', { spy: true });

vi.mock("electron", () => ({
  app: { getAppPath: () => process.cwd(), getPath: () => process.env.HERMES_HOME || process.cwd(), isPackaged: false },
  ipcMain: {
    handle: (channel: string, handler: IpcHandler) => handlers.set(channel, handler),
  },
  webContents: {
    fromId: () => ({
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => sent.push({ channel, payload: payload as SentPayload }),
    }),
  },
}));

vi.mock("../../events/agentChatTrace", () => ({
  beginTurnTrace: vi.fn(),
  traceChatEvent: vi.fn(),
}));

vi.mock("../../memory/projectMemory", () => ({
  getProjectMemory: vi.fn(() => ({ facts: [{ text: "共享项目事实" }] })),
  formatMemoryForPrompt: vi.fn(() => "项目记忆：\n- 共享项目事实"),
}));

vi.mock("../../memory/roleKnowledge", () => ({
  getRoleKnowledge: vi.fn((_projectId: string, roleId: string) => [{ roleId, text: "角色专属规则" }]),
  formatRoleKnowledgeForPrompt: vi.fn(() => "当前角色专属知识：\n- 角色专属规则"),
}));

import {
  __resetHermesAgentChatIpcForTests,
  classifyCrewTurnIntent,
  crewOrchestrationTurnContext,
  registerHermesAgentChatIpc,
  stopActiveAgentWork,
  getActiveAgentWorkRevision,
} from "./agentChatIpc";

function fakeClient(
  events: HermesRunEvent[] = [],
  oxlycTools = false,
  kanbanSurface: "enabled" | "missing" | "disabled" = "enabled",
) {
  return {
    requestDesktopApi: vi.fn(async () => ({ data: [] })),
    assertCompatible: vi.fn(async () => ({
      health: { status: "ok", platform: "hermes-agent" },
      capabilities: {},
      toolsets:
        kanbanSurface === "missing"
          ? []
          : [
              { name: "kanban", enabled: kanbanSurface === "enabled", tools: ["kanban_create", "kanban_show"] },
              ...(oxlycTools ? [{ name: "mcp-oxlyc", enabled: true, tools: ["oxlyc_add_nodes"] }] : []),
            ],
      compatibility: { compatible: true, issues: [] },
    })),
    probe: vi.fn(async () => ({
      health: { status: "ok", platform: "hermes-agent" },
      capabilities: {
        object: "hermes.api_server.capabilities",
        platform: "hermes-agent",
        auth: { type: "bearer", required: true },
        runtime: { mode: "server_agent", tool_execution: "server", split_runtime: false },
        features: {
          run_submission: true,
          run_status: true,
          run_events_sse: true,
          run_stop: true,
          run_tool_mode_disabled: true,
          run_tool_mode_oxlyc: oxlycTools,
        },
        endpoints: {},
      },
      toolsets: [],
      compatibility: { compatible: true, issues: [] },
    })),
    startRun: vi.fn(async () => ({ runId: "run_abc", status: "started" })),
    streamRun: vi.fn(async (_runId: string, onEvent: (event: HermesRunEvent) => void | Promise<void>) => {
      for (const event of events) await onEvent(event);
      return {
        object: "hermes.run",
        runId: "run_abc",
        status: "completed",
        output: "导演回答",
        usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 },
      };
    }),
    stopRun: vi.fn(async () => ({ object: "hermes.run", runId: "run_abc", status: "stopping" })),
    steerRun: vi.fn(async () => ({ runId: "run_abc", accepted: true })),
  };
}

const ipcEvent = {
  sender: Object.assign(new EventEmitter(), { id: 7, getURL: () => 'file:///app/index.html#/studio?projectId=p1' }),
};

describe("registerHermesAgentChatIpc", () => {
  it.each(["director", "screenwriter"])("finishes %s in the chat renderer when stopped from the banner", async (roleId) => {
    const client = fakeClient();
    client.streamRun = vi.fn((_runId, _emit, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })) as never;
    registerHermesAgentChatIpc({ createClient: () => client as never, resolveProjectRoot: () => null });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      projectId: "stop-project", roleId, prompt: "你好",
      sessionKey: `oxlyc:workbench:stop-project:creation:${roleId}:stop-test`,
    });
    await vi.waitFor(() => expect(client.streamRun).toHaveBeenCalledOnce());
    const revision = getActiveAgentWorkRevision();
    expect(stopActiveAgentWork("another-project", roleId)).toBe(0);
    expect(client.stopRun).not.toHaveBeenCalled();
    expect(stopActiveAgentWork("stop-project", roleId === "director" ? "film-director" : roleId)).toBe(1);
    expect(getActiveAgentWorkRevision()).toBeGreaterThan(revision);
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(client.stopRun).toHaveBeenCalledWith("run_abc");
    expect(sent.filter((item) => item.payload.event.type === "done").map((item) => item.payload.event)).toEqual([
      { type: "done", reason: "cancelled" },
    ]);
    expect(sent.some((item) => item.payload.event.type === "error")).toBe(false);
    expect(stopActiveAgentWork("stop-project", roleId)).toBe(0);
  });
  let settingsRoot: string;
  afterEach(() => {
    setRoleProfileDirResolverForTests(() => null);
    vi.unstubAllEnvs();
    fs.rmSync(settingsRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-chat-settings-'));
    setRoleProfileDirResolverForTests(() => settingsRoot);
    vi.stubEnv('HERMES_HOME', path.join(settingsRoot, 'hermes'));
    process.env.OXLYC_ONBOARDING_AGENT_KEY = "test-general-key";
    process.env.OXLYC_ONBOARDING_AGENT_BASE_URL = "https://general.example/v1";
    process.env.OXLYC_ONBOARDING_AGENT_MODEL = "general-model";
    process.env.OXLYC_ONBOARDING_AGENT_PROVIDER = "openai-compatible";
    handlers.clear();
    sent.length = 0;
    __resetHermesAgentChatIpcForTests();
    ipcEvent.sender.removeAllListeners();
  });

  it("keeps the existing renderer event contract while running only Hermes", async () => {
    const client = fakeClient([{ type: "content", runId: "run_abc", delta: "导演回答" }]);
    registerHermesAgentChatIpc({ createClient: () => client as never });
    const started = await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "分析这场戏",
      systemPrompt: "你是导演",
      sessionKey: "oxlyc:project:creation:director:thread-1",
    });
    expect(started.sessionId).toMatch(/^hermes-/);
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(client.assertCompatible).toHaveBeenCalledOnce();
    expect(client.startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        input: "分析这场戏",
        instructions: expect.stringContaining("你是导演"),
        sessionKey: expect.stringMatching(/^oxlyc:project:creation:director:thread-1:turn:hermes-/),
      }),
      expect.any(AbortSignal),
    );
    expect(sent.map((item) => item.payload.event.type)).toEqual(["content-delta", "result", "done"]);
  });

  it("binds role runs to the film project root and seeds AGENTS.md without overwriting", async () => {
    const client = fakeClient();
    const resolveProjectRoot = vi.fn(() => "C:\\Films\\Project A");
    const ensureProjectAgents = vi.fn();
    registerHermesAgentChatIpc({
      createClient: () => client as never,
      createRoleClient: () => client as never,
      resolveProjectRoot,
      ensureProjectAgents,
    });

    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "分析这场戏",
      systemPrompt: "你是导演",
      projectId: "p1",
      crewInput: { label: '1-2', text: '她停下，说：“别走。”', scope: 'page' },
      roleId: "director",
      sessionKey: "oxlyc:workbench:p1:creation:director:thread-project-root",
    });

    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(resolveProjectRoot).toHaveBeenCalledWith("p1");
    expect(ensureProjectAgents).toHaveBeenCalledWith("C:\\Films\\Project A");
    expect(client.startRun).toHaveBeenCalledWith(
      expect.objectContaining({ workingDirectory: "C:\\Films\\Project A",
        input: '分析这场戏\n\n1-2\n她停下，说：“别走。”',
        crewInput: undefined,
      }),
      expect.any(AbortSignal),
    );
  });

  it("falls back to oxlyc's verified text path when Hermes loses the upstream connection", async () => {
    const client = fakeClient();
    client.streamRun = vi.fn(async (_runId, onEvent) => {
      await onEvent({ type: "failed", runId: "run_abc", error: "Connection error." });
      return {
        object: "hermes.run",
        runId: "run_abc",
        status: "failed",
        error: "Connection error.",
      };
    });
    const directTextFallback = vi.fn(
      async (
        input: Parameters<NonNullable<Parameters<typeof registerHermesAgentChatIpc>[0]["directTextFallback"]>>[0],
      ) => {
        input.onDelta("备用回答");
        return { id: "oxlyc-fallback-test", text: "备用回答", finishReason: "stop" as const };
      },
    );
    registerHermesAgentChatIpc({ createClient: () => client as never, directTextFallback });

    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "分析这场戏",
      systemPrompt: "你是导演",
      sessionKey: "oxlyc:project:creation:director:fallback",
    });

    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(directTextFallback).toHaveBeenCalledOnce();
    expect(sent.filter((item) => item.payload.event.type === "error")).toHaveLength(0);
    expect(sent.map((item) => item.payload.event.type)).toEqual(["runtime-status", "content-delta", "result", "done"]);
  });

  it("seeds, reports, and clears oxlyc-authoritative visible history", async () => {
    registerHermesAgentChatIpc({ createClient: () => fakeClient() as never });
    const sessionKey = "oxlyc:project:creation:director:thread-1";
    await handlers.get("oxlyc:agents:chatV2:seedSession")?.(
      {},
      {
        sessionKey,
        messages: [
          { role: "user", content: "旧问题" },
          { role: "tool", content: "忽略" },
        ],
      },
    );
    await expect(handlers.get("oxlyc:agents:chatV2:sessionAlive")?.({}, { sessionKey })).resolves.toEqual({
      alive: true,
    });
    await handlers.get("oxlyc:agents:chatV2:clearSession")?.({}, { sessionKey });
    await expect(handlers.get("oxlyc:agents:chatV2:sessionAlive")?.({}, { sessionKey })).resolves.toEqual({
      alive: false,
    });
  });

  it.each(["director", "production-designer", "storyboard-artist", "cinematographer", "gaffer"])("provides generation MCP routing to %s", async (roleId) => {
    const client = fakeClient([], true);
    registerHermesAgentChatIpc({ createClient: () => client as never });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "把这场戏铺成图片节点",
      systemPrompt: "你是导演",
      sessionKey: `oxlyc:workbench:p1:generation:${roleId}:active`,
      projectId: "p1",
      roleId,
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    // 生成区 → toolMode=oxlyc（Hermes 可调画布 MCP 工具）
    expect(client.startRun).toHaveBeenCalledWith(
      expect.objectContaining({ toolMode: "native", instructions: expect.stringContaining('oxlyc_set_node_prompt') }),
      expect.any(AbortSignal),
    );
  });

  it("leaves director workflow decisions to native Hermes", async () => {
    const context = crewOrchestrationTurnContext({
      roleId: "director",
      projectId: "p1",
      requestId: "hermes-request-1",
      projectRoot: "C:\\Films\\Project One",
      area: "creation",
      kanbanAvailable: true,
      userPrompt: "生成一个视频提示词",
    });
    expect(context).toBe("");
    expect(crewOrchestrationTurnContext({ roleId: "gaffer", projectId: "p1", requestId: "r1" })).toBe("");

    const client = fakeClient();
    registerHermesAgentChatIpc({
      createClient: () => client as never,
      ensureRoleProfile: () => true,
    });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "生成一个视频提示词",
      systemPrompt: "你是导演",
      sessionKey: "oxlyc:workbench:p1:creation:director:active",
      projectId: "p1",
      roleId: "director",
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    const started = client.startRun.mock.calls[0]?.[0] as { instructions?: string };
    expect(started.instructions || "").not.toContain("oxlyc crew turn context");
  });

  it("does not inject an app workflow into a production designer turn", () => {
    const context = crewOrchestrationTurnContext({
      roleId: "production-designer",
      projectId: "p1",
      requestId: "art-request-1",
      area: "creation",
      userPrompt: "根据这段剧本制作每场的人物、场景和道具资产",
    });
    expect(context).toBe("");
  });

  it("keeps consultation, explanation, and no-deliverable review out of Kanban", () => {
    expect(classifyCrewTurnIntent("这个视频提示词有什么问题？请分析一下")).toBe("consultation");
    expect(classifyCrewTurnIntent("解释一下如何生成视频提示词")).toBe("consultation");
    expect(classifyCrewTurnIntent("请解释如何生成视频提示词")).toBe("consultation");
    expect(classifyCrewTurnIntent("Explain how to generate a video prompt")).toBe("consultation");
    expect(classifyCrewTurnIntent("请直接修改这个视频提示词并输出最终版本")).toBe("deliverable");
    expect(classifyCrewTurnIntent("请先评审这个提示词，然后输出修改后的最终提示词")).toBe("deliverable");
    expect(classifyCrewTurnIntent("给我做一套角色资产方案")).toBe("deliverable");
    expect(classifyCrewTurnIntent("帮我做一段 15 秒电影镜头")).toBe("deliverable");
    expect(classifyCrewTurnIntent("做一个角色三视图")).toBe("deliverable");
    expect(classifyCrewTurnIntent("如何做一段 15 秒电影镜头？")).toBe("consultation");
    expect(classifyCrewTurnIntent("做一个角色三视图需要注意什么？")).toBe("consultation");
    expect(classifyCrewTurnIntent("做一段15秒电影镜头应该怎么安排？")).toBe("consultation");
    expect(classifyCrewTurnIntent("请做一个角色三视图，并说明需要注意什么")).toBe("deliverable");
    expect(classifyCrewTurnIntent("Please generate a final video prompt")).toBe("deliverable");
    expect(classifyCrewTurnIntent("Review this video prompt and then rewrite the final prompt")).toBe("deliverable");

    const context = crewOrchestrationTurnContext({
      roleId: "director",
      projectId: "p1",
      requestId: "r-consultation",
      area: "creation",
      kanbanAvailable: true,
      userPrompt: "评审这个提示词，但不要修改",
    });
    expect(context).toBe("");
  });

  it("does not impose a workflow veto when profile synchronization fails", async () => {
    const client = fakeClient();
    registerHermesAgentChatIpc({
      createClient: () => client as never,
      ensureRoleProfile: () => {
        throw new Error("profile sync failed");
      },
    });

    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "请生成一个视频提示词",
      systemPrompt: "你是导演",
      sessionKey: "oxlyc:workbench:p1:creation:director:profile-failed",
      projectId: "p1",
      roleId: "director",
    });

    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    const started = client.startRun.mock.calls[0]?.[0] as { instructions?: string };
    expect(started.instructions || "").not.toContain("oxlyc crew turn context");
    expect(started.instructions).not.toContain("Create exactly one film-director root_orchestration task");
  });

  it('reports profile synchronization errors without changing workflow instructions', async () => {
    const client = fakeClient();
    registerHermesAgentChatIpc({ createClient: () => client as never, ensureRoleProfile: () => {
      throw new ProfileSyncError('gaffer', '部门模型同步', new Error('角色模型配置无法解析（DUPLICATE_KEY）；未覆盖原配置'));
    } });
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      prompt: '请生成一个视频提示词', sessionKey: 'oxlyc:workbench:p1:creation:director:profile-detail', projectId: 'p1', roleId: 'director',
    });
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true));
    const started = client.startRun.mock.calls[0]?.[0] as { instructions?: string };
    expect(started.instructions || "").not.toContain("oxlyc crew turn context");
    expect(sent.some(item => item.payload.event.type === 'runtime-status' && String(item.payload.event.label).includes('gaffer：部门模型同步'))).toBe(true);
  });

  it.each(["missing", "disabled"] as const)(
    "does not impose a workflow veto when the native Kanban surface is %s",
    async (kanbanSurface) => {
      const client = fakeClient([], false, kanbanSurface);
      registerHermesAgentChatIpc({
        createClient: () => client as never,
        ensureRoleProfile: () => true,
      });

      await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
        prompt: "请生成一个视频提示词",
        systemPrompt: "你是导演",
        sessionKey: `oxlyc:workbench:p1:creation:director:kanban-${kanbanSurface}`,
        projectId: "p1",
        roleId: "director",
      });

      await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
      const started = client.startRun.mock.calls[0]?.[0] as { instructions?: string };
    expect(started.instructions || "").not.toContain("oxlyc crew turn context");
      expect(started.instructions).not.toContain("Create exactly one film-director root_orchestration task");
    },
  );

  it("preserves a director tool failure instead of reporting a plain-text fallback as success", async () => {
    const client = fakeClient();
    client.streamRun = vi.fn(async (_runId, onEvent) => {
      await onEvent({ type: "failed", runId: "run_abc", error: "Connection error." });
      return { object: "hermes.run", runId: "run_abc", status: "failed", error: "Connection error." };
    });
    const directTextFallback = vi.fn(async () => ({
      id: "oxlyc-fallback-director",
      text: "正式剧组工作流未启动。",
      finishReason: "stop" as const,
    }));
    registerHermesAgentChatIpc({
      createClient: () => client as never,
      ensureRoleProfile: () => true,
      directTextFallback,
    });

    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "请生成一个视频提示词",
      systemPrompt: "你是导演",
      sessionKey: "oxlyc:workbench:p1:creation:director:recovery",
      projectId: "p1",
      roleId: "director",
    });

    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(directTextFallback).not.toHaveBeenCalled();
    expect(sent.some(item => item.payload.event.type === 'error')).toBe(true);
    expect(sent.find(item => item.payload.event.type === 'done')?.payload.event.reason).toBe('error');
  });

  it("does not claim crew dispatch when the generation area only exposes canvas tools", () => {
    const context = crewOrchestrationTurnContext({
      roleId: "film-director",
      projectId: "p1",
      requestId: "r-generation",
      area: "generation",
      kanbanAvailable: false,
    });
    expect(context).toBe("");
  });

  it("allows native creative collaboration and canvas delivery in the creation area", async () => {
    const client = fakeClient([], true);
    registerHermesAgentChatIpc({ createClient: () => client as never });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "分析这场戏的叙事结构",
      systemPrompt: "你是编剧",
      sessionKey: "oxlyc:workbench:p1:creation:screenwriter:active",
      projectId: "p1",
      roleId: "screenwriter",
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(client.startRun).toHaveBeenCalledWith(expect.objectContaining({
      toolMode: "native", instructions: expect.stringContaining('oxlyc_create_video_node'),
    }), expect.anything());
  });

  it("routes generation through the profile-managed oxlyc MCP without a private capability", async () => {
    const client = fakeClient([], false);
    registerHermesAgentChatIpc({ createClient: () => client as never });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "把这场戏铺成图片节点",
      systemPrompt: "你是导演",
      sessionKey: "oxlyc:workbench:p1:generation:director:active",
      projectId: "p1",
      roleId: "director",
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(client.startRun).toHaveBeenCalledWith(expect.objectContaining({ toolMode: "native" }), expect.anything());
    expect(sent.find((item) => item.payload.event.type === "error")).toBeUndefined();
  });

  it("injects project-scoped role knowledge independently of the optional global Wiki", async () => {
    expect((await readRoleWorkspaceSettings("p1", "cinematographer")).wikiReadEnabled).toBe(false);
    const client = fakeClient();
    registerHermesAgentChatIpc({ createClient: () => client as never });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "分析这场戏",
      systemPrompt: "你是摄影指导",
      sessionKey: "oxlyc:workbench:p1:generation:cinematographer:active",
      projectId: "p1",
      roleId: "cinematographer",
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    const started = client.startRun.mock.calls[0]?.[0] as { instructions?: string };
    expect(started.instructions).toContain("你是摄影指导");
    expect(started.instructions).not.toContain(canvasAssistantReplyGuidance);
    expect(started.instructions).toContain("项目记忆：\n- 共享项目事实");
    expect(started.instructions).toContain('<hermes-role-wiki-policy enabled="false">');
    expect(started.instructions).toContain("当前角色专属知识：\n- 角色专属规则");
  });

  it("rejects approvals that are not pending in this conversation", async () => {
    registerHermesAgentChatIpc({ createClient: () => fakeClient() as never });
    await expect(handlers.get("oxlyc:agents:chatV2:confirmTool")?.({}, {})).resolves.toEqual({
      ok: false,
      error: "approval not pending in this conversation",
    });
  });

  it.each(['canvas-assistant', 'director'])('uses task authorization only for the canvas assistant, role=%s', async (roleId) => {
    const client = Object.assign(fakeClient([{ type: 'approval-request', runId: 'run_abc', request: { request_id: 'permission-one', tool: 'canvas.read' } }]), {
      respondRunApproval: vi.fn(async () => undefined),
    });
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never,
      ensureCanvasProfile: () => 'canvas-test', resolveProjectRoot: () => null });
    const started = await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      prompt: '生成本次要求的图片', projectId: 'p1', roleId, canvasId: 'approval-canvas',
      sessionKey: `oxlyc:workbench:p1:generation:${roleId}:permissions`,
    }) as { sessionId: string };
    if (roleId === 'director') {
      await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'tool-call')).toBe(true));
      expect(client.respondRunApproval).not.toHaveBeenCalled();
      await handlers.get('oxlyc:agents:chatV2:confirmTool')?.(ipcEvent, {
        sessionId: started.sessionId, toolCallId: 'native-approval:permission-one', decision: { ok: true },
      });
    }
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true));
    expect(client.respondRunApproval).toHaveBeenCalledWith('run_abc', 'permission-one', 'once', expect.any(AbortSignal));
    if (roleId === 'canvas-assistant') {
      expect(sent.some(item => item.payload.event.type === 'tool-call')).toBe(false);
      expect(client.startRun.mock.calls[0]?.[0]).toMatchObject({ instructions: expect.stringContaining('不重复要求用户点击审批') });
      expect(client.startRun).toHaveBeenCalledWith(expect.objectContaining({
        instructions: expect.stringMatching(/上次是否受理不明时先核对原任务[\s\S]*本次工具调用提示「画布助手当前没有执行中的请求」或会话已过期，结束本轮/),
      }), expect.any(AbortSignal));
    }
  });

  it("acknowledges a scope handover only after the stopped Hermes run has finished", async () => {
    const client = fakeClient()
    let release!: () => void
    client.streamRun.mockImplementation(async () => {
      await new Promise<void>(resolve => { release = resolve })
      return { object: "hermes.run", runId: "run_abc", status: "cancelled", output: "" }
    })
    registerHermesAgentChatIpc({ createClient: () => client as never })
    const { sessionId } = await handlers.get("oxlyc:agents:chatV2:start")!(ipcEvent, { prompt: "核对资产", sessionKey: "handover" }) as { sessionId: string }
    await vi.waitFor(() => expect(client.streamRun).toHaveBeenCalled())
    const receipt = Promise.resolve(handlers.get("oxlyc:agents:chatV2:cancel")!(ipcEvent, { sessionId, waitForRelease: true }))
    const acknowledged = vi.fn()
    void receipt.then(acknowledged)
    await Promise.resolve()
    expect(acknowledged).not.toHaveBeenCalled()
    release()
    await expect(receipt).resolves.toEqual({ ok: true })
  })

  it("holds early legacy guidance for the owning window until Hermes assigns its run ID", async () => {
    let finishRun: (() => void) | undefined;
    const client = fakeClient();
    client.assertCompatible.mockResolvedValueOnce({ ...await client.assertCompatible(), capabilities: { features: { run_steer: true } } });
    let resolveStart!: (value: { runId: string; status: string }) => void;
    client.startRun.mockImplementationOnce(() => new Promise(resolve => { resolveStart = resolve; }));
    client.streamRun.mockImplementation(async () => {
      await new Promise<void>((resolve) => { finishRun = resolve; });
      return { object: "hermes.run", runId: "run_abc", status: "completed", output: "完成" };
    });
    registerHermesAgentChatIpc({ createClient: () => client as never });
    const started = await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "执行任务", sessionKey: "session-steer",
    }) as { sessionId: string };
    await vi.waitFor(() => expect(client.startRun).toHaveBeenCalled());
    await expect(handlers.get("oxlyc:agents:chatV2:steer")?.(ipcEvent, {
      sessionId: started.sessionId, input: "不能等到换轮再发", messageId: "queue-item",
    })).resolves.toMatchObject({ ok: false });
    await expect(handlers.get("oxlyc:agents:chatV2:steer")?.({ sender: { id: -1 } }, {
      sessionId: started.sessionId, input: "其他窗口的补充",
    })).resolves.toEqual({ ok: false, error: "当前窗口不能补充此会话" });
    expect(client.steerRun).not.toHaveBeenCalled();
    const receipt = handlers.get("oxlyc:agents:chatV2:steer")?.(ipcEvent, {
      sessionId: started.sessionId,
      input: "保留最后一句台词",
    });
    expect(client.steerRun).not.toHaveBeenCalled();
    resolveStart({ runId: "run_abc", status: "started" });
    await expect(receipt).resolves.toEqual({ ok: true });
    expect(client.steerRun).toHaveBeenCalledWith("run_abc", "保留最后一句台词", expect.any(AbortSignal));
    finishRun?.();
  });

  it.each([true, false])('gates steering by gateway capability, then returns only unconsumed message IDs (supported=%s)', async supported => {
    const client = fakeClient();
    if (supported) client.assertCompatible.mockResolvedValueOnce({ ...await client.assertCompatible(), capabilities: { features: { run_steer: true } } });
    const pendingSteer = '保留\n原稿\n再补一句';
    let end!: () => void;
    client.streamRun.mockImplementation(async (_, emit) => {
      await new Promise<void>(resolve => { end = resolve; });
      await emit({ type: 'completed', runId: 'run_abc', output: '完成', pendingSteer });
      return { object: 'hermes.run', runId: 'run_abc', status: 'completed', output: '完成', pendingSteer };
    });
    registerHermesAgentChatIpc({ createClient: () => client as never });
    const { sessionId } = await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      prompt: '执行任务', sessionKey: 'fixture-guidance',
    }) as { sessionId: string };
    const events = () => sent.filter(item => item.payload.sessionId === sessionId).map(item => item.payload.event);
    const steer = (messageId: string, input: string) => handlers.get('oxlyc:agents:chatV2:steer')?.(ipcEvent, { sessionId, messageId, input });
    await vi.waitFor(() => expect(end).toBeTypeOf('function'));
    expect(events().some(event => event.type === 'steer-ready' && event.ready)).toBe(supported);
    await expect(steer('one', '已消费')).resolves.toMatchObject({ ok: supported });
    if (supported) {
      await expect(steer('one', '已消费')).resolves.toEqual({ ok: true });
      await expect(steer('one', '已修改')).resolves.toMatchObject({ ok: false });
      await expect(steer('two', '保留\n原稿')).resolves.toEqual({ ok: true });
      await expect(steer('three', '再补一句')).resolves.toEqual({ ok: true });
    }
    expect(client.steerRun).toHaveBeenCalledTimes(supported ? 3 : 0);
    end();
    await vi.waitFor(() => expect(events().some(event => event.type === 'done')).toBe(true));
    expect(events().filter(event => event.type === 'steer-pending')).toEqual(supported
      ? [{ type: 'steer-pending', input: pendingSteer, messageIds: ['two', 'three'] }] : []);
    if (supported) expect(events().findIndex(event => event.type === 'steer-pending')).toBeLessThan(events().findIndex(event => event.type === 'result'));
    await expect(steer('late', '结束后')).resolves.toMatchObject({ ok: false });
    expect(client.stopRun).not.toHaveBeenCalled();
    expect(client.startRun).toHaveBeenCalledTimes(1);
  });

  it.each(['cancel', 'startup failure'])('settles pending guidance on %s before a run exists', async how => {
    let rejectClient!: (error: Error) => void;
    registerHermesAgentChatIpc({ createClient: () => new Promise((_resolve, reject) => { rejectClient = reject; }) });
    const started = await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "执行任务", sessionKey: "session-before-run",
    }) as { sessionId: string };
    const receipt = handlers.get("oxlyc:agents:chatV2:steer")?.(ipcEvent, { sessionId: started.sessionId, input: "保留台词" });
    await vi.waitFor(() => expect(rejectClient).toBeTypeOf('function'));
    if (how === 'cancel') {
      await handlers.get("oxlyc:agents:chatV2:cancel")?.(ipcEvent, { sessionId: started.sessionId });
      await expect(receipt).resolves.toMatchObject({ ok: false });
    }
    rejectClient(new Error("测试启动失败"));
    await expect(receipt).resolves.toMatchObject({ ok: false });
    await vi.waitFor(() => expect(sent.some(item => item.payload.sessionId === started.sessionId && item.payload.event.type === 'done')).toBe(true));
  });

  it("runs standalone BOT turns without Board, A2A, or a crew profile", async () => {
    const client = fakeClient();
    const createBotClient = vi.fn(() => client as never);
    const createRoleClient = vi.fn(() => client as never);
    const ensureRoleProfile = vi.fn(() => true);
    registerHermesAgentChatIpc({
      createClient: () => client as never,
      createRoleClient,
      createBotClient,
      ensureRoleProfile,
      ensureBotProfile: () => ({
        id: "bot-one",
        profile: "oxlyc-bot-one",
        name: "独立创作者",
        soul: "独立完成任务。",
        skills: ["research"],
        reasoningEffort: "medium",
      }),
      resolveProjectRoot: () => "C:\\Films\\Project A",
    });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "整理这份剧本",
      projectId: "p1",
      botId: "bot-one",
      sessionKey: "oxlyc:workbench:p1:bot:bot-one:active",
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(createBotClient).toHaveBeenCalledWith("oxlyc-bot-one");
    expect(createRoleClient).not.toHaveBeenCalled();
    expect(ensureRoleProfile).not.toHaveBeenCalled();
    expect(client.startRun).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionKey: "oxlyc:bot:p1:bot-one:active",
        projectId: "p1",
        workingDirectory: "C:\\Films\\Project A",
        toolMode: "native",
      }),
      expect.any(AbortSignal),
    );
    const run = client.startRun.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(run.conversationHistory).toBeUndefined();
    expect(run.kanbanBoard).toBeUndefined();
    expect(run.kanbanBoardName).toBeUndefined();
    expect(String(run.instructions)).not.toContain("Do not use or mention the film-crew Board");
    expect(String(run.instructions)).not.toContain("Only use these installed skills when relevant");
    client.startRun.mockClear();
    sent.length = 0;
    await handlers.get("oxlyc:agents:chatV2:seedSession")?.(ipcEvent, {
      sessionKey: "oxlyc:workbench:p1:bot:bot-one:new-conversation",
      messages: [{ role: "user", content: "display-only history must not replace native tool history" }],
    });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "接着讨论", projectId: "p1", botId: "bot-one",
      sessionKey: "oxlyc:workbench:p1:bot:bot-one:new-conversation",
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(client.startRun.mock.calls[0]?.[0]).toMatchObject({ sessionKey: "oxlyc:bot:p1:bot-one:new-conversation" });
    expect((client.startRun.mock.calls[0]?.[0] as Record<string, unknown>).conversationHistory).toBeUndefined();
  });

  it("fails honestly instead of silently dropping attachments", async () => {
    registerHermesAgentChatIpc({ createClient: () => fakeClient() as never });
    await handlers.get("oxlyc:agents:chatV2:start")?.(ipcEvent, {
      prompt: "看看这张图",
      sessionKey: "session-key",
      attachments: [{ url: "oxlyc-local://image" }],
    });
    await vi.waitFor(() => expect(sent.some((item) => item.payload.event.type === "done")).toBe(true));
    expect(sent.find((item) => item.payload.event.type === "error")?.payload.event.message).toContain(
      "does not support Dopi attachments yet",
    );
  });

  it.each([false, true])('keeps document pagination and limits canvas instructions to canvas turns (independent=%s)', async independent => {
    vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(settingsRoot, 'projects'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(settingsRoot, 'settings'))
    const { createDefaultProject, projectDirById } = await import('../../projects/repository')
    createDefaultProject({ id:'p1', name:'剧本', version:2, payload:{} })
    const imported = path.join(projectDirById('p1')!, 'assets', 'imported')
    fs.mkdirSync(imported,{ recursive:true })
    const opening = '第一场。林岚走进门。'.repeat(1000)
    const story = opening + '\nN06 球员走出通道。'
    fs.writeFileSync(path.join(imported,'story.md'), story)
    const client = fakeClient(), scope = { projectId: 'p1', canvasId: 'board-files', threadId: 'files', attachmentReader: 'hermes' as const }
    let attachmentId = ''
    let nextOffset = 0
    client.startRun.mockImplementation(async request => {
      const { input, instructions } = request as { input: {role:string;content:{text:string}[]}[]; instructions: string }
      expect(input[0].role).toBe('user')
      expect(input[0].content[0].text).toBe('阅读剧本')
      const preview = JSON.parse(input[0].content[2].text)
      expect(preview).toMatchObject({ text: story.slice(0, 8000), complete:false })
      nextOffset = preview.nextOffset
      expect(instructions).not.toContain('林岚走进门')
      expect(instructions).not.toContain('剧本.md')
      expect(instructions).toContain('oxlyc_read_chat_attachment')
      if (independent) expect(instructions).not.toContain('本轮节点和模型目录')
      else expect(instructions).toContain('本轮节点和模型目录')
      attachmentId = preview.attachmentId
      expect(resolveCanvasAssistantAttachment(scopedCanvasParams(scope, 'canvas.attachment', { attachmentId })).attachment.fileName).toBe('剧本.md')
      return { runId: 'run_abc', status: 'started' }
    })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never, ensureCanvasProfile: () => 'canvas-test' })
    const chat = { canvasTurnContext: '本轮节点和模型目录', projectId: 'p1', roleId: 'canvas-assistant', canvasId: 'board-files',
      assetFeedback: independent ? 'independent' : undefined,
      sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:files' }
    const attachments = [{ id: 'uploaded', kind: 'file' as const, fileName: '剧本.md', contentType: 'text/markdown', url: 'oxlyc-local://asset/p1/assets/imported/story.md' }]
    const start = handlers.get('oxlyc:agents:chatV2:start')!
    await start(ipcEvent, { ...chat, prompt: '阅读剧本', attachments })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    expect(client.startRun).toHaveBeenCalledOnce()
    expect(attachmentId).toMatch(/^hermes-/)
    expect(sent.some(item => item.payload.event.type === 'error')).toBe(false)
    expect(() => scopedCanvasParams(scope, 'canvas.attachment', { attachmentId })).toThrow('没有执行')
    sent.length = 0
    client.startRun.mockImplementationOnce(async request => {
      const { input } = request as { input: { content: { text: string }[] }[] }
      expect(input[0].content).toHaveLength(2)
      const manifest = input[0].content[1].text
      const [doc] = JSON.parse(manifest.split('\n').at(-1)!)
      expect(doc.fileName).toBe('剧本.md')
      expect(doc.attachmentId).not.toBe(attachmentId)
      const result = await readCanvasChatAttachment(scopedCanvasParams(scope, 'canvas.attachment', { attachmentId: doc.attachmentId, offset: nextOffset }))
      expect(result.content[0].type === 'text' && JSON.parse(result.content[0].text)).toMatchObject({ text: story.slice(nextOffset), complete: true })
      return { runId: 'run_abc', status: 'started' }
    })
    await start(ipcEvent, { ...chat, prompt: '继续', priorDocuments: priorCanvasDocuments([{ role: 'user', attachments }], [], 'p1', 'board-files') })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    expect(client.startRun).toHaveBeenCalledTimes(2)
    for (const [run] of client.startRun.mock.calls) expect(run).toMatchObject({ toolMode: 'native' })
    expect(sent.filter(item => item.payload.event.type === 'error')).toEqual([])
  })

  it('pins the previous canvas while keeping Hermes on the original conversation', async () => {
    const client = fakeClient()
    const scope = { projectId: 'p1', canvasId: 'board-edits', threadId: 'previous', roleId: 'canvas-assistant' }
    const canvasTurnToken = reserveCanvasTurn(ipcEvent as never, { ...scope, operationCanvasId: 'previous-board' })
    client.startRun.mockImplementationOnce(async () => {
      const params = scopedCanvasParams(scope, 'canvas.setPrompt', { nodeId: 'old' })
      assertCanvasAssistantAction(params, 'canvas.setPrompt')
      expect(params).toMatchObject({ targetCanvasId: 'previous-board', expectedCanvasId: 'board-edits' })
      expect(() => assertCanvasAssistantAction({ ...params, targetCanvasId: 'board-edits' }, 'canvas.setPrompt')).toThrow('已拦下')
      return { runId: 'run_abc', status: 'started' }
    })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never,
      ensureCanvasProfile: () => 'canvas-test', resolveProjectRoot: () => null })
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      ...scope, prompt: '把之前画布上的角色节点提示词改成蓝色', canvasToolMode: 'agent', canvasTurnToken,
      sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:previous',
    })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    expect(sent.filter(item => item.payload.event.type === 'error')).toEqual([])
    expect(client.startRun).toHaveBeenCalledWith(expect.objectContaining({
      sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:previous:canvas:board-edits',
      instructions: expect.stringContaining('"targetCanvasId":"previous-board"'),
    }), expect.anything())
  })

  it('binds the specific prompt target on a live Hermes canvas turn', async () => {
    const client = fakeClient()
    const scope = { projectId: 'p1', canvasId: 'board-edits', threadId: 'edit' }
    client.startRun.mockImplementationOnce(async () => {
      const set = (nodeId: string) => assertCanvasAssistantAction(scopedCanvasParams(scope, 'canvas.setPrompt', { nodeId }), 'canvas.setPrompt')
      expect(() => set('other')).toThrow('指定节点')
      expect(() => set('target')).not.toThrow()
      return { runId: 'run_abc', status: 'started' }
    })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never,
      ensureCanvasProfile: () => 'canvas-test', resolveProjectRoot: () => null })
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      ...scope, roleId: 'canvas-assistant', prompt: '直接填进去', canvasToolMode: 'agent',
      promptEdit: { nodeId: 'target', request: '增加两个镜头' }, sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:edit',
    })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    expect(client.startRun).toHaveBeenCalledOnce()
    expect(sent.filter(item => item.payload.event.type === 'error')).toEqual([])
  })

  it.each(['finish', 'project change', 'reload'] as const)('keeps the original Hermes canvas lease until %s', async end => {
    const client = fakeClient()
    const scope = { projectId: 'p1', canvasId: 'board-one', threadId: 'original-thread' }
    let finish!: () => void
    client.streamRun.mockImplementation(async (_runId, emit) => {
      await new Promise<void>(resolve => { finish = resolve })
      await emit({ type: 'content', runId: 'run_abc', delta: '原画布回执' })
      return { object: 'hermes.run', runId: 'run_abc', status: 'completed', output: '原画布回执',
        usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } }
    })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never,
      ensureCanvasProfile: () => 'canvas-test', resolveProjectRoot: () => null })
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      ...scope, roleId: 'canvas-assistant', prompt: '检查原画布',
      sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:original-thread',
    })
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const url = 'file:///app/index.html#/studio?projectId=p1&canvasId=board-two'
    ipcEvent.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url })
    ipcEvent.sender.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false, url: 'about:blank' })
    expect(scopedCanvasParams(scope, 'canvas.read', {})).toMatchObject({ expectedCanvasId: 'board-one' })
    expect(client.stopRun).not.toHaveBeenCalled()
    if (end !== 'finish') {
      ipcEvent.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: end === 'project change',
        url: end === 'project change' ? 'file:///app/index.html#/studio?projectId=other' : url })
      if (end === 'reload') expect(() => scopedCanvasParams(scope, 'canvas.read', {})).toThrow('没有执行')
      else expect(scopedCanvasParams(scope, 'canvas.read', {})).toMatchObject({ expectedCanvasId: 'board-one' })
    }
    finish()
    await vi.waitFor(() => expect(ipcEvent.sender.listenerCount('did-start-navigation')).toBe(0))
    expect(sent.some(item => item.payload.event.type === 'result')).toBe(end !== 'reload')
    expect(sent.some(item => item.payload.event.type === 'content-delta')).toBe(end !== 'reload')
    expect(ipcEvent.sender.listenerCount('destroyed')).toBe(0)
  })

  it('cancels one overlapping canvas chat while the other continues to receive its own tool results', async () => {
    const scope = { projectId: 'p1', canvasId: 'board-overlap' }
    const clients = new Map<string, ReturnType<typeof fakeClient>>()
    const finish = new Map<string, () => void>()
    registerHermesAgentChatIpc({
      ensureCanvasProfile: owner => owner.threadId!,
      createBotClient: profile => {
        const client = fakeClient()
        client.streamRun.mockImplementation(async () => {
          await new Promise<void>(resolve => finish.set(profile, resolve))
          return { object: 'hermes.run', runId: 'run_abc', status: 'completed', output: profile,
            usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } }
        })
        clients.set(profile, client)
        return client as never
      },
    })
    const start = handlers.get('oxlyc:agents:chatV2:start')!
    const [a, b] = await Promise.all(['alpha', 'beta'].map(threadId => start(ipcEvent, {
      ...scope, prompt: '检查画布', roleId: 'canvas-assistant',
      sessionKey: `oxlyc:workbench:p1:generation:canvas-assistant:${threadId}`,
    }))) as { sessionId: string }[]
    try {
      await vi.waitFor(() => expect(finish.size).toBe(2))
      expect(await handlers.get('oxlyc:agents:chatV2:cancel')!({ sender: { id: -1 } }, { sessionId: a.sessionId })).toMatchObject({ ok: false })
      await handlers.get('oxlyc:agents:chatV2:cancel')!(ipcEvent, { sessionId: a.sessionId })
      expect(clients.get('alpha')!.stopRun).toHaveBeenCalledOnce()
      expect(clients.get('beta')!.stopRun).not.toHaveBeenCalled()
      expect(() => scopedCanvasParams({ ...scope, threadId: 'alpha' }, 'canvas.read', {})).toThrow()
      const owner = { ...scope, threadId: 'beta' }
      await observeCanvasAssistantCall(owner, 'canvas.read', scopedCanvasParams(owner, 'canvas.read', {}), async () => ({}))
      const receipts = sent.filter(row => row.payload.event.type === 'canvas-activity')
      expect(receipts.length).toBeGreaterThan(0)
      expect(receipts.every(row => row.payload.sessionId === b.sessionId)).toBe(true)
    } finally { for (const resolve of finish.values()) resolve() }
    await vi.waitFor(() => expect(sent.filter(row => row.payload.event.type === 'done')).toHaveLength(2))
    expect(sent.find(row => row.payload.sessionId === b.sessionId && row.payload.event.type === 'result')?.payload.event.result).toMatchObject({ text: 'beta' })
  })

  it('starts a reserved Hermes turn after a project switch and routes two identical thread names independently', async () => {
    let projectId = 'p1'
    const owner = { sender: Object.assign(new EventEmitter(), { id: 7, getURL: () => 'file:///app/#/studio?projectId=' + projectId }) }
    const shared = { canvasId: 'board', roleId: 'canvas-assistant', threadId: '镜头:01' }
    const canvasTurnToken = reserveCanvasTurn(owner as never, { ...shared, projectId })
    const clients = new Map<string, ReturnType<typeof fakeClient>>()
    const finish = new Map<string, () => void>()
    registerHermesAgentChatIpc({ ensureCanvasProfile: scope => scope.projectId, createBotClient: id => {
      const client = fakeClient()
      client.streamRun.mockImplementation(async () => {
        await new Promise<void>(resolve => finish.set(id, resolve))
        return { object: 'hermes.run', runId: 'run_abc', status: 'completed', output: id,
          usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } }
      })
      clients.set(id, client)
      return client as never
    } })
    const start = handlers.get('oxlyc:agents:chatV2:start')!
    const request = (id: string) => ({ ...shared, projectId: id, prompt: '继续', sessionKey:
      'oxlyc:workbench:' + id + ':generation:canvas-assistant:' + encodeURIComponent(shared.threadId).replace(/%/g, '_') })
    projectId = 'p2'
    owner.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: owner.sender.getURL() })
    await expect(start(owner, request('p1'))).rejects.toThrow('当前窗口')
    const a = await start(owner, { ...request('p1'), canvasTurnToken }) as { sessionId: string }
    const b = await start(owner, request('p2')) as { sessionId: string }
    try {
      await vi.waitFor(() => expect(finish.size).toBe(2))
      await handlers.get('oxlyc:agents:chatV2:cancel')!(owner, { sessionId: b.sessionId })
      expect(clients.get('p2')!.stopRun).toHaveBeenCalledOnce()
      expect(clients.get('p1')!.stopRun).not.toHaveBeenCalled()
    } finally { for (const resolve of finish.values()) resolve() }
    await vi.waitFor(() => expect(sent.find(item => item.payload.sessionId === a.sessionId && item.payload.event.type === 'result')?.payload.event.result).toMatchObject({ text: 'p1' }))
  })

  it('guides a configured canvas user to the missing Hermes runtime without sending a model request', async () => {
    const client = fakeClient(), directTextFallback = vi.fn()
    const createBotClient = vi.fn(async () => { throw new PortableRuntimeError('RUNTIME_DOWNLOAD_REQUIRED') })
    const selection = { vendorKey: 'selected-api', modelKey: 'selected-model' }
    canvasApi.resolve.mockResolvedValueOnce({ runtime: { provider: 'custom', model: selection.modelKey, apiKey: 'test-only-key' } })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient, directTextFallback,
      ensureCanvasProfile: () => 'canvas-test', resolveProjectRoot: () => null })
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, { prompt: '你好', projectId: 'p1', roleId: 'canvas-assistant',
      canvasId: 'board-one', canvasTextApi: selection, sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:first' })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    expect(createBotClient).toHaveBeenCalledWith('canvas-test')
    expect(sent.map(item => item.payload.event)).toEqual([
      { type: 'error', message: expect.stringMatching(/Hermes.*AI 运行环境.*稳定.*检查更新.*下载绿色版/) },
      { type: 'done', reason: 'error' },
    ])
    expect(JSON.stringify(sent)).not.toContain('RUNTIME_DOWNLOAD_REQUIRED')
    expect(client.startRun).not.toHaveBeenCalled()
    expect(directTextFallback).not.toHaveBeenCalled()
  })

  it('uses an independent native canvas profile and durable per-thread sessions without crew context', async () => {
    const client = fakeClient(), ensureRoleProfile = vi.fn(), ensureProjectAgents = vi.fn()
    const scope = { projectId: 'p1', canvasId: 'board-one' }
    client.startRun.mockImplementation(async request => {
      const chat = { ...scope, threadId: (request as { sessionKey: string }).sessionKey.split(':')[5] }
      await observeCanvasAssistantCall(chat, 'canvas.setPrompt', scopedCanvasParams(chat, 'canvas.setPrompt', { nodeId: 'actual-node', title: '新名称' }),
        async () => ({ changed: true }))
      return { runId: 'run_abc', status: 'started' }
    })
    const ensureCanvasProfile = vi.fn(() => 'canvas-test')
    const createBotClient = vi.fn(() => client as never)
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient, ensureRoleProfile, ensureProjectAgents,
      ensureCanvasProfile, resolveProjectRoot: () => 'C:\\Films\\Project A' })
    for (const thread of ['first', 'second']) {
      sent.length = 0
      await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
        prompt: '把节点改名', projectId: 'p1', roleId: 'canvas-assistant', canvasId: 'board-one',
        sessionKey: `oxlyc:workbench:p1:generation:canvas-assistant:${thread}`,
      })
      await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
      const activities = sent.flatMap(item => item.payload.event.type === 'canvas-activity' ? [item.payload.event.activity] : [])
      expect(activities).toEqual([expect.objectContaining({ status: 'running' }), expect.objectContaining({ status: 'done',
        references: [{ ...scope, kind: 'node', id: 'actual-node', label: '新名称' }] })])
    }
    for (const threadId of ['first', 'second']) expect(ensureCanvasProfile).toHaveBeenCalledWith({ ...scope, threadId }, expect.any(Object), 'directory')
    expect(createBotClient).toHaveBeenCalledWith('canvas-test')
    expect(ensureRoleProfile).not.toHaveBeenCalled(); expect(ensureProjectAgents).not.toHaveBeenCalled()
    const runs = client.startRun.mock.calls.map(call => call[0] as Record<string, unknown>)
    expect(runs[0].sessionKey).not.toBe(runs[1].sessionKey)
    expect(runs[0].sessionKey).toBe('oxlyc:workbench:p1:generation:canvas-assistant:first:canvas:board-one')
    expect(runs[0].conversationHistory).toBeUndefined(); expect(runs[0].kanbanBoard).toBeUndefined()
    expect(String(runs[0].instructions)).not.toContain('角色专属规则')
    expect(String(runs[0].instructions)).not.toContain('共享项目事实')
    for (const run of runs) {
      expect(String(run.instructions)).not.toContain('独占一个闭合的')
      expect(String(run.instructions)).toContain('oxlyc_canvas_directory')
      expect(String(run.instructions)).toContain('oxlyc_canvas_run')
      expect(String(run.instructions)).toContain('不输出 XML、DSML')
      expect(String(run.instructions)).toContain('问答模式禁止工具时不加载')
      expect(String(run.instructions)).not.toContain('一组一条 kind=video 草稿')
      expect(String(run.instructions)).not.toContain('## 确定参考依据')
    }
    expect(runs[0].workingDirectory).not.toBe('C:\\Films\\Project A')
  })

  it('keeps read-only Hermes writing instructions and their source context separate from edit and generation grants', async () => {
    const client = fakeClient()
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never,
      ensureCanvasProfile: () => 'canvas-test', resolveProjectRoot: () => null })
    const start = handlers.get('oxlyc:agents:chatV2:start')!
    const send = async (prompt: string, assetFeedback?: string, canvasToolMode = 'agent') => {
      sent.length = 0
      await start(ipcEvent, {
        sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:read-only', projectId: 'p1',
        roleId: 'canvas-assistant', canvasId: 'board-one', prompt, assetFeedback, canvasToolMode,
        systemPrompt: '用户要求修改现有文字时，直接用画布编辑工具完成。', canvasTurnContext: '本轮所选的节点和原词',
      })
      await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
      expect(sent.filter(item => item.payload.event.type === 'error')).toEqual([])
      return (client.startRun.mock.calls.at(-1)![0] as { instructions: string }).instructions
    }
    const request = '参考这个节点，只在聊天里写提示词'
    for (const mode of ['agent', 'refine']) {
      const text = await send(request, 'readOnly', mode)
      expect(text).toContain('本轮所选的节点和原词')
      expect(text).toContain('只在聊天中交付正文')
      expect(text).toContain('oxlyc_canvas_directory')
      expect(text).toContain('oxlyc_canvas_run')
      expect(text).not.toMatch(/直接用画布编辑工具|直接执行任务所需|oxlyc_generate|oxlyc_deliver_file|oxlyc_set_node_prompt|oxlyc_resolve_canvas_request/)
    }
    const chat = await send(request, 'readOnly', '')
    expect(chat).toContain('不调用工具')
    expect(chat).not.toMatch(/直接用画布编辑工具|oxlyc_/)
    const file = await send('参考选中的节点，导出 TXT 文件', 'readOnly')
    expect(file).toContain('oxlyc_deliver_file')
    expect(file).not.toContain('oxlyc_generate')
    for (const [feedback, prompt] of [
      ['prompt', '把刚才的提示词改一下，给我 MD 文件，不要写入资产库'],
      ['prompt', '不用保存到资产库，只要一份提示词文件'],
      ['cardDraft', '给我一份全剧资产库的提示词，保存为 Hunter.md'],
    ]) {
      const draft = await send(prompt, feedback)
      expect(draft).toContain('oxlyc_deliver_file')
      expect(draft).toContain('oxlyc_workspace')
      if (feedback === 'cardDraft') expect(draft).toContain('read_card')
      expect(draft).not.toMatch(/直接用画布编辑工具|直接执行任务所需|oxlyc_generate|oxlyc_process_video|update_card|本轮只在聊天中交付/)
    }
    const reply = await send('改一下提示词，不要生成文件', 'prompt')
    expect(reply).not.toMatch(/oxlyc_workspace|oxlyc_deliver_file|oxlyc_generate/)
    expect(await send('只要一份提示词文件', 'prompt', '')).not.toMatch(/oxlyc_/)
    const normalFile = await send('给我 MD 文件')
    expect(normalFile).toContain('oxlyc_deliver_file')
    expect(normalFile).toContain('不为此创建节点、写入资产库或暂存候选')
    const card = await send('把提示词保存到资产卡', 'cardWrite')
    expect(card).toContain('update_card')
    const edit = await send('把节点名称改为雪山')
    expect(edit).toContain('直接用画布编辑工具')
    expect(edit).toContain('直接执行任务所需')
    expect(edit).toContain('oxlyc_generate')
  })

  it('separates plain chat from prior and subsequent tool turns on the same visible thread', async () => {
    const client = fakeClient(), ensureCanvasProfile = vi.fn(() => 'canvas-test')
    const historyImport = vi.mocked(prepareCanvasThreadHistory)
    const sessionKey = 'oxlyc:workbench:p1:generation:canvas-assistant:standalone'
    const prompt = '只改这个提示词，这是一个单独的任务。A breathtaking masterpiece'
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never, ensureCanvasProfile })
    const start = handlers.get('oxlyc:agents:chatV2:start')!
    for (const independent of [false, true, true, false]) {
      sent.length = 0
      historyImport.mockClear()
      await start(ipcEvent, {
        sessionKey, projectId: 'p1', roleId: 'canvas-assistant', canvasId: 'board-one',
        prompt: independent ? prompt : '读取画布', assetFeedback: independent ? 'independent' : undefined,
        canvasToolMode: 'agent', canvasSelectionIds: ['wrong-node'],
        systemPrompt: '旧画布规则', canvasTurnContext: '上轮画布选区',
      })
      await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
      expect(sent.filter(item => item.payload.event.type === 'error')).toEqual([])
      const run = client.startRun.mock.calls.at(-1)![0] as { instructions: string; conversationHistory?: unknown }
      const key = sessionKey + (independent ? ':text:' : ':canvas:') + 'board-one'
      expect(run).toMatchObject({ sessionKey: key, sessionId: key, toolMode: independent ? 'disabled' : 'native' })
      expect(run.conversationHistory).toBeUndefined()
      expect(ensureCanvasProfile.mock.calls.at(-1)).toEqual([
        { projectId: 'p1', canvasId: 'board-one', threadId: 'standalone' }, expect.any(Object), independent ? 'plainChat' : 'directory',
      ])
      if (independent) {
        expect(historyImport).not.toHaveBeenCalled()
        expect(run).toMatchObject({ input: prompt })
        expect(run.instructions).toContain('独立任务')
        expect(run.instructions).not.toMatch(/oxlyc_|project_root|旧画布规则|上轮画布选区|wrong-node/)
      } else {
        expect(historyImport).toHaveBeenCalledWith(expect.any(String), expect.any(String), key)
      }
    }
  })

  it('sends a single asset preview with inline writing rules and no canvas tools or manuals', async () => {
    const client = fakeClient(), ensureCanvasProfile = vi.fn(() => 'canvas-test')
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never, ensureCanvasProfile })
    const threadId = 'drama-draft-11111111-1111-4111-8111-111111111111'
    const prompt = '本次写词规则：参考已经选定的夜景，交付一项提示词。'
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, { projectId: 'p1', canvasId: 'assets', prompt,
      roleId: 'canvas-assistant', sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:' + threadId })
    await vi.waitFor(() => expect(client.startRun).toHaveBeenCalled())
    expect(ensureCanvasProfile).toHaveBeenCalledWith({ projectId: 'p1', canvasId: 'assets', threadId }, expect.any(Object), 'preview')
    const [run] = client.startRun.mock.calls[0] as unknown as [{ input: string; instructions: string; toolMode: string }]
    expect(run).toMatchObject({ input: prompt, toolMode: 'disabled' })
    expect(run.instructions).toContain('readSkillFile')
    expect(run.instructions).not.toContain(canvasAssistantReplyGuidance)
    for (const name of ['oxlyc_scene_canvas', 'oxlyc_generate', 'oxlyc_canvas_directory', 'oxlyc_load_canvas_skill', 'oxlyc_ask_user']) {
      expect(run.instructions).not.toContain(name)
    }
  })

  it('delivers only the current installed Skill entry and scoped index on the user side of the canvas run', async () => {
    vi.stubEnv('OXLYC_SETTINGS_DIR', settingsRoot)
    const make = (name: string) => installNativeCanvasSkillPackage(describeNativeSkill([
      { relativePath: 'SKILL.md', bytes: Buffer.from('# ' + name + '\nRead references/colors.md') },
      { relativePath: 'references/colors.md', bytes: Buffer.from('Private palette ' + name) },
    ], name)).skill
    const first = make('old-package'), current = make('chosen-package')
    const client = fakeClient()
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never, ensureCanvasProfile: () => 'canvas-test' })
    const start = handlers.get('oxlyc:agents:chatV2:start')!
    const chat = { projectId: 'p1', roleId: 'canvas-assistant', canvasId: 'skills', prompt: '使用这个 Skill',
      sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:skills' }
    const send = async (choice: Record<string, unknown>) => {
      sent.length = 0
      await start(ipcEvent, { ...chat, canvasToolMode: 'agent', ...choice })
      await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
      expect(sent.filter(item => item.payload.event.type === 'error')).toEqual([])
      return client.startRun.mock.calls.at(-1)![0] as { instructions: string; input: { content: { text: string }[] }[] }
    }
    await send({ canvasSkillId: first.id })
    const request = await send({ canvasSkillId: current.id })
    expect(request.instructions).toContain(current.id)
    expect(request.instructions).toContain('本轮没有可读取的聊天附件')
    expect(request.instructions).not.toContain('Read references/colors.md')
    expect(request.input[0].content[0].text).toBe(chat.prompt)
    const page = JSON.parse(request.input[0].content[1].text.split('\n').at(-1)!)
    expect(page).toMatchObject({ name: current.id, resource: 'SKILL.md', complete: true, content: expect.stringContaining('chosen-package'),
      files: expect.arrayContaining(['SKILL.md', 'references/colors.md']) })
    expect(JSON.stringify(request)).not.toContain(first.id)
    expect(JSON.stringify(request)).not.toContain('Private palette')
    expect(JSON.stringify(request.input)).not.toContain('attachmentId')
    expect(sent.some(item => item.payload.event.type === 'canvas-activity' &&
      (item.payload.event.activity as {status: string}).status === 'done')).toBe(true)
    expect((await send({})).input).toBe(chat.prompt)
    expect((await send({ mode: 'chat', canvasSkillId: current.id })).input).toBe(chat.prompt)
    const standalone = await send({ assetFeedback: 'independent', canvasSkillId: current.id })
    expect(standalone).toMatchObject({ toolMode: 'native' })
    expect(standalone.input[0].content[1].text).toContain('chosen-package')
    expect(standalone.instructions).toContain(current.id)
    const readOnly = await send({ assetFeedback: 'readOnly', canvasSkillId: current.id })
    expect(readOnly.input[0].content[1].text).toContain('chosen-package')
    expect(readOnly.instructions).toContain(current.id)
    expect(readOnly.instructions).not.toContain('oxlyc_generate')
  })

  it.each(['complete', 'partial', 'skipped'])('writing Skill loads its own entry and referenced file on demand (activation=%s)', async activation => {
    vi.stubEnv('OXLYC_SETTINGS_DIR', settingsRoot)
    const source = '# Ink print\n' + '.'.repeat(15987) + '🎨\nRead references/palette.md for the palette.'
    const details = 'Only use the palette: peach 37.'
    const other = 'Instructions for another subject that should not be in context.'
    const skill = snapshotWritingSkill(describeNativeSkill([
      { relativePath: 'SKILL.md', bytes: Buffer.from(source) },
      { relativePath: 'references/palette.md', bytes: Buffer.from(details) },
      { relativePath: 'references/unrelated.md', bytes: Buffer.from(other) },
    ], 'ink-print'))
    const scope = { projectId: 'p1', canvasId: 'ink', threadId: 'ink' }
    const client = fakeClient()
    client.startRun.mockImplementation(async () => {
      if (activation !== 'skipped') {
        const read = (resource?: string, offset?: number) => loadCanvasCreativeSkill(scopedCanvasParams(scope, 'canvas.skill', { name: skill.id, resource, offset }))
        const entry = await read()
        expect(entry.nextOffset).toBe(15999)
        if (activation === 'complete') expect(entry.content + (await read('SKILL.md', entry.nextOffset)).content).toBe(source)
        expect(entry.content).not.toContain(details)
        expect((await read('references/palette.md')).content).toBe(details)
        await expect(read('../outside')).rejects.toThrow()
        expect(() => scopedCanvasParams(scope, 'canvas.skill', { name: 'scene-reference' })).toThrow()
        expect(() => scopedCanvasParams(scope, 'generate', {})).toThrow()
      }
      return { runId: 'run_abc', status: 'started' }
    })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never, ensureCanvasProfile: () => 'ink-test' })
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, {
      ...scope, prompt: 'Prepare the print.', roleId: 'canvas-assistant', canvasSkillId: skill.id,
      sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:ink',
    })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    const [request] = client.startRun.mock.calls[0] as unknown as [{ instructions: string }]
    expect(request.instructions.split(canvasAssistantReplyGuidance)).toHaveLength(2)
    expect(request.instructions).toContain(skill.id)
    expect(request.instructions).not.toContain('oxlyc_scene_canvas')
    for (const body of [source, details, other]) expect(JSON.stringify(request)).not.toContain(body)
    expect(sent.some(item => item.payload.event.type === 'result')).toBe(activation === 'complete')
    if (activation !== 'complete') expect(sent).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({
      event: expect.objectContaining({ type: 'error', message: expect.stringContaining('SKILL.md') }),
    }) }))
  })

  it('returns intermediate file requests through a real breakdown lease before delivering the completed segment', async () => {
    vi.stubEnv('OXLYC_SETTINGS_DIR', settingsRoot)
    const projectId = 'p1', relativePath = 'references/print.md'
    const skill = snapshotWritingSkill(describeNativeSkill([
      { relativePath: 'SKILL.md', bytes: Buffer.from('Consult references/print.md for the print.') },
      { relativePath, bytes: Buffer.from('PRINT-FAWN-293') },
      { relativePath: 'references/unrelated.md', bytes: Buffer.from('UNRELATED-945') },
    ], 'ink-print'))
    const read = vi.fn(async (id: string, boundId: string, file: string) => {
      expect(id).toBe(projectId)
      return readWritingSkillResource(boundId, file, { projectId, root: settingsRoot })
    })
    let url = 'file:///app?projectId=p1'
    const sender = Object.assign(new EventEmitter(), { id: 77, getURL: () => url })
    const token = beginDramaDraft(projectId, sender as never)
    try {
      vi.stubGlobal('window', { oxlycDesktop: { dramaAssets: { readWritingSkillFile: read } } })
      const client = fakeClient()
      const final = '{"assets":[{"name":"Scene","prompt":"PRINT-FAWN-293"}]}'
      const outputs = [JSON.stringify({ readSkillFile: relativePath }), final]
      client.streamRun.mockImplementation(async () => {
        url = 'file:///app?projectId=p2'
        sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url })
        return { object: 'hermes.run', runId: 'run_abc', status: 'completed', output: outputs.shift()!, usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } }
      })
      const createBotClient = vi.fn(() => client as never)
      registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient, resolveProjectRoot: () => settingsRoot })
      const result = await readWritingSkillFiles({ projectId, skill, task: 'Split the segment and write the scene.', signal: new AbortController().signal,
        send: async prompt => {
          const { sessionId } = await handlers.get('oxlyc:agents:chatV2:start')!({ sender }, {
            prompt, projectId, roleId: 'canvas-assistant', canvasSkillId: skill.id, canvasId: 'canvas',
            sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:drama-draft-11111111-1111-4111-8111-111111111111', draftToken: token,
          }) as { sessionId: string }
          const events = () => sent.filter(item => item.payload.sessionId === sessionId).map(item => item.payload.event)
          await vi.waitFor(() => expect(events().some(event => event.type === 'done')).toBe(true))
          const response = events().find(event => event.type === 'result')?.result as { text: string } | undefined
          if (!response) throw new Error(String(events().find(event => event.type === 'error')?.message))
          return response.text
        },
      })
      expect(result).toBe(final)
      expect(read.mock.calls.map(call => call[2])).toEqual(['SKILL.md', relativePath])
      const calls = client.startRun.mock.calls as unknown as Array<[{ input: string; instructions: string; toolMode: string }]>
      expect(calls).toHaveLength(2)
      expect(calls[0][0].instructions).toContain('readSkillFile')
      expect(calls[0][0].input).not.toContain('PRINT-FAWN-293')
      expect(calls[1][0].input).toContain('PRINT-FAWN-293')
      for (const [run] of calls) {
        expect(run.toolMode).toBe('disabled')
        expect(JSON.stringify(run)).not.toContain('UNRELATED-945')
      }
      expect(createBotClient).toHaveBeenCalledWith(expect.stringMatching(/^drama-/))
    } finally {
      endDramaDraft(projectId, sender.id, token)
      vi.unstubAllGlobals()
    }
  })

  it.each(['agent', 'refine', 'chat'] as const)('sends the canvas reply guidance and selected model in %s mode', async mode => {
    const client = fakeClient(), ensureCanvasProfile = vi.fn(() => 'canvas-test')
    const runtime = { apiKey: 'test-only-key', baseUrl: 'https://selected.example/v1', model: 'selected-model', provider: 'custom', apiType: 'openai-responses' }
    canvasApi.resolve.mockResolvedValueOnce({ runtime, reasoningEffort: 'high' })
    registerHermesAgentChatIpc({ createClient: () => client as never, createBotClient: () => client as never, ensureCanvasProfile })
    const selection = { vendorKey: 'selected-api', modelKey: 'selected-model', reasoningEffort: 'high' }
    await handlers.get('oxlyc:agents:chatV2:start')?.(ipcEvent, { prompt: '写提示词', projectId: 'p1', roleId: 'canvas-assistant', canvasId: 'board-one',
      ...(mode === 'chat' ? { mode: 'chat' } : { canvasToolMode: mode }),
      canvasTextApi: selection, sessionKey: 'oxlyc:workbench:p1:generation:canvas-assistant:first' })
    await vi.waitFor(() => expect(sent.some(item => item.payload.event.type === 'done')).toBe(true))
    expect(canvasApi.resolve).toHaveBeenCalledWith(selection)
    const [{ instructions }] = client.startRun.mock.calls[0] as unknown as [{ instructions: string }]
    expect(instructions.split(canvasAssistantReplyGuidance)).toHaveLength(2)
    expect(ensureCanvasProfile).toHaveBeenCalledWith({ projectId: 'p1', canvasId: 'board-one', threadId: 'first' }, runtime, 'directory')
    expect(client.startRun).toHaveBeenCalledWith(expect.objectContaining({ model: 'selected-model', reasoningEffort: 'high', provider: 'custom', apiType: 'openai-responses' }), expect.any(AbortSignal))
  })
});
