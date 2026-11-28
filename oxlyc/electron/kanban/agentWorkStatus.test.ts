import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  attachAgentDiagnostics,
  extractAgentDiagnosticEvents,
  kanbanDbMtimeMs,
  readAgentWorkStatus,
  readWorkerTokenUsage,
  summarizeAgentStatus,
  type KanbanTask,
} from "./agentWorkStatus";

function task(partial: Partial<KanbanTask> & { assignee: string; status: string }): KanbanTask {
  return {
    id: partial.id ?? "t-" + Math.random().toString(36).slice(2, 8),
    title: partial.title ?? "任务",
    started_at: partial.started_at ?? null,
    completed_at: partial.completed_at ?? null,
    created_at: partial.created_at ?? null,
    ...partial,
  };
}

describe("summarizeAgentStatus", () => {
  it("按 assignee 分组并标记正在工作（有 running 任务）", () => {
    const result = summarizeAgentStatus([
      task({ assignee: "director", status: "running", title: "拆分剧本", started_at: 100 }),
      task({ assignee: "cinematographer", status: "done", title: "机位建议", completed_at: 200 }),
    ]);
    expect(result).toHaveLength(2);

    const director = result.find((a) => a.assignee === "film-director");
    expect(director).toMatchObject({
      displayName: "导演",
      status: "working",
      runningTask: "拆分剧本",
      counts: { running: 1, blocked: 0, pending: 0, done: 0 },
    });

    const camera = result.find((a) => a.assignee === "cinematographer");
    expect(camera).toMatchObject({
      displayName: "摄影指导",
      status: "done",
      lastDoneTask: "机位建议",
      counts: { running: 0, blocked: 0, pending: 0, done: 1 },
    });
  });

  it("把工具包 assignee 别名归并到唯一的内置角色", () => {
    const result = summarizeAgentStatus([
      task({ assignee: "film-director", status: "running", title: "合成" }),
      task({ assignee: "production-designer", status: "done", title: "场景" }),
      task({ assignee: "art-director", status: "running", title: "置景" }),
    ]);
    expect(result.find((a) => a.assignee === "film-director")?.displayName).toBe("导演");
    const art = result.find((a) => a.assignee === "production-designer");
    expect(art?.displayName).toBe("美术");
    expect(art?.tasks).toHaveLength(2);
    expect(result.filter((a) => a.displayName === "美术")).toHaveLength(1);
  });

  it("无任务时返回空数组", () => {
    expect(summarizeAgentStatus([])).toEqual([]);
  });

  it("unknown assignee 显示原名", () => {
    const result = summarizeAgentStatus([task({ assignee: "custom-helper", status: "idle" })]);
    // 只有 done 才可能 idle；这里传 running 让它更明确
    const r = summarizeAgentStatus([task({ assignee: "custom-helper", status: "done" })]);
    expect(r[0].displayName).toBe("custom-helper");
    expect(result[0].assignee).toBe("custom-helper");
  });

  it("正在工作的排最前", () => {
    const result = summarizeAgentStatus([
      task({ assignee: "gaffer", status: "done" }),
      task({ assignee: "director", status: "running", title: "主任务" }),
    ]);
    expect(result[0].assignee).toBe("film-director");
  });

  it("blocked 是异常状态，不再冒充正在工作", () => {
    const result = summarizeAgentStatus([task({ assignee: "cinematographer", status: "blocked", title: "连接失败" })]);
    expect(result[0]).toMatchObject({ status: "blocked", counts: { running: 0, blocked: 1 } });
  });
});

describe("worker token usage", () => {
  it("distinguishes unreported usage from provider-reported zero", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-unknown-usage-"));
    const log = path.join(root, "task.log");
    expect(readWorkerTokenUsage(log).available).toBe(false);
    fs.writeFileSync(log, "API call #1: model=x in=0 out=0 total=0 latency=1s");
    expect(readWorkerTokenUsage(log).available).not.toBe(false);
  });
  it("sums provider-reported calls without estimating from text length", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-worker-usage-"));
    const log = path.join(root, "task.log");
    fs.writeFileSync(log, [
      "2026-08-22 18:00:00 INFO API call #1: model=x in=120 out=30 total=150 latency=1.0s",
      "2026-08-22 18:00:01 INFO arbitrary response_len=999999",
      "2026-08-22 18:00:02 INFO API call #2: model=x in=80 out=20 total=100 latency=0.5s",
    ].join("\n"));
    expect(readWorkerTokenUsage(log)).toEqual({ inputTokens: 200, outputTokens: 50, totalTokens: 250 });
  });

  it("已有根任务完成但仍有最终任务待执行时不显示导演完成", () => {
    const result = summarizeAgentStatus([
      task({ assignee: "film-director", status: "done", title: "根编排", completed_at: 100 }),
      task({ assignee: "film-director", status: "todo", title: "最终合成", created_at: 200 }),
    ]);
    expect(result[0]).toMatchObject({
      status: "working",
      runningTask: "最终合成",
      counts: { running: 0, blocked: 0, pending: 1, done: 1 },
    });
  });

  it("prefers the live board-local usage ledger while a worker is still running", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-worker-ledger-"));
    const log = path.join(root, "task.log");
    fs.writeFileSync(log, "no usage in terminal output");
    fs.writeFileSync(path.join(root, "task.usage.jsonl"), [
      JSON.stringify({ api_call: 1, input_tokens: 300, output_tokens: 40, total_tokens: 340 }),
      JSON.stringify({ api_call: 2, input_tokens: 120, output_tokens: 10, total_tokens: 130 }),
    ].join("\n"));
    expect(readWorkerTokenUsage(log)).toEqual({ inputTokens: 420, outputTokens: 50, totalTokens: 470 });
  });
});

describe("readAgentWorkStatus", () => {
  it("解析 CLI JSON 输出并返回各 Agent 状态", async () => {
    const runCli = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify([
        { id: "1", title: "拆剧本", assignee: "director", status: "running", started_at: 100, completed_at: null },
        { id: "2", title: "布光", assignee: "gaffer", status: "done", started_at: 50, completed_at: 200 },
      ]),
      stderr: "",
    }));
    const result = await readAgentWorkStatus({ runCli });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agents).toHaveLength(2);
    expect(result.agents.find((a) => a.assignee === "film-director")?.status).toBe("working");
  });

  it("CLI 失败时返回错误（不抛）", async () => {
    const runCli = vi.fn(async () => ({ code: 2, stdout: "", stderr: "boom" }));
    const result = await readAgentWorkStatus({ runCli });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("boom");
  });

  it("非 JSON 输出返回错误", async () => {
    const runCli = vi.fn(async () => ({ code: 0, stdout: "(no matching tasks)", stderr: "" }));
    const result = await readAgentWorkStatus({ runCli });
    expect(result.ok).toBe(false);
  });

  it("优先按 project_id 过滤，只有缺失时才回退 session_id", async () => {
    const runCli = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify([
        {
          id: "explicit-current",
          title: "显式当前项目",
          assignee: "gaffer",
          status: "done",
          project_id: "current",
          session_id: "oxlyc:role:old:gaffer:creation:active",
        },
        {
          id: "explicit-old",
          title: "显式旧项目",
          assignee: "cinematographer",
          status: "running",
          project_id: "old",
          session_id: "oxlyc:role:current:cinematographer:creation:active",
        },
        {
          id: "session-fallback",
          title: "会话回退",
          assignee: "production-designer",
          status: "done",
          session_id: "oxlyc:role:current:production-designer:creation:active",
        },
      ]),
      stderr: "",
    }));
    const result = await readAgentWorkStatus({ runCli, projectId: "current" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agents.map((agent) => agent.assignee).sort()).toEqual(["gaffer", "production-designer"]);
  });

  it("按自动返工正文里的 project_id 隔离无 session 的后台任务", async () => {
    const runCli = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify([
        {
          id: "current-rework",
          title: "当前项目返工",
          assignee: "film-director",
          status: "running",
          body: "oxlyc-rework/v1 round=1 source_task_id=t_a project_id=current",
        },
        {
          id: "old-rework",
          title: "火锅返工",
          assignee: "production-designer",
          status: "running",
          body: "oxlyc-rework/v1 round=1 source_task_id=t_b project_id=old-hotpot",
        },
      ]),
      stderr: "",
    }));
    const result = await readAgentWorkStatus({ runCli, projectId: "current" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agents.map((agent) => agent.assignee)).toEqual(["film-director"]);
  });

  it("mtime follows the selected board DB, WAL, and selector", () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-agent-board-"));
    try {
      const root = path.join(homeDir, ".hermes");
      const board = path.join(root, "kanban", "boards", "crew");
      fs.mkdirSync(board, { recursive: true });
      fs.writeFileSync(path.join(board, "board.json"), "{}");
      fs.writeFileSync(path.join(board, "kanban.db"), "db");
      fs.writeFileSync(path.join(board, "kanban.db-wal"), "wal");
      fs.writeFileSync(path.join(root, "kanban", "current"), "crew\n");
      expect(kanbanDbMtimeMs({ homeDir, env: { HERMES_KANBAN_HOME: root } })).toBeGreaterThan(0);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });
});

describe("extractAgentDiagnosticEvents", () => {
  it("explains connection retries and exhaustion without exposing request details", () => {
    const events = extractAgentDiagnosticEvents([
      "2026-09-09 21:57:01,000 WARNING agent: Retrying API call in 2s (attempt 1/3) APIConnectionError: Connection error",
      "2026-09-09 21:57:47,000 ERROR agent: API call failed after 3 retries: Connection error",
    ]);
    expect(events[0].summary).toContain("尝试 1/3");
    expect(events[1].summary).toBe("模型连接中断；重试 3 次后仍失败，本轮已停止，任务尚未完成。");
  });
  it("extracts timestamped task, model, tool, reply and error events without prompt contents", () => {
    const events = extractAgentDiagnosticEvents([
      "2026-08-17 01:02:03,001 INFO agent.turn_context: conversation turn: msg='secret prompt'",
      "2026-08-17 01:02:04,001 INFO agent.conversation_loop: API call #1: model=x in=27152 out=1390 total=28542 latency=1.2s",
      "2026-08-17 01:02:05,001 INFO agent.tool_executor: tool kanban_complete completed (0.01s)",
      "2026-08-17 01:02:06,001 INFO agent.conversation_loop: Turn ended: reason=text_response response_len=4",
      "2026-08-17 01:02:07,001 ERROR agent: provider failed",
    ]);

    expect(events.map((event) => event.kind)).toEqual(["activity", "thinking", "tool", "reply", "error"]);
    expect(events[0].summary).toBe("收到新任务或消息");
    expect(events[1].summary).toBe("第 1 次模型调用完成（1.2s） · Token：输入 27,152 / 输出 1,390 / 总计 28,542");
    expect(events.some((event) => event.summary.includes("secret prompt"))).toBe(false);
    expect(events.every((event) => Number.isFinite(event.at))).toBe(true);
  });

  it("按当前项目过滤任务，避免新项目显示旧项目角色在工作", async () => {
    const runCli = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify([
        {
          id: "old",
          title: "旧任务",
          assignee: "cinematographer",
          status: "running",
          session_id: "oxlyc:role:old-project:film-director:creation:active",
        },
        {
          id: "new",
          title: "当前任务",
          assignee: "gaffer",
          status: "done",
          session_id: "oxlyc:role:new-project:film-director:creation:active",
        },
      ]),
      stderr: "",
    }));
    const result = await readAgentWorkStatus({ runCli, projectId: "new-project" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agents.map((agent) => agent.assignee)).toEqual(["gaffer"]);
  });

  it("保留派工正文、真实回执和来源 session 供角色聊天投影", async () => {
    const runCli = vi.fn(async () => ({
      code: 0,
      stdout: JSON.stringify([
        {
          id: "1",
          title: "美术方案",
          body: "请做场景",
          assignee: "production-designer",
          status: "done",
          created_by: "film-director",
          result: "production-design-handoff/v1",
          session_id: "oxlyc:role:p1:director:creation:active",
        },
      ]),
      stderr: "",
    }));
    const result = await readAgentWorkStatus({ runCli });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agents[0].tasks[0]).toMatchObject({
      body: "请做场景",
      createdBy: "film-director",
      result: "production-design-handoff/v1",
      sessionId: "oxlyc:role:p1:director:creation:active",
    });
  });
});

describe("attachAgentDiagnostics", () => {
  beforeEach(() => vi.stubEnv("HERMES_HOME", ""));
  afterEach(() => vi.unstubAllEnvs());

  it('checks program assembly availability without requiring a model profile', () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-program-status-'));
    vi.stubEnv('HERMES_HOME', path.join(homeDir, '.hermes'));
    try {
      const agents = summarizeAgentStatus([task({ assignee: 'oxlyc-program-assembly', status: 'done' })]);
      expect(attachAgentDiagnostics(agents, { homeDir })[0].connectivity).toBe('offline');
      const plugin = path.join(homeDir, '.hermes', 'profiles', 'film-director', 'plugins', 'oxlyc-project-board');
      fs.mkdirSync(plugin, { recursive: true });
      fs.writeFileSync(path.join(plugin, 'crew_program_runner.py'), '# fixture');
      expect(attachAgentDiagnostics(agents, { homeDir })[0]).toMatchObject({ connectivity: 'online', status: 'done', outcome: 'done' });
      expect(fs.existsSync(path.join(homeDir, '.hermes', 'profiles', 'oxlyc-program-assembly'))).toBe(false);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("shows a connection failure even when the board still says running", () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-agent-failure-"));
    vi.stubEnv('HERMES_HOME', path.join(homeDir, '.hermes'));
    try {
      const logs = path.join(homeDir, ".hermes", "profiles", "gaffer", "logs");
      fs.mkdirSync(logs, { recursive: true });
      fs.writeFileSync(path.join(logs, "agent.log"), "2026-09-09 21:57:47,000 ERROR agent: API call failed after 3 retries: Connection error\n");
      const [agent] = attachAgentDiagnostics([{
        assignee: "gaffer", displayName: "表演指导", status: "working",
        counts: { running: 1, blocked: 0, pending: 0, done: 0 }, tasks: [],
      }], { homeDir });
      expect(agent.status).toBe("working");
      expect(agent.diagnostic?.phase).toBe("error");
      expect(agent.diagnostic?.latestActivity).toContain("本轮已停止");
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });
  it("does not keep showing a historical provider error after a later successful reply", () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-agent-diagnostic-"));
    vi.stubEnv('HERMES_HOME', path.join(homeDir, '.hermes'));
    try {
      const logs = path.join(homeDir, ".hermes", "profiles", "gaffer", "logs");
      fs.mkdirSync(logs, { recursive: true });
      fs.writeFileSync(path.join(logs, "errors.log"), "2026-08-20 13:17:41,771 ERROR agent: HTTP 404\n");
      fs.writeFileSync(
        path.join(logs, "agent.log"),
        "2026-08-20 13:20:40,000 INFO agent.conversation_loop: Turn ended: reason=text_response response_len=20\n",
      );
      const [agent] = attachAgentDiagnostics(
        [
          {
            assignee: "gaffer",
            displayName: "表演指导",
            status: "done",
            counts: { running: 0, blocked: 0, pending: 0, done: 1 },
            tasks: [],
          },
        ],
        { homeDir },
      );
      expect(agent.diagnostic?.lastError).toBeUndefined();
      expect(agent.diagnostic?.lastErrorAt).toBeUndefined();
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });
});
