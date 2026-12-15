import { sourceText } from '../i18n/uiText'
// 看板 Agent 工作状态 IPC：把主进程读到的看板状态暴露给渲染层横幅。
import { ipcMain } from "electron";
import { registerDesktopBoardApi } from "./desktopBoardApi";
import fs from "node:fs";
import path from "node:path";

import {
  readAgentWorkStatus,
  readWorkerTokenUsage,
  runHermesCli,
  kanbanDbMtimeMs,
  type AgentWorkEvent,
  type AgentWorkStatus,
  type AgentWorkStatusOptions,
  type AgentWorkStatusResult,
} from "./agentWorkStatus";
import {
  listProjectBoards,
  projectBoardMtimeMs,
  type ProjectBoardContext,
} from "./projectBoard";
import { hermesRoot } from "../ai/hermes/hermesHome";
import { attachCrewTaskDiagnostics } from './crewTaskDiagnostics';
import { getActiveAgentWorkRevision, listActiveAgentWork, stopActiveAgentWork } from "../ai/hermes/agentChatIpc";
import { a2aActivityMtimeMs, readA2aActivity } from "./a2aActivity";
import { stopKanbanWorker } from "./stopWorker";
import type { PromptExportStatusSnapshot } from "./promptExportLedgerTypes";
import {
  summarizeCrewRunUsage,
  type CrewRunUsageHistory,
} from "./agentRunUsage";
import { AGENT_STATUS_SNAPSHOT } from "./agentStatusSnapshot";
import { projectTaskResetAt } from '../projects/projectTaskReset';
import { getDesktopBotWorkRevision, listDesktopBotSessionWork, stopDesktopBotWork } from '../bots/desktopBotWorkState';
import { readDesktopBotStatus } from '../bots/desktopBotBackground';
import { withDesktopBotUsage, type DesktopBotUsage } from '../bots/desktopBotUsage';
import { mergeDesktopBotBannerStatus } from '../bots/desktopBotBannerStatus';
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager';

export type AgentWorkStatusIpcOptions = AgentWorkStatusOptions & {
  readPromptExportStatus?: (projectId?: string) => PromptExportStatusSnapshot;
  readPromptExportMtime?: () => number;
};

type AgentWorkStatusPayload = AgentWorkStatusResult & {
  promptExports?: PromptExportStatusSnapshot["tasks"];
  runUsage?: CrewRunUsageHistory;
  botUsage?: DesktopBotUsage;
  warning?: string;
};

/**
 * 主进程侧缓存：看板数据库 mtime 没变就复用上次结果，避免每 8 秒 spawn 一次 Hermes Python。
 * BOT 数据单独读取，直接对话和派工不一定会改变看板数据库。
 */
let cachedMtime = -1;
let cachedProjectId = "";
let cachedResult: AgentWorkStatusPayload | null = null;
const pendingStatuses = new Map<string, Promise<AgentWorkStatusPayload>>();
let cacheRevision = 0;

export function invalidateAgentWorkStatusCache(): void {
  cacheRevision += 1;
  cachedMtime = -1;
  cachedResult = null;
  pendingStatuses.clear();
}

const A2A_PEER_ALIAS: Record<string, string> = {
  director: "film-director",
  "art-director": "production-designer",
};

const A2A_PEER_DISPLAY: Record<string, string> = {
  "film-director": "导演",
  cinematographer: "摄影师",
  gaffer: "灯光师",
  "production-designer": "美术",
  screenwriter: "编剧",
  "storyboard-artist": "分镜师",
};

export function projectClarifications(events: Awaited<ReturnType<typeof readA2aActivity>>, projectId: string, resetAt: number) {
  if (!projectId) return [];
  return events.filter(event => event.sourceSessionId?.startsWith(`oxlyc:role:${projectId}:`)
    && (event.at < 1_000_000_000_000 ? event.at * 1000 : event.at) > resetAt);
}

/** A2A 只是澄清通信时间线，不改变 Kanban 的工作状态或任务计数。 */
export function mergeA2aAgentStatus(
  agents: AgentWorkStatus[],
  events: Awaited<ReturnType<typeof readA2aActivity>>,
): AgentWorkStatus[] {
  const activityByPeer = new Map<string, typeof events>();
  for (const event of events) {
    const sourceRole = event.sourceSessionId.match(/^oxlyc:role:[^:]+:([^:]+):/)?.[1];
    const participants = new Set([
      A2A_PEER_ALIAS[event.peer] ?? event.peer,
      sourceRole ? (A2A_PEER_ALIAS[sourceRole] ?? sourceRole) : "",
    ].filter(Boolean));
    for (const peer of participants) {
      const list = activityByPeer.get(peer) ?? [];
      list.push(event);
      activityByPeer.set(peer, list);
    }
  }
  const merged = agents.map((agent) => ({
    ...agent,
    diagnostic: agent.diagnostic ? { ...agent.diagnostic, events: [...(agent.diagnostic.events ?? [])] } : undefined,
  }));
  for (const [peer, activity] of activityByPeer) {
    const timeline: AgentWorkEvent[] = activity.map((event) => ({
      id: event.id,
      at: event.at,
      kind: "activity",
      summary: `${event.kind === "a2a-request" ? "A2A 澄清请求" : "A2A 澄清回复"}：${event.content.slice(0, 120)}`,
    }));
    const existing = merged.find((agent) => agent.assignee === peer);
    if (existing) {
      const latest = activity.reduce((max, event) => Math.max(max, event.at), 0);
      const latestEvent = [...activity].sort((a, b) => b.at - a.at)[0];
      const eventProjectId = latestEvent?.sourceSessionId.match(/^oxlyc:role:([^:]+):/)?.[1];
      existing.diagnostic = {
        ...(existing.diagnostic ?? { phase: "idle" }),
        events: [...(existing.diagnostic?.events ?? []), ...timeline].sort((a, b) => a.at - b.at),
      };
      if (existing.status !== "working" && Date.now() - latest < 120_000) existing.activity = "a2a";
      if (existing.status !== "working" && eventProjectId) {
        existing.activeProjectId = eventProjectId;
        existing.projectScope = "current";
      }
    } else {
      merged.push({
        assignee: peer,
        displayName: A2A_PEER_DISPLAY[peer] ?? peer,
        status: "idle",
        counts: { running: 0, blocked: 0, pending: 0, done: 0 },
        tasks: [],
        activity: Date.now() - Math.max(...activity.map((event) => event.at)) < 120_000 ? "a2a" : "idle",
        outcome: "none",
        connectivity: "online",
        diagnostic: { phase: "idle", events: timeline },
      });
    }
  }
  const rank = { working: 0, blocked: 1, done: 2, idle: 3 } as const;
  return merged.sort((a, b) => rank[a.status] - rank[b.status] || a.displayName.localeCompare(b.displayName, "zh-CN"));
}

const usageTotals = new Map<string, number>();

function legacyBoard(options: AgentWorkStatusOptions): ProjectBoardContext | null {
  const root = hermesRoot(options.homeDir);
  const databasePath = path.join(root, "kanban.db");
  if (!fs.existsSync(databasePath)) return null;
  return {
    boardId: "default",
    projectId: "",
    projectName: "旧版共享看板",
    databasePath,
    boardRoot: root,
    workerLogsRoot: path.join(root, "kanban", "logs"),
  };
}

export function aggregateBoardAgents(
  boardAgents: Array<{ board: ProjectBoardContext; agents: AgentWorkStatus[] }>,
  currentProjectId: string,
): AgentWorkStatus[] {
  const byAssignee = new Map<string, AgentWorkStatus[]>();
  for (const { board, agents: sourceAgents } of boardAgents) {
    const agents = attachCrewTaskDiagnostics(sourceAgents, board.boardRoot);
    for (const agent of agents) {
      const tasks = agent.tasks.map((task) => {
        const projectId = task.projectId || board.projectId;
        const usage = readWorkerTokenUsage(path.join(board.workerLogsRoot, `${task.id}.log`));
        const usageKey = `${board.boardId}:${task.id}`;
        const previous = usageTotals.get(usageKey) ?? usage.totalTokens;
        usageTotals.set(usageKey, usage.totalTokens);
        return {
          ...task,
          projectId,
          projectName: projectId === board.projectId && board.projectName ? board.projectName : projectId,
          boardId: board.boardId,
          usage: { ...usage, deltaTokens: Math.max(0, usage.totalTokens - previous) },
        };
      });
      const list = byAssignee.get(agent.assignee) ?? [];
      list.push({ ...agent, tasks, boardId: board.boardId });
      byAssignee.set(agent.assignee, list);
    }
  }

  const merged: AgentWorkStatus[] = [];
  for (const [assignee, entries] of byAssignee) {
    const allTasks = entries.flatMap((entry) => entry.tasks)
      .sort((a, b) => (b.updatedAt ?? b.startedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.startedAt ?? a.createdAt ?? 0));
    const currentTasks = allTasks.filter((task) => task.projectId === currentProjectId);
    const currentRunning = currentTasks.filter((task) => task.status === "running");
    const otherRunning = allTasks.filter((task) => task.projectId !== currentProjectId && task.status === "running");
    // 当前项目的历史状态只由当前项目自己的任务决定。其他项目只有仍在运行的
    // 工作值得出现在横幅中；其 done/blocked/pending 历史不能污染新项目的空态。
    const tasks = currentRunning.length > 0
      ? currentTasks
      : otherRunning.length > 0
        ? otherRunning
        : currentTasks;
    const running = tasks.filter((task) => task.status === "running");
    const blocked = tasks.filter((task) => task.status === "blocked");
    const done = tasks.filter((task) => task.status === "done" || task.status === "archived");
    const primary = running[0] ?? blocked[0] ?? done[0] ?? tasks[0];
    const visibleBoardIds = new Set(tasks.map((task) => task.boardId).filter(Boolean));
    const scopedEntries = entries.filter((entry) => entry.boardId && visibleBoardIds.has(entry.boardId));
    const diagnostics = scopedEntries.flatMap((entry) => entry.diagnostic?.events ?? [])
      .filter((event, index, all) => all.findIndex((candidate) => candidate.id === event.id) === index)
      .sort((a, b) => a.at - b.at)
      .slice(-30);
    const lastErrorEntry = scopedEntries
      .filter((entry) => entry.diagnostic?.lastError)
      .sort((a, b) => (b.diagnostic?.lastErrorAt ?? 0) - (a.diagnostic?.lastErrorAt ?? 0))[0];
    const activeUsageTasks = running;
    const inputTokens = activeUsageTasks.reduce((sum, task) => sum + (task.usage?.inputTokens ?? 0), 0);
    const outputTokens = activeUsageTasks.reduce((sum, task) => sum + (task.usage?.outputTokens ?? 0), 0);
    const deltaTokens = activeUsageTasks.reduce((sum, task) => sum + (task.usage?.deltaTokens ?? 0), 0);
    const status: AgentWorkStatus["status"] = running.length ? "working" : blocked.length ? "blocked" : done.length ? "done" : "idle";
    merged.push({
      assignee,
      displayName: entries[0]?.displayName ?? assignee,
      status,
      runningTask: primary?.title,
      lastDoneTask: done[0]?.title,
      counts: {
        running: running.length,
        blocked: blocked.length,
        pending: tasks.filter((task) => !["running", "blocked", "done", "archived"].includes(task.status)).length,
        done: done.length,
      },
      tasks: tasks.slice(0, 20),
      connectivity: entries.some((entry) => entry.connectivity === "online") ? "online" : "offline",
      activity: running.length ? "kanban" : "idle",
      outcome: lastErrorEntry ? "error" : status === "done" ? "done" : "none",
      projectScope: primary?.projectId && primary.projectId !== currentProjectId ? "other" : "current",
      activeProjectId: primary?.projectId,
      activeProjectName: primary?.projectName,
      boardId: primary?.boardId,
      usage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, deltaTokens },
      diagnostic: {
        phase: lastErrorEntry ? "error" : status === "working" ? (scopedEntries.find((entry) => entry.status === "working")?.diagnostic?.phase ?? "running")
          : tasks.some(task => task.waitingReason) ? 'waiting' : status,
        latestActivity: scopedEntries.find((entry) => entry.diagnostic?.latestActivity)?.diagnostic?.latestActivity,
        latestActivityAt: Math.max(0, ...scopedEntries.map((entry) => entry.diagnostic?.latestActivityAt ?? 0)) || undefined,
        lastError: lastErrorEntry?.diagnostic?.lastError,
        lastErrorAt: lastErrorEntry?.diagnostic?.lastErrorAt,
        events: diagnostics,
      },
    });
  }
  return merged;
}

async function readAllProjectAgentStatus(
  options: AgentWorkStatusOptions,
  currentProjectId: string,
): Promise<{ agents: AgentWorkStatus[]; dbMtimeMs: number; warnings: string[] }> {
  const boards = listProjectBoards({ homeDir: options.homeDir });
  const legacy = legacyBoard(options);
  if (legacy) boards.push(legacy);
  // Launch one read-only Python snapshot for all boards. Spawning one process per
  // board blocks Chromium's main thread on Windows as the project count grows.
  let snapshots: Array<{ tasks?: unknown[]; error?: string }> | null = null;
  if (boards.length > 1 && !options.runCli) {
    const batch = await runHermesCli(
      ["-X", "utf8", "-c", AGENT_STATUS_SNAPSHOT, ...boards.map((board) => board.databasePath)],
      { env: options.env, homeDir: options.homeDir, timeoutMs: options.timeoutMs },
    );
    if (batch.code === 0) {
      try {
        const parsed: unknown = JSON.parse(batch.stdout);
        if (Array.isArray(parsed) && parsed.length === boards.length) {
          snapshots = parsed as Array<{ tasks?: unknown[]; error?: string }>;
        }
      } catch { /* report the invalid batch to every affected board */ }
    }
    snapshots ??= boards.map(() => ({ error: batch.stderr || "Invalid board snapshot response" }));
  }
  const scans = await Promise.all(boards.map(async (board, boardIndex) => {
    const snapshot = snapshots?.[boardIndex];
    const result = await readAgentWorkStatus({
      ...options,
      projectId: undefined,
      env: { ...(options.env ?? process.env), HERMES_KANBAN_DB: board.databasePath },
      ...(snapshots ? { runCli: async () => snapshot?.tasks
        ? { code: 0, stdout: JSON.stringify(snapshot.tasks), stderr: "" }
        : { code: -1, stdout: "", stderr: snapshot?.error ?? "Board snapshot unavailable" } } : {}),
    });
    return { board, result };
  }));
  const agents = aggregateBoardAgents(
      scans.filter((scan): scan is typeof scan & { result: Extract<typeof scan.result, { ok: true }> } => scan.result.ok)
        .map((scan) => ({ board: scan.board, agents: scan.result.agents })),
      currentProjectId,
    );
  const roster = ["film-director", "screenwriter", "cinematographer", "gaffer", "production-designer", "storyboard-artist"];
  for (const assignee of roster) {
    if (agents.some((agent) => agent.assignee === assignee)) continue;
    agents.push({
      assignee,
      displayName: A2A_PEER_DISPLAY[assignee] ?? assignee,
      status: "idle",
      counts: { running: 0, blocked: 0, pending: 0, done: 0 },
      tasks: [],
    });
  }
  return {
    // readAgentWorkStatus 已为真正有任务的 board 附加诊断。不要在聚合后再按
    // Profile 全局日志补一次，否则旧项目的回复/错误会让新项目从 idle 变成 done/error。
    agents,
    dbMtimeMs: Math.max(-1, ...scans.map((scan) => scan.result.ok ? scan.result.dbMtimeMs : -1)),
    warnings: scans.filter((scan) => !scan.result.ok).map((scan) => scan.result.ok ? "" : scan.result.error),
  };
}

/** 注册 `oxlyc:kanban:agent-status` handler：返回各 Agent 工作状态（横幅轮询用）。 */
export function registerAgentWorkStatusIpc(options: AgentWorkStatusIpcOptions = {}): void {
  registerDesktopBoardApi();
  ipcMain.handle("oxlyc:kanban:agent-status", async (_event, projectIdValue?: string) => {
    const projectId = typeof projectIdValue === "string" ? projectIdValue.trim() : "";
    const pending = pendingStatuses.get(projectId);
    if (pending) return pending;
    const revision = cacheRevision;
    const statusPromise = (async (): Promise<AgentWorkStatusPayload> => {
    const native = projectId ? await readDesktopBotStatus(projectId, projectTaskResetAt(projectId, options.homeDir)) : { sessions: [] };
    const withBots = (agents: AgentWorkStatus[]) => {
      // A reset can finish during a board scan. Read its marker once at publication,
      // rather than doing a synchronous file read per conversation or dispatch.
      const cutoff = projectTaskResetAt(projectId, options.homeDir);
      const sessions = [...listDesktopBotSessionWork(), ...native.sessions]
        .filter(row => row.projectId !== projectId || row.updatedAt > cutoff);
      return withDesktopBotUsage(mergeDesktopBotBannerStatus(agents, projectId, sessions), native.usage);
    };
    const kanbanMtime = Math.max(
      kanbanDbMtimeMs({ homeDir: options.homeDir, env: options.env }),
      projectBoardMtimeMs({ homeDir: options.homeDir }),
    );
    const a2aMtime = a2aActivityMtimeMs(options.homeDir);
    const promptExportMtime = (options.readPromptExportMtime?.() ?? -1);
    // Model retries update logs without touching the task database. Include log changes in cache invalidation.
    const profilesRoot = path.join(hermesRoot(options.homeDir), "profiles");
    let logMtime = 0;
    try {
      for (const profile of fs.readdirSync(profilesRoot, { withFileTypes: true })) {
        if (!profile.isDirectory()) continue;
        for (const name of ["agent.log", "errors.log"]) {
          try { logMtime = Math.max(logMtime, fs.statSync(path.join(profilesRoot, profile.name, "logs", name)).mtimeMs); } catch { /* not started */ }
        }
      }
    } catch { /* profiles unavailable */ }
    const resetAt = projectTaskResetAt(projectId, options.homeDir);
    const mtime = Math.max(kanbanMtime, a2aMtime, promptExportMtime, logMtime, resetAt) + getActiveAgentWorkRevision();
    // 数据库没变且已有缓存 → 直接复用。
    if (cachedMtime === mtime && cachedProjectId === projectId && cachedResult) {
      return cachedResult.ok
        ? {
            ...cachedResult,
            agents: withBots(cachedResult.agents),
            botUsage: native.usage,
            fetchedAt: Date.now(),
          }
        : cachedResult;
    }
    const [boardStatus, a2aEvents] = await Promise.all([
      readAllProjectAgentStatus(options, projectId),
      readA2aActivity({ homeDir: options.homeDir }),
    ]);
    const projectA2aEvents = projectClarifications(a2aEvents, projectId, resetAt);
    const promptExports = (options.readPromptExportStatus?.(projectId || undefined).tasks ?? []);
    // 失败时返回一个稳定的"空态"，让横幅显示"暂无看板任务"，而不是抛异常打断 UI。
    const mergedAgents = mergeA2aAgentStatus(boardStatus.agents, projectA2aEvents);
    for (const active of listActiveAgentWork()) {
      const canonicalRole = A2A_PEER_ALIAS[active.roleId] ?? active.roleId;
      const agent = mergedAgents.find((candidate) => candidate.assignee === canonicalRole);
      if (!agent) continue;
      if (agent.status !== "working") {
        agent.status = "working";
        agent.activity = "idle";
        agent.diagnostic = { ...(agent.diagnostic ?? { phase: "running" }), phase: "running" };
      }
      agent.activeProjectId = active.projectId;
      agent.projectScope = active.projectId === projectId ? "current" : "other";
    }
    const runUsage = summarizeCrewRunUsage(mergedAgents.map((agent) => ({
      ...agent,
      tasks: agent.tasks.filter((task) => task.projectId === projectId),
    })));
    const currentRoleUsage = new Map(runUsage.current?.roles.map((role) => [role.assignee, role]));
    const payload: AgentWorkStatusPayload = {
      ok: true as const,
      agents: mergedAgents.map((agent) => ({
        ...agent,
        usage: currentRoleUsage.get(agent.assignee) ?? {
          available: false,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          deltaTokens: 0,
        },
        projectScope: agent.activeProjectId && agent.activeProjectId !== projectId ? "other" : agent.projectScope,
      })),
      a2aEvents: projectA2aEvents,
      promptExports,
      runUsage,
      dbMtimeMs: boardStatus.dbMtimeMs,
      activityMtimeMs: mtime,
      fetchedAt: Date.now(),
      warning: boardStatus.warnings.filter(Boolean).join("; ") || undefined,
    };
    if (revision === cacheRevision) {
      cachedMtime = mtime;
      cachedProjectId = projectId;
      cachedResult = payload;
    }
    return { ...payload, agents: withBots(payload.agents), botUsage: native.usage };
    })();
    pendingStatuses.set(projectId, statusPromise);
    try { return await statusPromise; }
    finally {
      if (pendingStatuses.get(projectId) === statusPromise) pendingStatuses.delete(projectId);
    }
  });

  // 轻量探针：仅返回 kanban.db 修改时间，供前端判断"数据变了没"（省去频繁 spawn CLI）。
  ipcMain.handle("oxlyc:kanban:agent-status-mtime", () =>
    Math.max(
      kanbanDbMtimeMs({ homeDir: options.homeDir, env: options.env }),
      projectBoardMtimeMs({ homeDir: options.homeDir }),
      a2aActivityMtimeMs(options.homeDir),
      (options.readPromptExportMtime?.() ?? -1),
    ) + getActiveAgentWorkRevision() + getDesktopBotWorkRevision(),
  );

  ipcMain.handle("oxlyc:kanban:stop-task", async (_event, payload: {
    boardId?: unknown;
    taskId?: unknown;
    projectId?: unknown;
    assignee?: unknown;
    expectedRunId?: unknown;
  }) => {
    const boardId = String(payload?.boardId || "").trim();
    const taskId = String(payload?.taskId || "").trim();
    const projectId = String(payload?.projectId || "").trim();
    const assignee = String(payload?.assignee || "").trim();
    const expectedRunId = Number(payload?.expectedRunId);
    if (!taskId) {
      let stopped = projectId && assignee ? stopActiveAgentWork(projectId, assignee) : 0;
      if (projectId && assignee) stopped += await stopDesktopBotWork(projectId, assignee,
        (home, profile, sessionId) => hermesRuntimeManager.requestHomeDesktopRpc(home, profile, 'session.interrupt', { session_id: sessionId }));
      cachedMtime = -1;
      return stopped > 0 ? { ok: true } : { ok: false, error: "没有找到仍在运行的角色会话" };
    }
    if (!boardId) return { ok: false, error: "Board 不能为空" };
    const boards = listProjectBoards({ homeDir: options.homeDir });
    const legacy = legacyBoard(options);
    if (legacy) boards.push(legacy);
    const board = boards.find((candidate) => candidate.boardId === boardId);
    if (!board) return { ok: false, error: "找不到任务所属 Board" };
    if (board.projectId && projectId && board.projectId !== projectId) {
      return { ok: false, error: "项目与 Board 不匹配，已拒绝停止" };
    }
    const result = await stopKanbanWorker({
      databasePath: board.databasePath, taskId, assignee,
      expectedRunId, reason: sourceText('userStoppedTheTaskInOxlyc'),
    }, options);
    cachedMtime = -1;
    return result;
  });
}
