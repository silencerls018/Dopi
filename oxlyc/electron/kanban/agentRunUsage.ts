import type { AgentTokenUsage, AgentWorkStatus } from "./agentWorkStatus";

export type CrewRunRoleUsage = AgentTokenUsage & {
  assignee: string;
  displayName: string;
};

export type CrewRunUsageSnapshot = AgentTokenUsage & {
  runId: string;
  startedAt: number;
  finished: boolean;
  roles: CrewRunRoleUsage[];
};

export type CrewRunUsageHistory = {
  current?: CrewRunUsageSnapshot;
  previous?: CrewRunUsageSnapshot;
};

type UsageTask = AgentWorkStatus["tasks"][number] & {
  assignee: string;
  displayName: string;
};

function timestampMs(value?: number | null): number {
  if (!value || !Number.isFinite(value)) return 0;
  return value < 10_000_000_000 ? value * 1_000 : value;
}

function taskTimestamp(task: UsageTask): number {
  for (const value of [task.createdAt, task.startedAt, task.updatedAt, task.completedAt]) {
    const timestamp = timestampMs(value);
    if (timestamp) return timestamp;
  }
  return 0;
}

function findRunId(value: unknown, seen = new Set<unknown>()): string | null {
  if (!value || typeof value !== "object" || seen.has(value)) return null;
  seen.add(value);
  const record = value as Record<string, unknown>;
  for (const key of ["root_task_id", "brief_id"] as const) {
    const candidate = record[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  for (const child of Object.values(record)) {
    const nested = findRunId(child, seen);
    if (nested) return nested;
  }
  return null;
}

function parseStructuredText(source?: string | null): unknown {
  const text = source?.trim();
  if (!text) return null;
  const candidates = [text];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the next lossless JSON slice */
    }
  }
  return null;
}

export function crewRunIdFromTask(task: Pick<UsageTask, "id" | "body" | "result">): string | null {
  const structured = findRunId(parseStructuredText(task.result)) ?? findRunId(parseStructuredText(task.body));
  if (structured) return structured;
  // The root orchestration card owns the brief and its task id is the run id.
  if (/\b(?:crew-root-task\/v1|root_orchestration|director-plan\/v1)\b/i.test(`${task.body || ""}\n${task.result || ""}`)) {
    return task.id;
  }
  return null;
}

function emptyUsage(): AgentTokenUsage {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, deltaTokens: 0, available: false };
}

function addUsage(target: AgentTokenUsage, usage?: AgentTokenUsage): void {
  target.available = target.available === true || Boolean(usage && usage.available !== false);
  target.inputTokens += usage?.inputTokens ?? 0;
  target.outputTokens += usage?.outputTokens ?? 0;
  target.totalTokens += usage?.totalTokens ?? 0;
  target.deltaTokens = (target.deltaTokens ?? 0) + (usage?.deltaTokens ?? 0);
}

/** Aggregate the latest two formal crew executions without relying on script text. */
export function summarizeCrewRunUsage(agents: readonly AgentWorkStatus[]): CrewRunUsageHistory {
  const uniqueTasks = new Map<string, UsageTask>();
  for (const agent of agents) {
    for (const task of agent.tasks) {
      const key = `${task.boardId || "default"}:${task.id}`;
      if (!uniqueTasks.has(key)) uniqueTasks.set(key, { ...task, assignee: agent.assignee, displayName: agent.displayName });
    }
  }

  const groups = new Map<string, UsageTask[]>();
  for (const task of uniqueTasks.values()) {
    const runId = crewRunIdFromTask(task);
    if (!runId) continue;
    const group = groups.get(runId) ?? [];
    group.push(task);
    groups.set(runId, group);
  }

  const snapshots = [...groups.entries()].map(([runId, tasks]): CrewRunUsageSnapshot => {
    const total = emptyUsage();
    const roles = new Map<string, CrewRunRoleUsage>();
    for (const task of tasks) {
      addUsage(total, task.usage);
      const role = roles.get(task.assignee) ?? {
        assignee: task.assignee,
        displayName: task.displayName,
        ...emptyUsage(),
      };
      addUsage(role, task.usage);
      roles.set(task.assignee, role);
    }
    return {
      runId,
      startedAt: Math.min(...tasks.map(taskTimestamp).filter(Boolean), Number.MAX_SAFE_INTEGER),
      finished: tasks.length > 0 && tasks.every((task) => ["done", "archived", "blocked"].includes(task.status)),
      inputTokens: total.inputTokens,
      outputTokens: total.outputTokens,
      totalTokens: total.totalTokens,
      available: total.available,
      deltaTokens: total.deltaTokens,
      roles: [...roles.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-CN")),
    };
  }).sort((a, b) => b.startedAt - a.startedAt);

  return { current: snapshots[0], previous: snapshots[1] };
}
