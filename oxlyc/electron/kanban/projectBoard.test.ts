import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  listProjectBoards,
  projectBoardContext,
  projectBoardDataMtimeMs,
  projectBoardId,
  projectBoardMtimeMs,
  removeProjectBoard,
} from "./projectBoard";

const previousHermesHome = process.env.HERMES_HOME;

afterEach(() => {
  if (previousHermesHome === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = previousHermesHome;
});

describe("project Board isolation", () => {
  it("uses a stable ASCII slug while preserving a Chinese display name", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-board-"));
    process.env.HERMES_HOME = root;
    const board = projectBoardContext("项目-雨夜重逢", { projectName: "雨夜重逢" });
    expect(board.boardId).toMatch(/^oxlyc-[a-f0-9]{20}$/);
    expect(board.boardId).toBe(projectBoardId("项目-雨夜重逢"));
    expect(board.projectName).toBe("雨夜重逢");
    expect(board.databasePath).toContain(path.join("kanban", "boards", board.boardId, "kanban.db"));
  });

  it("enumerates only oxlyc boards with explicit project metadata", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-board-list-"));
    process.env.HERMES_HOME = root;
    const board = projectBoardContext("p-1", { projectName: "中文项目名" });
    fs.mkdirSync(board.boardRoot, { recursive: true });
    fs.writeFileSync(path.join(board.boardRoot, "board.json"), JSON.stringify({ name: "中文项目名", project_id: "p-1" }));
    fs.writeFileSync(board.databasePath, "db");
    const unrelated = path.join(root, "kanban", "boards", "external-board");
    fs.mkdirSync(unrelated, { recursive: true });
    fs.writeFileSync(path.join(unrelated, "board.json"), JSON.stringify({ name: "External" }));

    expect(listProjectBoards()).toEqual([expect.objectContaining({ boardId: board.boardId, projectId: "p-1", projectName: "中文项目名" })]);
    expect(projectBoardMtimeMs()).toBeGreaterThan(0);
    const dataMtime = projectBoardDataMtimeMs();
    fs.mkdirSync(board.workerLogsRoot, { recursive: true });
    const usageLog = path.join(board.workerLogsRoot, "worker.usage.jsonl");
    fs.writeFileSync(usageLog, "{}\n");
    const future = new Date(Date.now() + 60_000);
    fs.utimesSync(usageLog, future, future);
    expect(projectBoardMtimeMs()).toBeGreaterThan(dataMtime);
    expect(projectBoardDataMtimeMs()).toBe(dataMtime);
  });

  it("removes only the selected project Board and never the shared default Board", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-board-delete-"));
    process.env.HERMES_HOME = root;
    const board = projectBoardContext("p-delete");
    fs.mkdirSync(board.boardRoot, { recursive: true });
    fs.writeFileSync(board.databasePath, "db");
    expect(removeProjectBoard("p-delete")).toBe(true);
    expect(fs.existsSync(board.boardRoot)).toBe(false);
    expect(removeProjectBoard("local")).toBe(false);
    expect(fs.existsSync(root)).toBe(true);
  });
});
