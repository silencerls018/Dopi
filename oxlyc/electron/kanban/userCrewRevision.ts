import path from "node:path";
import { handoffToActiveDirector, type CrewHandoffOptions, type DirectorHandoffTarget } from "./userCrewHandoff";

import { sha256Text } from "./promptExport";
import { readPromptExportLedger } from "./promptExportLedger";
import { projectBoardContext } from "./projectBoard";
import {
  createProductionCoordinatorTask,
  showKanbanTask,
  type PromptExportCliOptions,
} from "./promptExportRuntime";

const SUPPORTED_ORIGIN_ROLES = new Set(["cinematographer", "gaffer", "screenwriter", "production-designer"]);
const MAX_REQUEST_LENGTH = 20_000;
const MAX_PROPOSAL_LENGTH = 120_000;

export type UserCrewRevisionSubmission = {
  projectId: string;
  projectRoot: string;
  originRole: string;
  requestId: string;
  messageId: string;
  sessionId: string;
  userRequest: string;
  departmentProposal: string;
  targetTaskId?: string;
};

export type UserCrewRevisionResult =
  | { ok: true; taskId: string; sourceFinalTaskId?: string; delivery?: "task_note" }
  | { ok: false; error: string; targets?: DirectorHandoffTarget[] };

export type UserCrewRevisionOptions = PromptExportCliOptions & CrewHandoffOptions & {
  ledgerPath: string;
  resolveProjectBoard?: (projectId: string) => { boardId: string; databasePath: string };
};

function normalizedOriginRole(value: string): string {
  const role = value.trim().toLowerCase();
  return role === "art-director" ? "production-designer" : role;
}

function safeSegment(value: string): string {
  return encodeURIComponent(value.trim()).replace(/%/g, "_").slice(0, 120);
}

function validateSubmission(input: UserCrewRevisionSubmission): string | null {
  if (!input.projectId.trim() || input.projectId === "local") return "局部修订需要打开一个已保存的项目";
  if (!path.isAbsolute(input.projectRoot)) return "找不到当前项目目录";
  if (!SUPPORTED_ORIGIN_ROLES.has(normalizedOriginRole(input.originRole))) return "当前角色不能提交部门修订";
  if (!input.messageId.trim() || !input.requestId.trim()) return "修订消息标识不完整";
  if (!input.userRequest.trim()) return "找不到这份方案对应的用户修改要求";
  if (!input.departmentProposal.trim()) return "当前回复没有可提交的方案";
  if (input.userRequest.length > MAX_REQUEST_LENGTH) return "用户修改要求过长，无法安全提交";
  if (input.departmentProposal.length > MAX_PROPOSAL_LENGTH) return "部门方案过长，无法安全提交";
  return null;
}

export async function submitUserCrewRevision(
  input: UserCrewRevisionSubmission,
  options: UserCrewRevisionOptions,
): Promise<UserCrewRevisionResult> {
  const validationError = validateSubmission(input);
  if (validationError) return { ok: false, error: validationError };

  const originRole = normalizedOriginRole(input.originRole);
  const board = options.resolveProjectBoard?.(input.projectId) ?? projectBoardContext(input.projectId, {
    homeDir: options.homeDir,
  });
  if (!board.boardId || board.boardId === "default" || !path.isAbsolute(board.databasePath)) {
    return { ok: false, error: "找不到当前项目的导演任务看板" };
  }
  const boardCliOptions: PromptExportCliOptions = {
    ...options,
    env: {
      ...(options.env ?? process.env),
      HERMES_KANBAN_DB: board.databasePath,
    },
  };
  return handoffToActiveDirector(input, { ...options, ...boardCliOptions }, board.boardId, async (sourceTaskId, reserveSource) => {
    const ledger = readPromptExportLedger(options.ledgerPath).ledger;
    const sourceEntry = ledger.entries
      .filter(
        (entry) =>
          entry.projectId === input.projectId &&
          entry.boardId === board.boardId &&
          (!sourceTaskId || entry.taskId === sourceTaskId) &&
          entry.state === "complete",
      )
      .sort((left, right) => right.updatedAt - left.updatedAt)[0];
    const latestEntry = ledger.entries.filter((entry) => entry.projectId === input.projectId && entry.boardId === board.boardId)
      .sort((left, right) => right.updatedAt - left.updatedAt)[0];
    if (!sourceEntry && latestEntry?.state === "rejected") return { ok: false, error: "最新导演结果未通过交付检查，目前还不能基于它提交出稿修订。请先处理导演工作流的阻塞；本回复中的意见仍然保留。" };
    if (!sourceEntry) return { ok: false, error: sourceTaskId
      ? "所选导演任务已结束，但还没有可修订的导出结果；意见已保留在本回复中，请等待导演出稿后再提交"
      : "当前项目没有可接收意见的导演任务或已完成结果，请先启动导演任务" };

    let source;
    try {
      source = await showKanbanTask(sourceEntry.taskId, boardCliOptions);
    } catch (error) {
      return { ok: false, error: `无法读取原导演结果：${error instanceof Error ? error.message : String(error)}` };
    }
    const sourceResult = String(source.task.result || "");
    if (!new Set(["done", "archived"]).has(String(source.task.status || "").toLowerCase()) || !sourceResult.trim()) {
      return { ok: false, error: "原导演结果尚未完成，不能提交局部修订" };
    }
    if (sha256Text(sourceResult) !== sourceEntry.resultHash) {
      return { ok: false, error: "原导演结果已发生变化，请刷新后重新提交" };
    }

    const projectMarker = encodeURIComponent(input.projectId);
    const sourceMarker = encodeURIComponent(sourceEntry.taskId);
    const hashMarker = encodeURIComponent(sourceEntry.resultHash);
    const requestRecord = {
      schema: "crew-user-rework-request/v1",
      origin_role: originRole,
      origin_work_completed: true,
      redispatch_origin_role: "forbidden",
      request_id: input.requestId,
      message_id: input.messageId,
      source_session_id: input.sessionId,
      user_request: input.userRequest.trim(),
      department_proposal: input.departmentProposal.trim(),
    };
    const body = [
      `crew-user-rework/v1 project_id=${projectMarker} source_task_id=${sourceMarker} source_result_hash=${hashMarker}`,
      "stage: final_synthesis",
      "revision_mode: user_department_handoff",
      `origin_role: ${originRole}`,
      "origin_work_completed: true",
      "redispatch_origin_role: forbidden",
      "正式交接已由来源部门在用户对话中完成。严禁重新派回来源部门。",
      "只读取当前卡、唯一 parent（原最终结果）以及下方交接；禁止 kanban_list、无目标 kanban_show、A2A、terminal、全盘搜索和默认读取全部 reference。",
      "在旧最终结果基础上只修改本次交接直接影响的内容；其他内容保持不变。输出完整最终包，不得只输出补丁。",
      `revision_request_json: ${JSON.stringify(requestRecord)}`,
    ].join("\n");
    const idempotencyKey = [
      "oxlyc-user-rework",
      safeSegment(input.projectId),
      safeSegment(input.sessionId || input.requestId),
      safeSegment(input.messageId),
    ].join(":");
    const roleLabels: Record<string, string> = {
      cinematographer: "摄影",
      gaffer: "灯光",
      screenwriter: "编剧",
      "production-designer": "美术",
    };
    try {
      reserveSource(sourceEntry.taskId);
      const taskId = await createProductionCoordinatorTask(
        [
          `导演局部合成：${roleLabels[originRole] || originRole}修订`,
          "--body", body,
          "--assignee", "film-director",
          "--created-by", "oxlyc-user-revision-coordinator",
          "--idempotency-key", idempotencyKey,
          "--max-retries", "2",
          "--max-runtime", "15m",
          "--workspace", `dir:${path.resolve(input.projectRoot)}`,
          "--parent", sourceEntry.taskId,
          "--skill", "film-directing",
        ],
        boardCliOptions,
      );
      return { ok: true, taskId, sourceFinalTaskId: sourceEntry.taskId };
    } catch (error) {
      return { ok: false, error: `导演修订卡创建失败：${error instanceof Error ? error.message : String(error)}` };
    }
  });
}
