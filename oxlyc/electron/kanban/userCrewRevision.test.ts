import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { sha256Text } from "./promptExport";
import { submitUserCrewRevision } from "./userCrewRevision";

const tempRoots: string[] = [];

function tempDir(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-user-revision-"));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("submitUserCrewRevision", () => {
  it("creates one idempotent director card from the completed department reply without A2A or redispatch", async () => {
    const root = tempDir();
    const ledgerPath = path.join(root, "ledger.json");
    const boardDatabasePath = path.join(root, "boards", "project-1", "kanban.db");
    fs.mkdirSync(path.dirname(boardDatabasePath), { recursive: true });
    fs.writeFileSync(boardDatabasePath, "db");
    const sourceResult = JSON.stringify({ schema: "final-prompt/v1", script_title: "片名", first_actor: "甲", prompt: "旧提示词" });
    fs.writeFileSync(ledgerPath, JSON.stringify({
      schema: "prompt-export-ledger/v2",
      updatedAt: 1,
      entries: [{
        boardId: "oxlyc-project-1",
        taskId: "t_final",
        projectId: "project-1",
        sessionId: "oxlyc:role:project-1:film-director:creation:active",
        resultHash: sha256Text(sourceResult),
        state: "complete",
        destinations: {},
        attempts: 0,
        updatedAt: 10,
      }],
    }));
    const calls: string[][] = [];
    const result = await submitUserCrewRevision(
      {
        projectId: "project-1",
        projectRoot: root,
        originRole: "gaffer",
        requestId: "request-1",
        messageId: "assistant-9",
        sessionId: "oxlyc:workbench:project-1:creation:gaffer:thread-1",
        userRequest: "把主光改成月光",
        departmentProposal: "主光改为窗外冷月光，室内钨丝灯只保留轮廓。",
      },
      {
        ledgerPath,
        listTasks: async () => [],
        resolveProjectBoard: () => ({ boardId: "oxlyc-project-1", databasePath: boardDatabasePath }),
        runCli: async (args, injected) => {
          expect(injected?.env?.HERMES_KANBAN_DB).toBe(boardDatabasePath);
          calls.push(args);
          if (args.includes("show")) {
            return {
              code: 0,
              stderr: "",
              stdout: JSON.stringify({
                task: { id: "t_final", assignee: "film-director", status: "done", result: sourceResult },
                parents: ["t_camera", "t_light"],
                runs: [],
              }),
            };
          }
          return { code: 0, stderr: "", stdout: JSON.stringify({ id: "t_revision" }) };
        },
      },
    );

    expect(result).toEqual({ ok: true, taskId: "t_revision", sourceFinalTaskId: "t_final" });
    const create = calls.find((args) => args.includes("create"));
    expect(create).toContain("film-director");
    expect(create).toContain("t_final");
    expect(create?.join(" ")).toContain("crew-user-rework/v1");
    expect(create?.join(" ")).toContain("redispatch_origin_role: forbidden");
    expect(create?.join(" ")).not.toContain("a2a");
    expect(create?.join(" ")).not.toContain("--assignee gaffer");
  });

  it("fails closed when the project has no completed exported final", async () => {
    const root = tempDir();
    const ledgerPath = path.join(root, "ledger.json");
    fs.writeFileSync(ledgerPath, JSON.stringify({ schema: "prompt-export-ledger/v2", updatedAt: 0, entries: [] }));
    await expect(submitUserCrewRevision(
      {
        projectId: "project-1",
        projectRoot: root,
        originRole: "art-director",
        requestId: "request-1",
        messageId: "assistant-1",
        sessionId: "session-1",
        userRequest: "换成红色外套",
        departmentProposal: "外套调整为暗红色。",
      },
      {
        ledgerPath,
        listTasks: async () => [],
        resolveProjectBoard: () => ({ boardId: "oxlyc-project-1", databasePath: path.join(root, "kanban.db") }),
        runCli: async () => ({ code: 1, stdout: "", stderr: "must not run" }),
      },
    )).resolves.toEqual({ ok: false, error: "当前项目没有可接收意见的导演任务或已完成结果，请先启动导演任务" });
  });

  it("rejects a completed ledger entry from a different Board even when project ids match", async () => {
    const root = tempDir();
    const ledgerPath = path.join(root, "ledger.json");
    fs.writeFileSync(ledgerPath, JSON.stringify({
      schema: "prompt-export-ledger/v2",
      updatedAt: 1,
      entries: [{
        boardId: "default",
        taskId: "t_legacy",
        projectId: "project-1",
        sessionId: "legacy",
        resultHash: "hash",
        state: "complete",
        destinations: {},
        attempts: 0,
        updatedAt: 10,
      }],
    }));
    let cliCalled = false;
    const result = await submitUserCrewRevision(
      {
        projectId: "project-1",
        projectRoot: root,
        originRole: "cinematographer",
        requestId: "request-1",
        messageId: "assistant-1",
        sessionId: "session-1",
        userRequest: "调整构图",
        departmentProposal: "改为低机位。",
      },
      {
        ledgerPath,
        listTasks: async () => [],
        resolveProjectBoard: () => ({ boardId: "oxlyc-project-1", databasePath: path.join(root, "project.db") }),
        runCli: async () => {
          cliCalled = true;
          return { code: 1, stdout: "", stderr: "must not run" };
        },
      },
    );
    expect(result).toEqual({ ok: false, error: "当前项目没有可接收意见的导演任务或已完成结果，请先启动导演任务" });
    expect(cliCalled).toBe(false);
  });
});
