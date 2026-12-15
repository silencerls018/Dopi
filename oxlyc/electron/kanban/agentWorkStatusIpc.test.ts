import { beforeAll, describe, expect, it, vi } from "vitest";

import type { AgentWorkStatus } from "./agentWorkStatus";
import type { ProjectBoardContext } from "./projectBoard";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

describe("mergeA2aAgentStatus", () => {
  it("excludes unscoped, earlier and other-project clarifications from role details", async () => {
    const { projectClarifications } = await import("./agentWorkStatusIpc");
    const row = { id: "q", kind: "a2a-request" as const, peer: "gaffer", taskId: "t", at: 123,
      sourceSessionId: "oxlyc:role:film:gaffer:creation:s", content: "Location?" };
    const events = [row, { ...row, at: 120 }, { ...row, sourceSessionId: "oxlyc:role:film2:gaffer:creation:s" },
      { ...row, sourceSessionId: "unknown" }];
    expect(projectClarifications(events, "film", 120000)).toEqual([row]);
    expect(projectClarifications(events, "", 0)).toEqual([]);
  });

  let mergeA2aAgentStatus: typeof import("./agentWorkStatusIpc").mergeA2aAgentStatus;

  beforeAll(async () => {
    ({ mergeA2aAgentStatus } = await import("./agentWorkStatusIpc"));
  });

  it("把 A2A 请求与回复只显示为澄清时间线，不改变 Kanban 工作状态", () => {
    const request = {
      id: "task-1:a2a-request",
      taskId: "task-1",
      kind: "a2a-request" as const,
      peer: "production-designer",
      sourceSessionId: "session-1",
      content: "请设计场景",
      at: 100,
    };
    const requestOnly = mergeA2aAgentStatus([], [request]);
    expect(requestOnly).toMatchObject([{
      assignee: "production-designer",
      displayName: "美术",
      status: "idle",
      counts: { running: 0, blocked: 0, pending: 0, done: 0 },
      diagnostic: { phase: "idle", events: [{ summary: "A2A 澄清请求：请设计场景" }] },
    }]);

    const withReply = mergeA2aAgentStatus([], [request, {
      ...request,
      id: "task-1:a2a-reply",
      kind: "a2a-reply" as const,
      content: "完成",
      at: 101,
    }]);
    expect(withReply[0]).toMatchObject({
      status: "idle",
      outcome: "none",
      counts: { running: 0, blocked: 0, pending: 0, done: 0 },
      diagnostic: {
        events: [
          { summary: "A2A 澄清请求：请设计场景" },
          { summary: "A2A 澄清回复：完成" },
        ],
      },
    });
  });

  it("保留角色已有 Kanban 状态与计数", () => {
    const agents = [{
      assignee: "gaffer",
      displayName: "灯光师",
      status: "working" as const,
      runningTask: "设计光线",
      counts: { running: 1, blocked: 0, pending: 2, done: 3 },
      tasks: [],
      diagnostic: { phase: "running" as const, events: [] },
    }];
    const merged = mergeA2aAgentStatus(agents, [{
      id: "clarify-1",
      taskId: "task-light",
      kind: "a2a-request",
      peer: "gaffer",
      sourceSessionId: "session-1",
      content: "主光是否来自窗外？",
      at: 200,
    }]);
    expect(merged[0]).toMatchObject({
      status: "working",
      runningTask: "设计光线",
      counts: { running: 1, blocked: 0, pending: 2, done: 3 },
      diagnostic: { phase: "running" },
    });
  });
});

describe("aggregateBoardAgents", () => {
  let aggregateBoardAgents: typeof import("./agentWorkStatusIpc").aggregateBoardAgents;

  beforeAll(async () => {
    ({ aggregateBoardAgents } = await import("./agentWorkStatusIpc"));
  });

  const board = (projectId: string): ProjectBoardContext => ({
    boardId: `board-${projectId}`,
    projectId,
    projectName: projectId,
    databasePath: `C:/missing/${projectId}/kanban.db`,
    boardRoot: `C:/missing/${projectId}`,
    workerLogsRoot: `C:/missing/${projectId}/logs`,
  });

  const agent = (
    status: "running" | "blocked" | "done" | "pending",
    projectId: string,
    updatedAt: number,
  ): AgentWorkStatus => ({
    assignee: "film-director",
    displayName: "导演",
    status: status === "running" ? "working" : status === "blocked" ? "blocked" : status === "done" ? "done" : "idle",
    counts: {
      running: status === "running" ? 1 : 0,
      blocked: status === "blocked" ? 1 : 0,
      pending: status === "pending" ? 1 : 0,
      done: status === "done" ? 1 : 0,
    },
    tasks: [{ id: `${projectId}-${status}`, title: `${projectId}-${status}`, status, projectId, updatedAt }],
    connectivity: "online",
  });

  it("does not carry another project's completed work into a new project's idle state", () => {
    const result = aggregateBoardAgents([
      { board: board("old-project"), agents: [agent("done", "old-project", 10)] },
    ], "new-project");

    expect(result).toMatchObject([{
      assignee: "film-director",
      status: "idle",
      counts: { running: 0, blocked: 0, pending: 0, done: 0 },
      tasks: [],
      projectScope: "current",
      outcome: "none",
    }]);
  });

  it("keeps completed work visible inside its own project", () => {
    const result = aggregateBoardAgents([
      { board: board("current-project"), agents: [agent("done", "current-project", 10)] },
    ], "current-project");

    expect(result[0]).toMatchObject({
      status: "done",
      counts: { done: 1 },
      projectScope: "current",
      activeProjectId: "current-project",
      outcome: "done",
    });
  });

  it("shows only live work from another project and labels its scope", () => {
    const result = aggregateBoardAgents([
      { board: board("old-project"), agents: [agent("done", "old-project", 10)] },
      { board: board("busy-project"), agents: [agent("running", "busy-project", 20)] },
    ], "new-project");

    expect(result[0]).toMatchObject({
      status: "working",
      counts: { running: 1, blocked: 0, pending: 0, done: 0 },
      projectScope: "other",
      activeProjectId: "busy-project",
      tasks: [{ status: "running", projectId: "busy-project" }],
    });
  });
});
