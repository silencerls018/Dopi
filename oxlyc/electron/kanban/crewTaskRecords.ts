// Read task records from both current and legacy cards, including nested JSON and link metadata.
import { CREW_DEPARTMENTS, type CrewContractIssue, type CrewKanbanTaskLink, type CrewKanbanTaskRow } from "./crewContractTypes";
import { parseBareJsonObject } from "./crewDeliveryNormalization";
import { parseLegacyStoredObject } from "./legacyStoredObject";

export const DEPARTMENTS = new Set<string>(CREW_DEPARTMENTS);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function report(issues: CrewContractIssue[], code: string, path: string, message: string, taskId?: string): void {
  issues.push({ code, path, message, ...(taskId ? { taskId } : {}) });
}

export function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) return null;
  return value.map((item) => String(item).trim());
}

export function parseObjectLike(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value;
  return parseBareJsonObject(value) ?? (typeof value === "string" ? parseLegacyStoredObject(value) : null);
}

export function embeddedJsonRecords(source: string): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  const direct = parseBareJsonObject(source);
  if (direct) records.push(direct);

  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const parsed = parseBareJsonObject(source.slice(start, index + 1));
        if (parsed && !records.includes(parsed)) records.push(parsed);
        start = -1;
      }
    }
  }
  return records;
}

export function findNestedRecord(
  value: unknown,
  predicate: (record: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  if (predicate(value)) return value;
  for (const nested of Object.values(value)) {
    if (isRecord(nested)) {
      const found = findNestedRecord(nested, predicate);
      if (found) return found;
    } else if (Array.isArray(nested)) {
      for (const item of nested) {
        const found = findNestedRecord(item, predicate);
        if (found) return found;
      }
    }
  }
  return null;
}

export function hasStage(task: CrewKanbanTaskRow, metadata: Record<string, unknown>, stage: string): boolean {
  if (task.stage === stage || metadata.stage === stage) return true;
  if (isRecord(metadata.crew_brief) && metadata.crew_brief.stage === stage) return true;
  const body = String(task.body || "");
  // `stage` is a machine token, but director-authored card bodies may append a
  // parenthesized human note or an inline comment. Ignore only those bounded
  // annotations; arbitrary suffixes still fail closed.
  const stageLine = new RegExp(
    `^\\s*stage:\\s*["']?${stage}["']?\\s*(?:[（(][^\\r\\n]*[）)]\\s*)?(?:(?:#|//)[^\\r\\n]*)?$`,
    "m",
  );
  if (stageLine.test(body)) return true;
  const parenthesizedStage = new RegExp(
    `[（(]\\s*stage:\\s*["']?${stage}["']?\\s*[）)]`,
    "m",
  );
  if (parenthesizedStage.test(body)) return true;
  return embeddedJsonRecords(body).some((candidate) =>
    Boolean(findNestedRecord(candidate, (record) => record.stage === stage)),
  );
}

export function hasFinalStage(task: CrewKanbanTaskRow, metadata: Record<string, unknown>): boolean {
  return hasStage(task, metadata, "final_synthesis");
}

/** Shared candidate gate: only explicit final_synthesis cards may reach prompt export. */
export function isCrewFinalSynthesisTask(task: CrewKanbanTaskRow): boolean {
  return hasFinalStage(task, taskMetadata(task));
}

export function taskMetadata(task: CrewKanbanTaskRow): Record<string, unknown> {
  const candidates: unknown[] = [task.metadata, task.completion_metadata, task.latest_run?.metadata];
  if (task.runs?.length) candidates.push(task.runs[task.runs.length - 1]?.metadata);
  for (const candidate of candidates) {
    const parsed = parseObjectLike(candidate);
    if (parsed) return parsed;
  }
  return {};
}

export function parentIdsFor(
  task: CrewKanbanTaskRow,
  links: readonly CrewKanbanTaskLink[],
  issues: CrewContractIssue[],
  pathPrefix = "finalTask",
): string[] {
  const declaredValue = task.parents ?? task.parent_ids;
  const declared = declaredValue == null ? null : stringArray(declaredValue);
  if (declaredValue != null && !declared) {
    report(issues, "parent_links_invalid", `${pathPrefix}.parents`, "parents 必须是非空 task id 数组", task.id);
  }
  const linked = links
    .filter((link) => text(link.child_id ?? link.childId) === task.id)
    .map((link) => text(link.parent_id ?? link.parentId))
    .filter(Boolean);
  if (declared && linked.length > 0 && !sameStringSet(declared, linked)) {
    report(issues, "parent_links_mismatch", "links", `${pathPrefix} 的 parents 与 task_links 不一致`, task.id);
  }
  const selected = declared ?? linked;
  if (new Set(selected).size !== selected.length) {
    report(issues, "parent_links_duplicate", "links", "最终任务存在重复 parent link", task.id);
  }
  return [...new Set(selected)];
}

export function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  return (
    leftSet.size === rightSet.size && leftSet.size === left.length && [...leftSet].every((item) => rightSet.has(item))
  );
}
