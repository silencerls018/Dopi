import { sourceText } from '../i18n/uiText'
import { spawnHermesPython as spawn } from '../ai/hermes/portableRuntimeProcess';
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { hermesRoot } from "../ai/hermes/hermesHome";
import { resolveManagedHermesLaunch } from "../ai/hermes/runtimeManager";
import {
  validateCrewFinalTask,
  briefRecord, normalizeBrief,
  type CrewContractIssue,
  type CrewKanbanRunRow,
  type CrewKanbanTaskRow,
} from "./crewContracts";
import { sha256Text } from "./promptExport";
import { repairManifest, repairInstructions, repairPointer } from './crewRepairPatch';
import { finalReworkImpact } from './crewReworkImpact';
import { lightingRequirementIds } from './crewLightingProjection';
import { crewAcceptanceEnabled } from './crewAcceptance';

type CliResult = { code: number; stdout: string; stderr: string };

export type PromptExportCliOptions = {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  timeoutMs?: number;
  runCli?: (args: string[], options?: { env?: NodeJS.ProcessEnv }) => Promise<CliResult>;
};

export type PromptExportKanbanShowPayload = {
  task: CrewKanbanTaskRow;
  parents: string[];
  runs: CrewKanbanRunRow[];
};

export type PromptExportKanbanBoardContext = {
  boardId: string;
  databasePath: string;
  selectorPath: string;
};

type CandidateTask = { id: string };
export type ProductionCrewValidationResult =
  | { ok: true }
  | { ok: false; disposition: "rejected" | "failed"; error: string; issues?: CrewContractIssue[] };

export type ProductionCrewReworkResult =
  | { scheduled: true; finalTaskId: string; repairedTaskIds: string[] }
  | { scheduled: false; reason: string; repairedTaskIds?: string[] };

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000);
}

function runHermesCli(args: string[], options: PromptExportCliOptions): Promise<CliResult> {
  return new Promise((resolve) => {
    const launch = resolveManagedHermesLaunch({ env: options.env, homeDir: options.homeDir });
    if (!launch) {
      resolve({ code: -1, stdout: "", stderr: "Hermes is not installed" });
      return;
    }
    const env: NodeJS.ProcessEnv = {
      ...(options.env || process.env),
      NO_COLOR: "1",
      PYTHONUNBUFFERED: "1",
    };
    if (launch.pythonPathEntry) {
      env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter);
    }
    const commandArgs = launch.args[0] === "-m" ? args : args.slice(2);
    const child = spawn(launch.command, commandArgs, {
      cwd: launch.cwd,
      env,
      shell: false,
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        /* best effort */
      }
    }, options.timeoutMs ?? 15_000);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout: "", stderr: errorMessage(error) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: timedOut ? "Hermes kanban scan timed out" : Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

function cliRunner(options: PromptExportCliOptions) {
  return (
    options.runCli ??
    ((args: string[], injected?: { env?: NodeJS.ProcessEnv }) =>
      runHermesCli(args, { ...options, env: injected?.env ?? options.env }))
  );
}

/** Read the full current board, including archived final cards. */
export async function listAllKanbanTasks(options: PromptExportCliOptions = {}): Promise<unknown[]> {
  const response = await cliRunner(options)(["-m", "hermes_cli.main", "kanban", "list", "--archived", "--json"], {
    env: options.env,
  });
  if (response.code !== 0) {
    throw new Error((response.stderr || `Hermes exited with code ${response.code}`).slice(0, 1000));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.stdout);
  } catch {
    throw new Error("Hermes kanban list output is not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("Hermes kanban list output is not an array");
  return parsed;
}

function kanbanShowPayload(value: unknown): PromptExportKanbanShowPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!record.task || typeof record.task !== "object" || Array.isArray(record.task)) return null;
  const task = record.task as CrewKanbanTaskRow;
  if (typeof task.id !== "string" || !task.id.trim()) return null;
  if (!Array.isArray(record.parents) || record.parents.some((item) => typeof item !== "string")) return null;
  if (!Array.isArray(record.runs)) return null;
  return {
    task,
    parents: record.parents as string[],
    runs: record.runs.filter(
      (run): run is CrewKanbanRunRow => Boolean(run) && typeof run === "object" && !Array.isArray(run),
    ),
  };
}

function mappedDepartmentTaskIds(task: CrewKanbanTaskRow): string[] {
  const runs = Array.isArray(task.runs) ? [...task.runs].reverse() : [];
  if (task.latest_run) runs.unshift(task.latest_run);
  for (const run of runs) {
    if (!run?.metadata || typeof run.metadata !== "object" || Array.isArray(run.metadata)) continue;
    const map = (run.metadata as Record<string, unknown>).department_task_map;
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    return [...new Set(Object.values(map).filter((value): value is string => typeof value === "string" && Boolean(value.trim())))];
  }
  return [];
}

/** Read links and completion-run metadata that `kanban list` omits. */
export async function showKanbanTask(
  taskId: string,
  options: PromptExportCliOptions = {},
): Promise<PromptExportKanbanShowPayload> {
  const response = await cliRunner(options)(["-m", "hermes_cli.main", "kanban", "show", taskId, "--json"], {
    env: options.env,
  });
  if (response.code !== 0) {
    throw new Error((response.stderr || `Hermes exited with code ${response.code}`).slice(0, 1000));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.stdout);
  } catch {
    throw new Error("Hermes kanban show output is not valid JSON");
  }
  const payload = kanbanShowPayload(parsed);
  if (!payload || payload.task.id !== taskId) throw new Error("Hermes kanban show payload is incomplete");
  return payload;
}

function compactCrewContractError(issues: Array<{ code: string; path: string; taskId?: string }>): string {
  return `crew-contract/v1:${JSON.stringify({
    issues,
    total: issues.length,
  })}`;
}

const CONTENT_ISSUE_PREFIXES = [
  "final_", "video_", "handoff_", "performance_", "coverage_", "director_shot_", "technical_cut", "forbidden_cut",
];
const CONTENT_ISSUE_CODES = new Set(["unresolved_director_decision"]);

function issueCategory(issue: CrewContractIssue): "content" | "contract" | "system" {
  if (issue.category) return issue.category;
  if (CONTENT_ISSUE_CODES.has(issue.code) || CONTENT_ISSUE_PREFIXES.some((prefix) => issue.code.startsWith(prefix))) {
    return "content";
  }
  return "contract";
}

function compactActual(value: unknown): string {
  if (value === undefined) return "字段不存在";
  if (value === null) return "null";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "空字符串";
    return trimmed.length > 240 ? `${trimmed.slice(0, 240)}…（共 ${trimmed.length} 字符）` : trimmed;
  }
  if (Array.isArray(value)) return `数组（${value.length} 项）`;
  if (typeof value === "object") return `对象键：${Object.keys(value as Record<string, unknown>).sort().join(", ") || "（无）"}`;
  return String(value);
}

function resultValueAtPath(task: CrewKanbanTaskRow | undefined, issuePath: string): unknown {
  if (!task) return undefined;
  const resultMarker = ".result";
  const markerAt = issuePath.indexOf(resultMarker);
  if (markerAt < 0) return undefined;
  const raw = task.result;
  if (raw == null) return raw;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return raw;
  }
  const suffix = issuePath.slice(markerAt + resultMarker.length);
  const segments = [...suffix.matchAll(/\.([^.[\]]+)|\[(\d+)\]/g)].map((match) => match[1] ?? match[2]);
  for (const segment of segments) {
    if (!value || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[segment];
  }
  return value;
}

function isPreciseRepairPath(pathValue: string): boolean {
  if (!pathValue || !pathValue.includes(".")) return false;
  // A whole result/document failure does not identify what to edit. It must be
  // inspected by a human or fixed at the contract/system layer first.
  return !/(?:^|\.)(?:result|body)$/.test(pathValue);
}

function diagnoseCrewIssues(
  issues: readonly CrewContractIssue[],
  finalTask: CrewKanbanTaskRow,
  tasks: readonly CrewKanbanTaskRow[],
): CrewContractIssue[] {
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  return issues.map((issue) => {
    const category = issueCategory(issue);
    const owner = issue.taskId ? tasksById.get(issue.taskId) : finalTask;
    const precise = category === "content" && Boolean(issue.taskId) && isPreciseRepairPath(issue.path);
    return {
      ...issue,
      category,
      expected: issue.expected || issue.message,
      actual: issue.actual || compactActual(resultValueAtPath(owner, issue.path)),
      repairScope: issue.repairScope || (precise ? [issue.path] : []),
      autoRework: issue.autoRework ?? precise,
    };
  });
}

/** Production-only whole-graph gate; transport failures retry, contract failures reject. */
export async function validateProductionCrewCandidate(
  task: CandidateTask,
  allTasks: unknown[],
  options: PromptExportCliOptions,
): Promise<ProductionCrewValidationResult> {
  if (!crewAcceptanceEnabled(options.env)) return { ok: true };
  let shown: PromptExportKanbanShowPayload;
  try {
    shown = await showKanbanTask(task.id, options);
  } catch (error) {
    return {
      ok: false,
      disposition: "failed",
      error: `Cannot inspect final task dependency graph: ${errorMessage(error)}`,
    };
  }
  const enrichedTasks = new Map<string, CrewKanbanTaskRow>();
  const enrich = (payload: PromptExportKanbanShowPayload): CrewKanbanTaskRow => ({
    ...payload.task,
    parents: payload.parents,
    runs: payload.runs,
  });
  enrichedTasks.set(shown.task.id, enrich(shown));
  try {
    const pending = [...shown.parents, ...mappedDepartmentTaskIds(enrichedTasks.get(shown.task.id)!)];
    const visited = new Set([shown.task.id]);
    while (pending.length > 0) {
      if (visited.size > 128) throw new Error("crew dependency graph exceeds safe depth");
      const dependencyId = pending.shift();
      if (!dependencyId || visited.has(dependencyId)) continue;
      visited.add(dependencyId);
      const dependency = await showKanbanTask(dependencyId, options);
      const enriched = enrich(dependency);
      enrichedTasks.set(dependencyId, enriched);
      pending.push(...dependency.parents, ...mappedDepartmentTaskIds(enriched));
    }
  } catch (error) {
    return {
      ok: false,
      disposition: "failed",
      error: `Cannot inspect complete crew dependency graph: ${errorMessage(error)}`,
    };
  }
  const validationTasks: CrewKanbanTaskRow[] = allTasks
    .filter(
      (row): row is CrewKanbanTaskRow =>
        Boolean(row) &&
        typeof row === "object" &&
        !Array.isArray(row) &&
        typeof (row as { id?: unknown }).id === "string",
    )
    .map((row) => enrichedTasks.get(row.id) ?? row);
  for (const enriched of enrichedTasks.values()) {
    if (!validationTasks.some((row) => row.id === enriched.id)) validationTasks.push(enriched);
  }
  const validation = validateCrewFinalTask({ finalTaskId: task.id, tasks: validationTasks });
  if (validation.ok) return { ok: true };
  const diagnosedIssues = diagnoseCrewIssues(validation.issues, shown.task, validationTasks);
  return {
    ok: false,
    // A final card can become visible a moment before a still-running parent
    // settles. Waiting is correct; spawning a replacement worker is not.
    disposition: diagnosedIssues.some((issue) => TRANSIENT_CREW_ISSUES.has(issue.code)) ? "failed" : "rejected",
    error: compactCrewContractError(diagnosedIssues),
    issues: diagnosedIssues,
  };
}

const REWORK_MARKER = /oxlyc-rework\/v1[^\n]*round=(\d+)/i;
const MAX_AUTOMATIC_REWORK_ROUNDS = 2;
const MAX_TIMING_SEMANTIC_REWORK_ROUNDS = 1;
const TRANSIENT_CREW_ISSUES = new Set(["parent_status"]);
const DIRECTOR_OWNED_CREW_ISSUES = new Set(["unresolved_director_decision"]);
const TIMING_SEMANTIC_ISSUE_PREFIXES = ["performance_", "coverage_", "director_shot_", "technical_cut", "forbidden_cut"];

function reworkRound(body: unknown): number {
  const match = REWORK_MARKER.exec(typeof body === "string" ? body : "");
  return match ? Number(match[1]) || 0 : 0;
}

function sourceProjectId(task: CrewKanbanTaskRow): string {
  const direct = String(task.project_id || "").trim();
  if (direct) return direct;
  const sessionId = String(task.session_id || "").trim();
  const fromSession = sessionId.match(/^oxlyc:role:(.+?):[^:]+:(?:creation|generation):/)?.[1]?.trim();
  if (fromSession) return fromSession;
  const encoded = /oxlyc-rework\/v1[^\n]*\bproject_id=([^\s]+)/i.exec(String(task.body || ""))?.[1];
  if (!encoded) return "";
  try {
    return decodeURIComponent(encoded).trim();
  } catch {
    return encoded.trim();
  }
}

function inheritedWorkspace(task: CrewKanbanTaskRow): string[] {
  return task.workspace_kind === 'dir' && task.workspace_path && path.isAbsolute(task.workspace_path)
    ? ['--workspace', `dir:${task.workspace_path}`] : [];
}

export async function createProductionCoordinatorTask(
  args: string[],
  options: PromptExportCliOptions,
): Promise<string> {
  const response = await cliRunner(options)(["-m", "hermes_cli.main", "kanban", "create", ...args, "--json"], {
    env: options.env,
  });
  if (response.code !== 0) throw new Error((response.stderr || `Hermes exited with code ${response.code}`).slice(0, 1000));
  const parsed = JSON.parse(response.stdout) as { id?: unknown };
  if (typeof parsed.id !== "string" || !parsed.id.trim()) throw new Error("Hermes rework create output is incomplete");
  return parsed.id;
}

/**
 * Scope-limited production coordinator: create immutable replacement cards
 * only inside the rejected final task's direct dependency graph. It never
 * edits user intent or overwrites historical results.
 */
export async function requestProductionCrewRework(
  finalTaskId: string,
  issues: readonly CrewContractIssue[],
  options: PromptExportCliOptions = {},
): Promise<ProductionCrewReworkResult> {
  if (!crewAcceptanceEnabled(options.env)) return { scheduled: false, reason: sourceText('deliveryAcceptanceIsTemporarilyDisabledNoAutomaticRework') };
  issues = issues.filter(issue => issue.severity !== 'warning');
  if (!issues.length) return { scheduled: false, reason: sourceText('qualityNotesOnlyDeliveryContinuesWithoutReworkTasks') };
  if (issues.some(issue => issue.category === 'system')) return { scheduled: false, reason: sourceText('systemErrorAutomaticReworkPausedRestoreTheCheck') };
  const planIssue = issues.find(issue => (issue.taskId && issue.taskId !== finalTaskId && /^(root_|brief\.)/.test(issue.code + '.' + issue.path))
    || issue.path.startsWith('brief.') || issue.code === 'department_revision_required' || issue.code === 'unresolved_director_decision');
  const deferred = issues.filter((issue) => {
    const inferred = issueCategory(issue) === "content" && Boolean(issue.taskId) && isPreciseRepairPath(issue.path);
    return issueCategory(issue) !== "content" || !(issue.autoRework ?? inferred);
  });
  const unsafeIssue = deferred[0];
  const repairable = issues.filter(issue => !deferred.includes(issue));
  if (!planIssue && !repairable.length && unsafeIssue) {
    return {
      scheduled: false,
      reason: `${issueCategory(unsafeIssue)} issue is not precisely auto-repairable: ${unsafeIssue.code} @ ${unsafeIssue.path}`,
    };
  }
  const finalShown = await showKanbanTask(finalTaskId, options);
  if (/^delivery_policy:\s*delivery-first\/v1\s*$/m.test(finalShown.task.body || '')) {
    return { scheduled: false, reason: sourceText('deliveryFirstPolicyFillEssentialOmissionsOnceIn') };
  }
  finalShown.task.runs = finalShown.runs;
  const round = reworkRound(finalShown.task.body) + 1;
  const reworkLimit = repairable.some((issue) => TIMING_SEMANTIC_ISSUE_PREFIXES.some((prefix) => issue.code.startsWith(prefix)))
    ? MAX_TIMING_SEMANTIC_REWORK_ROUNDS
    : MAX_AUTOMATIC_REWORK_ROUNDS;
  if (round > reworkLimit) {
    return { scheduled: false, reason: `automatic rework limit reached (${reworkLimit})` };
  }

  const parentById = new Map<string, PromptExportKanbanShowPayload>();
  for (const parentId of finalShown.parents) parentById.set(parentId, await showKanbanTask(parentId, options));
  for (const shown of parentById.values()) shown.task.runs = shown.runs;
  if (planIssue) {
    const rootIds = [...new Set([...parentById.values()].flatMap(shown => shown.parents))];
    const rootId = rootIds.length === 1 ? rootIds[0] : (planIssue.taskId !== finalTaskId ? planIssue.taskId : undefined);
    if (!rootId) return { scheduled: false, reason: sourceText('theDirectorRevisionHasNoUniqueSourceRoot') };
    const root = await showKanbanTask(rootId, options);
    if (root.task.assignee !== 'film-director') return { scheduled: false, reason: sourceText('revisionSourceIsNotADirectorRootTask') };
    if (briefRecord(root.task)?.task_kind !== 'video_prompt') return { scheduled: false, reason: sourceText('automaticDirectorRevisionsApplyOnlyToVerifiedVideo') };
    const previousRound = Number(/^revision_round:\s*(\d+)/m.exec(root.task.body || '')?.[1] || 0);
    if (previousRound >= 2) return { scheduled: false, reason: sourceText('theDirectorHasRevisedTwiceIdentifyUnresolvedPlot') };
    const project = sourceProjectId(finalShown.task);
    const revisionBody = [
      `oxlyc-rework/v1 round=${round} source_task_id=${finalTaskId}${project ? ` project_id=${encodeURIComponent(project)}` : ''}`,
      'stage: director_revision', 'plan_gate: director-plan/v1',
      'task_kind: video_prompt',
      `source_root_task_id: ${rootId}`, `source_final_task_id: ${finalTaskId}`, `revision_round: ${previousRound + 1}`,
      '统一处理本轮剧情、表演、摄影与灯光冲突。读取原根卡和各部门已有问题记录；先裁决再创建依赖新根卡的受影响部门任务和唯一最终合成卡。',
      '此卡就是新的 brief 根卡，不得再建一张 root_orchestration。只调整错误字段及其必要影响，保留用户意图和已通过内容；新的 brief_id 使用本卡 id。',
      '修正结构问题不等于改变剧情。不改时长、镜头或表演时，部门复核保留已有方案；可见性变化须同步摄影和灯光。禁止岗位互相派工、搜索应用源码或重复创建相同任务。',
      ...issues.slice(0, 30).map(issue => `- ${issue.taskId || finalTaskId} ${issue.path}：${issue.message}`),
      '最终卡必须依赖真实部门卡，并把 revision_round 与 source_final_task_id 传递到最终卡；全部任务使用同项目目录。',
    ].join('\n');
    const id = await createProductionCoordinatorTask([
      `${String(root.task.title || rootId)} — 导演统一修订 ${previousRound + 1}/2`, '--body', revisionBody,
      '--assignee', 'film-director', '--created-by', 'oxlyc-production-coordinator',
      '--idempotency-key', `${rootId}:director-revision`, '--max-retries', '1',
      ...inheritedWorkspace(root.task),
    ], options);
    return { scheduled: true, finalTaskId: id, repairedTaskIds: [] };
  }
  const affectedParentIds = new Set(
    repairable
      .filter((issue) => !DIRECTOR_OWNED_CREW_ISSUES.has(issue.code))
      .map((issue) => issue.taskId)
      .filter((taskId): taskId is string => Boolean(taskId && parentById.has(taskId))),
  );
  const directorIssues = repairable.filter(
    (issue) => !issue.taskId || issue.taskId === finalTaskId || DIRECTOR_OWNED_CREW_ISSUES.has(issue.code),
  );
  const unsupported = repairable.filter(
    (issue) =>
      !DIRECTOR_OWNED_CREW_ISSUES.has(issue.code) &&
      issue.taskId &&
      issue.taskId !== finalTaskId &&
      !parentById.has(issue.taskId),
  );
  if (unsupported.length > 0) {
    deferred.push(...unsupported);
  }
  // Do not start a department patch that has no possible successor. Resolve
  // the governing plan first, or surface the precise infrastructure blocker.
  if (deferred.length) return { scheduled: false, reason: sourceText('reworkChainIsIncompleteNotDispatched', { value1: deferred.map(issue => `${issue.code} @ ${issue.path}`).join('; ') }) };
  try {
    directorIssues.push(...finalReworkImpact(finalShown.task,
      new Map([...parentById].filter(([id]) => affectedParentIds.has(id)).map(([id, shown]) => [id, shown.task])), repairable));
  } catch (error) { return { scheduled: false, reason: errorMessage(error) }; }
  if (affectedParentIds.size === 0 && directorIssues.length === 0) {
    return { scheduled: false, reason: "validation did not identify a directly repairable task" };
  }

  const replacementParents = new Map<string, string>();
  const projectMarker = sourceProjectId(finalShown.task);
  // Preflight every scope before creating any replacement. No partial dispatch
  // caused by a malformed source or a later unsafe assignee.
  const manifests = new Map<string, ReturnType<typeof repairManifest>>();
  const lightingProjections = new Map<string, string>();
  for (const parentId of affectedParentIds) {
    const shown = parentById.get(parentId)!;
    if (!shown.task.assignee || ['director', 'film-director'].includes(shown.task.assignee)) {
      deferred.push(...repairable.filter(issue => issue.taskId === parentId));
      affectedParentIds.delete(parentId);
      continue;
    }
    try {
      manifests.set(parentId, repairManifest(shown.task, repairable.filter(issue => issue.taskId === parentId)));
      if (shown.task.assignee === 'gaffer' && shown.task.body?.includes('department_projection: gaffer/v1')) {
        const root = await showKanbanTask(shown.parents[0], options);
        const raw = briefRecord(root.task);
        const brief = raw && normalizeBrief(raw);
        if (!brief) throw new Error('灯光修补缺少权威投影');
        lightingProjections.set(parentId, `lighting_requirement_ids: ${JSON.stringify(lightingRequirementIds(brief, shown.task.body))}`);
      }
    } catch {
      deferred.push(...repairable.filter(issue => issue.taskId === parentId));
      affectedParentIds.delete(parentId);
    }
  }
  let finalManifest: ReturnType<typeof repairManifest> | undefined;
  if (!deferred.length) {
    const localIssues = directorIssues.filter(issue => repairPointer(issue.path));
    // An upstream-only repair needs a deterministic no-content-change final card.
    try {
      finalManifest = localIssues.length ? repairManifest(finalShown.task, localIssues)
        : { ...repairManifest(finalShown.task, [{ code: 'repair', path: 'finalTask.result.schema', message: '' }]), paths: [] };
    } catch (error) {
      if (!affectedParentIds.size) return { scheduled: false, reason: errorMessage(error) };
      deferred.push(...(directorIssues.length ? directorIssues : [{code: 'repair_baseline', path: 'finalTask.result', message: errorMessage(error), taskId: finalTaskId}]));
    }
    if (localIssues.length !== directorIssues.length) deferred.push(...directorIssues.filter(issue => !repairPointer(issue.path)));
  }
  if (deferred.length) return { scheduled: false, reason: sourceText('couldNotCreateACompleteRepairChainNot', { value1: deferred.map(issue => issue.code).join(', ') }) };
  for (const parentId of affectedParentIds) {
    const shown = parentById.get(parentId)!;
    const role = String(shown.task.assignee || "").trim();
    if (!role || role === "film-director" || role === "director") {
      return { scheduled: false, reason: `unsafe department rework assignee for ${parentId}` };
    }
    const taskIssues = repairable.filter((issue) => issue.taskId === parentId);
    const repairBody = [
      `oxlyc-rework/v1 round=${round} source_task_id=${parentId}${projectMarker ? ` project_id=${encodeURIComponent(projectMarker)}` : ""}`,
      ...repairInstructions(manifests.get(parentId)!),
      ...String(shown.task.body || '').split('\n').filter(line => /^(department_projection:|lighting_requirement_ids:)/.test(line)),
      ...(lightingProjections.has(parentId) && !/^lighting_requirement_ids:/m.test(shown.task.body || '') ? [lightingProjections.get(parentId)!] : []),
      ...taskIssues.map((issue) => [
        `- 问题：${issue.code}`,
        `  位置：${issue.path}`,
        `  期望：${issue.expected || issue.message}`,
        `  实际：${issue.actual || "未提供"}`,
        `  repair_scope：${(issue.repairScope || [issue.path]).join(", ")}`,
      ].join("\n")),
      `\n原任务 ${parentId} 的要求保持不变；不要复制或重新执行原任务全文。`,
    ].join("\n");
    const args = [
      `${String(shown.task.title || parentId)} — 自动返工 ${round}/${reworkLimit}`,
      "--body", repairBody,
      "--assignee", role,
      "--created-by", "oxlyc-production-coordinator",
      "--idempotency-key", `oxlyc-rework:${finalTaskId}:${parentId}:${round}`,
      "--max-retries", "2",
      ...inheritedWorkspace(shown.task),
    ];
    for (const rootId of shown.parents) args.push("--parent", rootId);
    replacementParents.set(parentId, await createProductionCoordinatorTask(args, options));
  }

  const finalParents = finalShown.parents.map((parentId) => replacementParents.get(parentId) ?? parentId);
  const finalRepairBody = [
    `oxlyc-rework/v1 round=${round} source_task_id=${finalTaskId}${projectMarker ? ` project_id=${encodeURIComponent(projectMarker)}` : ""}`,
    ...repairInstructions(finalManifest!),
    `crew-repair-parents/v1 ${JSON.stringify(Object.fromEntries(replacementParents))}`,
    ...directorIssues.map((issue) => [
      `- 问题：${issue.code}${issue.taskId ? ` #${issue.taskId}` : ""}`,
      `  位置：${issue.path}`,
      `  期望：${issue.expected || issue.message}`,
      `  实际：${issue.actual || "未提供"}`,
      `  repair_scope：${(issue.repairScope || [issue.path]).join(", ")}`,
    ].join("\n")),
    'stage: final_synthesis',
    `原任务 ${finalTaskId} 的创作要求保持不变；读取新父卡，对允许的提示词字段逐一复核，提交受影响的修改；如复核确认无需变化可提交空 changes。禁止沿用与新部门方案矛盾的旧正文。`,
  ].join("\n");
  const finalArgs = [
    `${String(finalShown.task.title || finalTaskId)} — 自动返工 ${round}/${reworkLimit}`,
    "--body", finalRepairBody,
    "--assignee", "film-director",
    "--created-by", "oxlyc-production-coordinator",
    "--idempotency-key", `oxlyc-rework:${finalTaskId}:final:${round}`,
    "--max-retries", "2",
    ...inheritedWorkspace(finalShown.task),
  ];
  for (const parentId of finalParents) finalArgs.push("--parent", parentId);
  const replacementFinalId = await createProductionCoordinatorTask(finalArgs, options);
  return { scheduled: true, finalTaskId: replacementFinalId, repairedTaskIds: [...replacementParents.values()] };
}

const BOARD_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function expandedPath(value: string, homeDir?: string): string {
  const source = value.trim();
  if (source === "~") return homeDir || os.homedir();
  if (source.startsWith("~/") || source.startsWith("~\\")) {
    return path.resolve(homeDir || os.homedir(), source.slice(2));
  }
  return path.resolve(source);
}

function boardExists(root: string, boardId: string): boolean {
  if (boardId === "default") return true;
  const boardRoot = path.join(root, "kanban", "boards", boardId);
  return fs.existsSync(path.join(boardRoot, "board.json")) || fs.existsSync(path.join(boardRoot, "kanban.db"));
}

/** Mirror Hermes' DB → board env → current selector → default resolution chain. */
export function resolvePromptExportKanbanBoard(
  options: { env?: NodeJS.ProcessEnv; homeDir?: string } = {},
): PromptExportKanbanBoardContext {
  const env = options.env ?? process.env;
  const root = expandedPath(
    String(env.HERMES_KANBAN_HOME || env.HERMES_HOME || hermesRoot(options.homeDir)),
    options.homeDir,
  );
  const selectorPath = path.join(root, "kanban", "current");
  const databaseOverride = String(env.HERMES_KANBAN_DB || "").trim();
  if (databaseOverride) {
    const databasePath = expandedPath(databaseOverride, options.homeDir);
    return {
      boardId: `db-${sha256Text(databasePath.toLowerCase()).slice(0, 16)}`,
      databasePath,
      selectorPath,
    };
  }

  let boardId = String(env.HERMES_KANBAN_BOARD || "").trim();
  if (!BOARD_SLUG.test(boardId) || !boardExists(root, boardId)) boardId = "";
  if (!boardId) {
    try {
      const selected = fs.readFileSync(selectorPath, "utf8").trim();
      if (BOARD_SLUG.test(selected) && boardExists(root, selected)) boardId = selected;
    } catch {
      /* absent selector means default */
    }
  }
  boardId ||= "default";
  return {
    boardId,
    databasePath:
      boardId === "default" ? path.join(root, "kanban.db") : path.join(root, "kanban", "boards", boardId, "kanban.db"),
    selectorPath,
  };
}

export function promptExportKanbanMtimeMs(homeDir?: string, env?: NodeJS.ProcessEnv): number {
  const context = resolvePromptExportKanbanBoard({ homeDir, env });
  let latest = -1;
  for (const filePath of [context.databasePath, `${context.databasePath}-wal`, context.selectorPath]) {
    try {
      latest = Math.max(latest, fs.statSync(filePath).mtimeMs);
    } catch {
      /* absent */
    }
  }
  return latest;
}
