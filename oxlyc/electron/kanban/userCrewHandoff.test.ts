import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { submitUserCrewRevision, type UserCrewRevisionOptions } from "./userCrewRevision";
import type { HermesDesktopApiRequest } from "../ai/hermes/client";
import { sha256Text } from "./promptExport";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-handoff-"));
  roots.push(root);
  const input = {
    projectId: "project-1", projectRoot: root, originRole: "screenwriter",
    requestId: "request-1", sessionId: "session-1", messageId: "message-1",
    userRequest: "把修改意见发给导演", departmentProposal: "调整第三场结尾，影响总时长。",
  };
  const comments: Array<{ body: string }> = [];
  const task = { id: "director-live", title: "第三场导演合成", assignee: "film-director", status: "running" };
  let rows = [task];
  const api = vi.fn(async (request: HermesDesktopApiRequest) => {
    expect(request.path).toContain("board=oxlyc-project-1");
    if (request.method === "GET") return { task, comments };
    comments.push(request.body as { body: string });
    return { ok: true };
  });
  const options: UserCrewRevisionOptions = {
    ledgerPath: path.join(root, "ledger.json"),
    resolveProjectBoard: () => ({ boardId: "oxlyc-project-1", databasePath: path.join(root, "kanban.db") }),
    listTasks: vi.fn(async () => rows), requestBoardApi: api,
    runCli: vi.fn(async () => { throw new Error("No new worker should be created"); }),
  };
  return { input, options, task, comments, api, rows: (next: typeof rows) => { rows = next; } };
}

describe("department feedback to a director in progress", () => {
  it("stores the complete feedback on the active task without requiring an exported result", async () => {
    const { input, options, comments } = setup();
    expect(await submitUserCrewRevision(input, options)).toEqual({ ok: true, taskId: "director-live", delivery: "task_note" });
    expect(comments[0].body).toContain(input.departmentProposal);
    expect(comments[0].body).toContain(input.userRequest);
    expect(options.runCli).not.toHaveBeenCalled();
  });
  it.each(["ready", "inbox", "scheduled"])("records input for a %s task without restarting it", async (status) => {
    const fixture = setup();
    fixture.task.status = status;
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: true, delivery: "task_note" });
    expect(fixture.options.runCli).not.toHaveBeenCalled();
  });
  it("does not mistake an old blocked director card for an active worker", async () => {
    const fixture = setup();
    fixture.task.status = "blocked";
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, error: expect.stringContaining("旧任务已暂停") });
    expect(fixture.api).not.toHaveBeenCalled();
    expect(fixture.comments).toHaveLength(0);
  });
  it("reports when a previously submitted target has paused instead of replaying a misleading success", async () => {
    const fixture = setup();
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: true });
    fixture.task.status = "blocked";
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, error: expect.stringContaining("留言不会自动恢复") });
    expect(fixture.comments).toHaveLength(1);
  });
  it("ignores a blocked historical version when there is a live replacement", async () => {
    const fixture = setup();
    fixture.rows([{ ...fixture.task, id: "old-final", status: "blocked" }, fixture.task]);
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: true, taskId: "director-live" });
  });
  it("allows a user-selected replacement after the original recipient pauses", async () => {
    const fixture = setup();
    await submitUserCrewRevision(fixture.input, fixture.options);
    fixture.task.status = "blocked";
    const replacement = { ...fixture.task, id: "new-director", status: "running" };
    fixture.rows([fixture.task, replacement]);
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, targets: [{ taskId: replacement.id }] });
    const newComments: unknown[] = [];
    fixture.options.requestBoardApi = async (request) => {
      expect(request.path).toContain(replacement.id);
      if (request.method === "GET") return { task: replacement, comments: newComments };
      newComments.push(request.body);
      return { ok: true };
    };
    expect(await submitUserCrewRevision({ ...fixture.input, targetTaskId: replacement.id }, fixture.options)).toMatchObject({ ok: true, taskId: replacement.id });
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: true, taskId: replacement.id });
    expect(fixture.comments).toHaveLength(1);
    expect(newComments).toHaveLength(1);
  });
  it("does not post when the director pauses between target selection and submission", async () => {
    const fixture = setup();
    fixture.options.requestBoardApi = vi.fn(async () => ({ task: { ...fixture.task, status: "blocked" }, comments: [] }));
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, error: expect.stringContaining("刚刚暂停") });
    expect(fixture.options.requestBoardApi).toHaveBeenCalledTimes(1);
    expect(fixture.comments).toHaveLength(0);
  });
  it("explains rejected delivery when no current director can receive the feedback", async () => {
    const fixture = setup();
    fixture.task.status = "blocked";
    fs.writeFileSync(fixture.options.ledgerPath, JSON.stringify({ schema: "prompt-export-ledger/v2", updatedAt: 1, entries: [{
      boardId: "oxlyc-project-1", projectId: "project-1", taskId: "new-final", resultHash: "hash",
      sessionId: "director-session", state: "rejected", updatedAt: 1, destinations: {}, attempts: 0,
    }] }));
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, error: expect.stringContaining("最新导演结果未通过交付检查") });
    expect(fixture.api).not.toHaveBeenCalled();
    expect(fixture.options.runCli).not.toHaveBeenCalled();
  });
  it("deduplicates concurrent automatic and manual submissions and a later retry", async () => {
    const { input, options, comments, rows } = setup();
    const results = await Promise.all([submitUserCrewRevision(input, options), submitUserCrewRevision(input, options)]);
    rows([]);
    expect(await submitUserCrewRevision(input, options)).toEqual(results[0]);
    expect(comments).toHaveLength(1);
  });
  it.each(["done", "blocked"])("reconciles an uncertain POST against the same task even after it becomes %s", async (status) => {
    const { input, options, comments, task, api } = setup();
    const normal = options.requestBoardApi!;
    options.requestBoardApi = async (request) => {
      const result = await normal(request);
      if (request.method === "POST") throw new Error("response connection lost");
      return result;
    };
    expect(await submitUserCrewRevision(input, options)).toMatchObject({ ok: false });
    task.status = status;
    expect(await submitUserCrewRevision(input, options)).toMatchObject({ ok: true, taskId: task.id });
    expect(comments).toHaveLength(1);
    expect(api.mock.calls.filter(([request]) => request.method === "POST")).toHaveLength(1);
  });
  it("asks for a destination when two director jobs are active", async () => {
    const fixture = setup();
    fixture.rows([fixture.task, { ...fixture.task, id: "other-director", title: "另一场导演任务" }]);
    const result = await submitUserCrewRevision(fixture.input, fixture.options);
    expect(result).toMatchObject({ ok: false, targets: [{ taskId: "director-live" }, { taskId: "other-director" }] });
    expect(fixture.api).not.toHaveBeenCalled();
    expect(await submitUserCrewRevision({ ...fixture.input, targetTaskId: fixture.task.id }, fixture.options)).toMatchObject({ ok: true });
  });
  it("rejects a target that is not a director in this project board", async () => {
    const fixture = setup();
    expect(await submitUserCrewRevision({ ...fixture.input, targetTaskId: "another-project-task" }, fixture.options)).toMatchObject({ ok: false });
    expect(fixture.api).not.toHaveBeenCalled();
  });
  it("rejects changed content under an already used message id", async () => {
    const fixture = setup();
    await submitUserCrewRevision(fixture.input, fixture.options);
    expect(await submitUserCrewRevision({ ...fixture.input, departmentProposal: "different" }, fixture.options)).toMatchObject({ ok: false });
    expect(fixture.comments).toHaveLength(1);
  });
  it("does not send to an ended job when its exported result is not ready", async () => {
    const fixture = setup();
    fixture.options.requestBoardApi = async () => ({ task: { ...fixture.task, status: "done" }, comments: [] });
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, error: expect.stringContaining("所选导演任务已结束") });
    expect(fixture.options.runCli).not.toHaveBeenCalled();
  });
  it("keeps a failed completed-result revision on its original route when a new job appears", async () => {
    const fixture = setup();
    fixture.rows([]);
    const result = "director final";
    fs.writeFileSync(fixture.options.ledgerPath, JSON.stringify({ schema: "prompt-export-ledger/v2", updatedAt: 1, entries: [{
      boardId: "oxlyc-project-1", projectId: "project-1", taskId: "final-1", resultHash: sha256Text(result),
      sessionId: "director-session",
      state: "complete", updatedAt: 1, destinations: {}, attempts: 0,
    }] }));
    let creates = 0;
    fixture.options.runCli = vi.fn(async (args) => {
      if (args.includes("show")) return { code: 0, stderr: "", stdout: JSON.stringify({ task: { id: "final-1", status: "done", result }, parents: [], runs: [] }) };
      creates++;
      if (creates === 1) throw new Error("lost create response");
      return { code: 0, stderr: "", stdout: JSON.stringify({ id: "revision-1" }) };
    });
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: false, error: expect.stringContaining("lost create response") });
    fixture.rows([fixture.task]);
    expect(await submitUserCrewRevision(fixture.input, fixture.options)).toMatchObject({ ok: true, taskId: "revision-1", sourceFinalTaskId: "final-1" });
    expect(fixture.api).not.toHaveBeenCalled();
  });
});
