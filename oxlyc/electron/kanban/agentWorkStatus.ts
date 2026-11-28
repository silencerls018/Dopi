// 看板 Agent 工作状态横幅的数据源（Issue #73：宇辰希望在工作台看到一个横幅，
// 显示哪些 Agent 正在工作、哪些已工作完成）。
//
// 数据来源是 Hermes 的共享 Kanban 看板（kanban.db）。横幅要"谁在干活 / 谁干完了"，
// 最直观的映射就是看板里按 assignee（Agent）分组统计任务状态：
//   - 存在 running 或仍待执行的已分配任务 → 正在工作/等待
//   - 存在刚完成的 done 任务 → 工作完成
//   - 其余 → 空闲
//
// 读取方式：不引入任何 SQLite 原生依赖（Electron 31 = Node 20，无 node:sqlite），
// 而是复用 Hermes 自带的 CLI（`-m hermes_cli.main kanban list --json`），让 Hermes
// 自己解析 kanban.db（位置、WAL 并发、board 解析都由它负责），我们只消费 JSON。
// CLI 调用做成可注入，便于单测直接喂任务数组。
import { runStatusProcess } from './statusProcess';
import fs from "node:fs";
import path from "node:path";

import { resolveManagedHermesLaunch } from "../ai/hermes/runtimeManager";
import { hermesRoot } from "../ai/hermes/hermesHome";
import type { A2aActivityEvent } from "./a2aActivity";
import { promptExportKanbanMtimeMs, resolvePromptExportKanbanBoard } from "./promptExportRuntime";
import { supersededCrewTaskIds } from './crewTaskSupersession';
import type { CrewDeliveryDiagnostic } from './crewTaskDiagnostics';
import { AGENT_STATUS_SNAPSHOT } from './agentStatusSnapshot';
import { stopWorkerPython } from './stopWorker';

/** 看板任务（`hermes kanban list --json` 里每个 task 的字段子集）。 */
export type KanbanTask = {
  id: string;
  title: string;
  body?: string | null;
  assignee: string | null;
  status: string;
  created_by?: string | null;
  result?: string | null;
  session_id?: string | null;
  project_id?: string | null;
  started_at?: number | null;
  completed_at?: number | null;
  created_at?: number | null;
  updated_at?: number | null;
  current_run_id?: number | null;
  parents?: string[];
  block_reason?: string | null;
};

export type AgentTokenUsage = {
  available?: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  deltaTokens?: number;
};

export type AgentTaskDetail = {
  deliveryDiagnostic?: CrewDeliveryDiagnostic;
  waitingReason?: string;
  id: string;
  title: string;
  body?: string | null;
  status: string;
  createdBy?: string | null;
  result?: string | null;
  sessionId?: string | null;
  startedAt?: number | null;
  completedAt?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  currentRunId?: number | null;
  parents?: string[];
  blockReason?: string | null;
  projectId?: string;
  projectName?: string;
  boardId?: string;
  usage?: AgentTokenUsage;
};

export type AgentWorkEvent = {
  id: string;
  at: number;
  kind: "activity" | "thinking" | "tool" | "error" | "reply";
  summary: string;
};

export type AgentWorkDiagnostic = {
  phase: "running" | "thinking" | "tool" | "waiting" | "blocked" | "error" | "done" | "idle";
  latestActivity?: string;
  latestActivityAt?: number;
  lastError?: string;
  lastErrorAt?: number;
  events?: AgentWorkEvent[];
};

/** 一个 Agent 的聚合工作状态。 */
export type AgentWorkStatus = {
  /** 看板 assignee（Hermes profile 名 / 工具包名 / 自定义角色名）。 */
  assignee: string;
  /** UI 显示名（内置角色映射成中文；未知角色退回原文）。 */
  displayName: string;
  /** 聚合状态：working（在干）/ done（干完了）/ idle（空闲）。 */
  status: "working" | "blocked" | "done" | "idle";
  /** Select the matching stop route when BOT and board work coexist. */
  workSource?: 'bot';
  botLabel?: string;
  botCanStop?: boolean;
  /** 正在进行的任务标题（status 为 working 时）。 */
  runningTask?: string;
  /** 最近完成的任务标题（status 为 done 时）。 */
  lastDoneTask?: string;
  /** 统计：各状态任务数。 */
  counts: { running: number; blocked: number; pending: number; done: number };
  tasks: AgentTaskDetail[];
  diagnostic?: AgentWorkDiagnostic;
  connectivity?: "online" | "offline";
  activity?: "idle" | "a2a" | "kanban";
  outcome?: "none" | "responded" | "done" | "error" | "stopped";
  projectScope?: "current" | "other";
  activeProjectId?: string;
  activeProjectName?: string;
  boardId?: string;
  usage?: AgentTokenUsage;
};

/** 看板 assignee → 内置角色显示名（含工具包名 → 内置角色）。 */
const ASSIGNEE_DISPLAY: Record<string, string> = {
  director: "导演",
  "film-director": "导演",
  cinematographer: "摄影指导",
  gaffer: "表演指导",
  "oxlyc-program-assembly": "程序组装",
  "art-director": "美术",
  "production-designer": "美术",
  screenwriter: "编剧",
  "storyboard-artist": "分镜师",
};

const ASSIGNEE_ALIAS: Record<string, string> = {
  director: "film-director",
  "art-director": "production-designer",
};

function canonicalAssignee(value: string | null | undefined): string {
  const assignee = value?.trim() || "unassigned";
  return ASSIGNEE_ALIAS[assignee] ?? assignee;
}

function projectIdFromTask(task: KanbanTask): string | undefined {
  const explicit = task.project_id?.trim();
  if (explicit) return explicit;
  const fromSession = task.session_id?.match(/^oxlyc:role:(.+?):[^:]+:(?:creation|generation):/)?.[1]?.trim();
  if (fromSession) return fromSession;
  const encoded = /(?:oxlyc-rework|crew-user-rework)\/v1[^\n]*\bproject_id=([^\s]+)/i.exec(task.body || "")?.[1];
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded).trim() || undefined;
  } catch {
    return undefined;
  }
}

/** 解析看板任务列表 → 每个 Agent 的工作状态。纯函数，可单测。 */
export function summarizeAgentStatus(tasks: KanbanTask[]): AgentWorkStatus[] {
  const superseded = supersededCrewTaskIds(tasks);
  const byAssignee = new Map<string, KanbanTask[]>();
  for (const task of tasks) {
    if (superseded.has(task.id)) continue;
    const key = canonicalAssignee(task.assignee);
    const list = byAssignee.get(key);
    if (list) list.push(task);
    else byAssignee.set(key, [task]);
  }

  const result: AgentWorkStatus[] = [];
  for (const [assignee, group] of byAssignee) {
    const counts = { running: 0, blocked: 0, pending: 0, done: 0 };
    for (const task of group) {
      if (task.status === "done" || task.status === "archived") counts.done++;
      else if (task.status === "running") counts.running++;
      else if (task.status === "blocked") counts.blocked++;
      else counts.pending++;
    }

    const running = group
      .filter((t) => t.status === "running")
      .sort((a, b) => (b.started_at ?? 0) - (a.started_at ?? 0));
    const blocked = group
      .filter((t) => t.status === "blocked")
      .sort((a, b) => (b.started_at ?? 0) - (a.started_at ?? 0));
    const pending = group
      .filter((t) => !new Set(["running", "blocked", "done", "archived"]).has(t.status))
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0));
    const done = group
      .filter((t) => t.status === "done" || t.status === "archived")
      .sort((a, b) => (b.completed_at ?? 0) - (a.completed_at ?? 0));

    let status: AgentWorkStatus["status"] = "idle";
    if (running.length > 0) status = "working";
    else if (blocked.length > 0) status = "blocked";
    else if (pending.length > 0) status = "working";
    else if (done.length > 0) status = "done";

    result.push({
      assignee,
      displayName: ASSIGNEE_DISPLAY[assignee] ?? assignee,
      status,
      runningTask: running[0]?.title ?? blocked[0]?.title ?? pending[0]?.title,
      lastDoneTask: done[0]?.title,
      counts,
      tasks: group
        .filter((task) => task.status !== "archived")
        .sort((a, b) => (b.started_at ?? b.created_at ?? 0) - (a.started_at ?? a.created_at ?? 0))
        // Keep enough history to reconstruct the current and immediately
        // previous formal crew run after an app restart.
        .slice(0, 50)
        .map((task) => ({
          id: task.id,
          title: task.title,
          body: task.body,
          status: task.status,
          createdBy: task.created_by,
          result: task.result,
          sessionId: task.session_id,
          startedAt: task.started_at,
          completedAt: task.completed_at,
          createdAt: task.created_at,
          updatedAt: task.updated_at,
          currentRunId: task.current_run_id,
          parents: task.parents,
          blockReason: task.block_reason,
          projectId: projectIdFromTask(task),
        })),
    });
  }

  // 稳定排序：正在工作的排最前，其次已完成，最后空闲。
  const rank = { working: 0, blocked: 1, done: 2, idle: 3 } as const;
  return result.sort((a, b) => rank[a.status] - rank[b.status] || a.displayName.localeCompare(b.displayName, "zh-CN"));
}

/** Sum provider-reported per-call usage from one durable worker log. */
export function readWorkerTokenUsage(filePath: string): AgentTokenUsage {
  const usageLedger = filePath.replace(/\.log$/i, ".usage.jsonl");
  const ledgerSource = readTail(usageLedger, 2 * 1024 * 1024);
  if (ledgerSource) {
    let inputTokens = 0;
    let outputTokens = 0;
    let reported = false;
    for (const line of ledgerSource.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as { input_tokens?: unknown; output_tokens?: unknown };
        if (typeof row.input_tokens !== 'number' || typeof row.output_tokens !== 'number' ||
            !Number.isFinite(row.input_tokens) || !Number.isFinite(row.output_tokens) ||
            row.input_tokens < 0 || row.output_tokens < 0) continue;
        reported = true;
        inputTokens += Number(row.input_tokens) || 0;
        outputTokens += Number(row.output_tokens) || 0;
      } catch {
        /* ignore a partial final line while the worker is appending */
      }
    }
    return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, ...(reported ? {} : { available: false }) };
  }
  const source = readTail(filePath, 2 * 1024 * 1024);
  let inputTokens = 0;
  let outputTokens = 0;
  const pattern = /API call #\d+:[^\n]*?\bin=(\d+)\s+out=(\d+)\s+total=(\d+)/gi;
  for (const match of source.matchAll(pattern)) {
    inputTokens += Number(match[1]) || 0;
    outputTokens += Number(match[2]) || 0;
  }
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, ...(source.match(pattern) ? {} : { available: false }) };
}

function sanitizeDiagnostic(value: string): string {
  return value
    .replace(/Bearer\s+[^\s"']+/gi, "Bearer ***")
    .replace(/(api[_ -]?key[^\n:]{0,30}[:=]\s*)[^\s,;"']+/gi, "$1***")
    .replace(/\*{4}[A-Za-z0-9_-]+/g, "****")
    .trim()
    .slice(0, 600);
}

function readTail(file: string, maxBytes = 96 * 1024): string {
  try {
    const stat = fs.statSync(file);
    const size = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(size);
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, buffer, 0, size, Math.max(0, stat.size - size));
    } finally {
      fs.closeSync(fd);
    }
    return buffer.toString("utf8");
  } catch {
    return "";
  }
}

function logTimestamp(line: string): number | undefined {
  const value = line.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})(?:,\d+)?/)?.[1];
  if (!value) return undefined;
  const parsed = new Date(value.replace(" ", "T")).getTime();
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Convert durable Hermes lifecycle lines into a compact, safe execution timeline. */
export function explainAgentFailure(line: string): string {
  const reason = /10054|Connection error|APIConnectionError|ConnectError/i.test(line)
    ? "模型连接中断"
    : /429|rate.limit|overloaded/i.test(line) ? "模型服务繁忙或请求受限"
    : /timed?.?out|timeout/i.test(line) ? "等待模型回复超时"
    : /401|403|authentication|unauthorized/i.test(line) ? "模型服务拒绝访问，请检查 API 配置"
    : /gate rejected|contract|validation/i.test(line) ? "提交内容未通过验收，需要按错误提示补充或修正"
    : "执行遇到问题";
  const exhausted = /API call failed after (\d+) retries/i.exec(line);
  if (exhausted) return `${reason}；重试 ${exhausted[1]} 次后仍失败，本轮已停止，任务尚未完成。`;
  const retry = /attempt (\d+)\/(\d+)/i.exec(line);
  if (retry) return `${reason}（尝试 ${retry[1]}/${retry[2]}），等待系统后续处理。`;
  if (/Retrying API call/i.test(line)) return `${reason}，正在准备重试。`;
  return `${reason}。`;
}

export function extractAgentDiagnosticEvents(lines: string[]): AgentWorkEvent[] {
  const events: AgentWorkEvent[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const at = logTimestamp(line);
    if (!at) continue;
    let kind: AgentWorkEvent["kind"] | undefined;
    let summary = "";
    const tool = line.match(/agent\.tool_executor: (?:tool|Tool) ([^\s]+) (?:completed|returned error)/i);
    const apiCall = line.match(/API call #(\d+):[^\n]*?(?:in=(\d+)\s+out=(\d+)\s+total=(\d+)[^\n]*?)?latency=([^\s]+)/i);
    const response = line.match(/Turn ended:[^\n]*?response_len=(\d+)/i);
    if (/API call failed|Retrying API call|Streaming failed/i.test(line)) {
      kind = "error";
      summary = explainAgentFailure(line);
    } else if (/\bERROR\b|returned error|Non-retryable client error/i.test(line)) {
      kind = "error";
      summary = sanitizeDiagnostic(line.replace(/^\S+\s+\S+\s+/, ""));
    } else if (tool) {
      kind = "tool";
      summary = `工具 ${tool[1]} ${/returned error/i.test(line) ? "执行失败" : "执行完成"}`;
    } else if (apiCall) {
      kind = "thinking";
      const usage = apiCall[2] && apiCall[3] && apiCall[4]
        ? ` · Token：输入 ${Number(apiCall[2]).toLocaleString("zh-CN")} / 输出 ${Number(apiCall[3]).toLocaleString("zh-CN")} / 总计 ${Number(apiCall[4]).toLocaleString("zh-CN")}`
        : "";
      summary = `第 ${apiCall[1]} 次模型调用完成（${apiCall[5]}）${usage}`;
    } else if (/reason=kanban_terminal_tool/i.test(line)) {
      kind = "reply";
      summary = "本阶段已提交，后续以任务验收和落盘结果为准。";
    } else if (response) {
      kind = "reply";
      summary = `已生成回复（${response[1]} 字符）`;
    } else if (/conversation turn:/i.test(line)) {
      kind = "activity";
      summary = "收到新任务或消息";
    } else if (/OpenAI client created \(chat_completion_stream_request/i.test(line)) {
      kind = "activity";
      summary = "正在请求模型，等待回复。";
    } else if (/Initializing agent|Loaded environment variables|OpenAI client created \(agent_init/i.test(line)) {
      kind = "activity";
      summary = "执行环境已启动";
    }
    if (!kind || !summary) continue;
    const key = `${at}:${kind}:${summary}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({ id: key, at, kind, summary });
  }
  return events.sort((a, b) => a.at - b.at).slice(-20);
}

/** 用角色日志补充可观测阶段与脱敏错误；不暴露思维链或 API 密钥。 */
export function attachAgentDiagnostics(agents: AgentWorkStatus[], opts: { homeDir?: string; workerLogsRoot?: string } = {}): AgentWorkStatus[] {
  return agents.map((agent) => {
    const profile = canonicalAssignee(agent.assignee);
    const profileRoot = path.join(hermesRoot(opts.homeDir), "profiles", profile);
    const availabilityPath = agent.assignee === 'oxlyc-program-assembly'
      ? path.join(hermesRoot(opts.homeDir), 'profiles', 'film-director', 'plugins', 'oxlyc-project-board', 'crew_program_runner.py')
      : profileRoot;
    const logRoot = path.join(profileRoot, "logs");
    // Project-board workers have dedicated logs. Falling back to the shared
    // profile log would mix previous projects and even never-started tasks.
    const relevantTasks = [...agent.tasks].sort((a, b) => (b.startedAt ?? b.createdAt ?? 0) - (a.startedAt ?? a.createdAt ?? 0));
    const primary = relevantTasks.find(task => task.status === 'running')
      ?? relevantTasks.find(task => task.status === 'blocked') ?? relevantTasks[0];
    const workerLog = primary && /^[\w-]{1,128}$/.test(primary.id) && opts.workerLogsRoot
      ? path.join(opts.workerLogsRoot, `${primary.id}.log`) : undefined;
    const startedAt = (primary?.startedAt ?? 0) * 1000;
    const agentLines = (opts.workerLogsRoot ? (workerLog ? readTail(workerLog) : '') : readTail(path.join(logRoot, "agent.log")))
      .split(/\r?\n/).filter(line => line && (!opts.workerLogsRoot || !startedAt || (logTimestamp(line) ?? 0) >= startedAt));
    const errorLines = opts.workerLogsRoot ? [] : readTail(path.join(logRoot, "errors.log")).split(/\r?\n/).filter(Boolean);
    const activityLine = [...agentLines]
      .reverse()
      .find((line) => /^\d{4}-\d{2}-\d{2}.*\b(INFO|WARNING|ERROR)\b/.test(line));
    const errorLine = [...agentLines, ...errorLines]
      .filter((line) => /\bERROR\b|API call failed|returned error/i.test(line))
      .sort((a, b) => (logTimestamp(b) ?? 0) - (logTimestamp(a) ?? 0))[0];
    const events = extractAgentDiagnosticEvents([...agentLines, ...errorLines]);
    const latestActivityAt = events.at(-1)?.at;
    const latestActivity = events.at(-1)?.summary;
    const rawLastError = errorLine ? sanitizeDiagnostic(errorLine.replace(/^\S+\s+\S+\s+/, "")) : undefined;
    const rawLastErrorAt = errorLine ? logTimestamp(errorLine) : undefined;
    // errors.log 是追加历史，不能把已经被后续成功回复治愈的旧故障永久显示为“最近错误”。
    // 只有错误晚于最后一次成功完成的回复时，它才仍是当前需要用户关注的错误。
    const latestReplyAt = [...events].reverse().find((event) => event.kind === "reply")?.at;
    const latestSuccessAt = Math.max(latestReplyAt ?? 0, ...events.filter((event) => event.kind === "thinking").map((event) => event.at));
    const latestStartAt = Math.max(0, ...agent.tasks.filter((task) => task.status === "running").map((task) => (task.startedAt ?? 0) * 1000));
    const hasRecovered = Boolean(rawLastErrorAt && Math.max(latestSuccessAt, latestStartAt) > rawLastErrorAt);
    const lastError = hasRecovered ? undefined : rawLastError;
    const lastErrorAt = hasRecovered ? undefined : rawLastErrorAt;
    let phase: AgentWorkDiagnostic["phase"] =
      agent.status === "blocked"
        ? lastError
          ? "error"
          : "blocked"
        : agent.status === "done"
          ? "done"
          : agent.status === "idle"
            ? "idle"
            : "running";
    if (agent.status === "working") {
      const stale = latestActivityAt ? Date.now() - latestActivityAt > 120_000 : false;
      if (stale) phase = "waiting";
      else if (/tool|function|kanban_/i.test(activityLine || "")) phase = "tool";
      else if (/completion|stream|model|conversation turn/i.test(activityLine || "")) phase = "thinking";
      else phase = "running";
      if (lastError) phase = "error";
    }
    return {
      ...agent,
      connectivity: fs.existsSync(availabilityPath) ? "online" : "offline",
      activity: agent.status === "working" ? "kanban" : "idle",
      outcome: lastError ? "error" : agent.status === "done" ? "done" : events.some((event) => event.kind === "reply") ? "responded" : "none",
      diagnostic: { phase, latestActivity, latestActivityAt, lastError, lastErrorAt, events },
    };
  });
}

/** spawn 一次 Hermes CLI，收集 stdout，返回退出码 + 输出。 */
export function runHermesCli(
  args: string[],
  opts: { env?: NodeJS.ProcessEnv; homeDir?: string; timeoutMs?: number } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const launch = resolveManagedHermesLaunch({ env: opts.env, homeDir: opts.homeDir });
    if (!launch) {
      resolve({ code: -1, stdout: "", stderr: "Hermes is not installed" });
      return;
    }
    // 复用解析出的 Python 命令与工作目录，args 由调用方传入（看板 CLI 参数）。
    const env: NodeJS.ProcessEnv = {
      ...(opts.env || process.env),
      NO_COLOR: "1",
      PYTHONUNBUFFERED: "1",
    };
    if (launch.pythonPathEntry) {
      env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
    }
    const snapshot = args.includes(AGENT_STATUS_SNAPSHOT);
    let command = launch.command;
    try { if (snapshot) command = stopWorkerPython(launch); }
    catch (error) { resolve({ code: -1, stdout: '', stderr: String(error) }); return; }
    void runStatusProcess(command, args, { cwd: launch.cwd, env, timeoutMs: opts.timeoutMs ?? 15_000 }).then(resolve);
  });
}

/** 读取 kanban.db 的最后修改时间，作为调用方（前端轮询）判断"数据变了没"的轻量信号。 */
export function kanbanDbMtimeMs(opts: { homeDir?: string; env?: NodeJS.ProcessEnv } = {}): number {
  return promptExportKanbanMtimeMs(opts.homeDir, opts.env);
}

export type AgentWorkStatusResult =
  | {
      ok: true;
      agents: AgentWorkStatus[];
      dbMtimeMs: number;
      fetchedAt: number;
      a2aEvents?: A2aActivityEvent[];
      activityMtimeMs?: number;
    }
  | { ok: false; error: string };

export type AgentWorkStatusOptions = {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  timeoutMs?: number;
  projectId?: string;
  /** 注入 CLI 执行器，便于单测。替代默认的 spawn。 */
  runCli?: (
    args: string[],
    opts?: { env?: NodeJS.ProcessEnv },
  ) => Promise<{ code: number; stdout: string; stderr: string }>;
};

/** 读取当前看板 → 每个 Agent 的工作状态。kanban.db 缺失 / CLI 失败时返回空态（不抛，保证横幅不崩）。 */
export async function readAgentWorkStatus(options: AgentWorkStatusOptions = {}): Promise<AgentWorkStatusResult> {
  const board = resolvePromptExportKanbanBoard(options);
  const scanEnv: NodeJS.ProcessEnv = {
    ...(options.env ?? process.env),
    HERMES_KANBAN_DB: board.databasePath,
  };
  const run =
    options.runCli ||
    ((args: string[], opts?: { env?: NodeJS.ProcessEnv }) =>
      runHermesCli(args, { env: opts?.env, homeDir: options.homeDir, timeoutMs: options.timeoutMs }));
  const { code, stdout, stderr } = await run(["-X", "utf8", "-c", AGENT_STATUS_SNAPSHOT, board.databasePath], { env: scanEnv });
  if (code !== 0) {
    return { ok: false, error: (stderr || `hermes kanban list exited with code ${code}`).slice(0, 500) };
  }
  let tasks: KanbanTask[];
  try {
    const parsed = JSON.parse(stdout);
    tasks = Array.isArray(parsed) ? parsed : [];
    if (options.projectId) {
      tasks = tasks.filter((task) => projectIdFromTask(task) === options.projectId);
    }
  } catch {
    return { ok: false, error: "kanban list output is not valid JSON" };
  }
  return {
    ok: true,
    agents: attachAgentDiagnostics(summarizeAgentStatus(tasks), { homeDir: options.homeDir,
      workerLogsRoot: path.basename(path.dirname(board.databasePath)).startsWith('oxlyc-')
        ? path.join(path.dirname(board.databasePath), 'logs') : undefined }),
    dbMtimeMs: kanbanDbMtimeMs({ homeDir: options.homeDir, env: scanEnv }),
    fetchedAt: Date.now(),
  };
}
