import type { CrewToolRatio } from '../kanban/crewCreationRatio';

/** Short public excerpts only. The session IDs are verified Hermes conversation IDs. */
export type DesktopBotWorkDetail = {
  source: 'dispatch' | 'chat'; startedAt: number; state?: string;
  sender?: string; senderSessionId?: string; sessionId?: string;
  request?: string; requestTruncated?: boolean;
  reply?: string; replyTruncated?: boolean;
  error?: string;
};

export type CrewDeliveryDiagnostic = {
  stage: string; summary: string; stopped: boolean; draftSaved: boolean; updatedAt: number;
  creationRatio?: CrewToolRatio | null;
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

/** Public excerpts only. The recipient is also recorded on the sender's copy. */
export type AgentBotWork = DesktopBotWorkDetail & {
  id: string;
  profile: string;
  updatedAt: number;
  busy: boolean;
  phase: AgentWorkDiagnostic['phase'];
  outcome: 'none' | 'responded' | 'error' | 'stopped';
  label?: string;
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
  botWork?: AgentBotWork[];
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
