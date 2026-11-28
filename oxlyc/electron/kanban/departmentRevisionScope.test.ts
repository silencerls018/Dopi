import { describe, expect, it, vi } from "vitest";

import {
  classifyDepartmentRevisionScope,
  resolveDepartmentRevisionScope,
  type DepartmentRevisionScopeInput,
} from "./departmentRevisionScope";
import type { CrewKanbanTaskRow } from "./crewContractTypes";

const scene = (code: string, title = `${code} 雨夜重逢`) => ({ code, title, heading: title });
const input = (partial: Partial<DepartmentRevisionScopeInput> = {}): DepartmentRevisionScopeInput => ({
  projectId: "project-1",
  roleId: "gaffer",
  userRequest: "把这场戏的灯光改一下",
  currentScene: scene("1-7"),
  ...partial,
});
const task = (partial: Partial<CrewKanbanTaskRow> = {}): CrewKanbanTaskRow => ({
  id: "t-light-17",
  title: "灯光 handoff：1-7 雨夜重逢（CUT-01，8s）",
  assignee: "gaffer",
  status: "done",
  body: "scene_code: 1-7",
  result: '{"schema":"lighting-handoff/v2"}',
  completed_at: 200,
  ...partial,
});

describe("department revision scene scope", () => {
  it("continues directly and returns the existing result when the current scene matches", () => {
    const result = classifyDepartmentRevisionScope([task()], input());
    expect(result).toMatchObject({
      ok: true,
      decision: "current",
      currentSceneLabel: "1-7 雨夜重逢",
      task: { taskId: "t-light-17", label: "1-7" },
    });
    if (result.ok && result.decision === "current") {
      expect(result.task?.context).toContain("lighting-handoff/v2");
    }
  });

  it("asks for a choice when the open scene has no result but a previous scene does", () => {
    const previous = task({
      id: "t-light-11",
      title: "灯光 handoff：1-1 站台等待（CUT-01，8s）",
      body: "scene_code: 1-1",
      completed_at: 300,
    });
    expect(classifyDepartmentRevisionScope([previous], input({ currentScene: scene("1-3", "1-3 室内清晨") }))).toMatchObject({
      ok: true,
      decision: "ambiguous",
      currentSceneLabel: "1-3 室内清晨",
      previousTask: { taskId: "t-light-11", label: "1-1" },
    });
  });

  it("matches a same-scene task by scene title when its title omitted the scene code", () => {
    const sameScene = task({
      title: "灯光 handoff：雨夜重逢（CUT-01，8s）",
      body: "本卡为灯光部门投影",
    });
    expect(classifyDepartmentRevisionScope([sameScene], input())).toMatchObject({
      ok: true,
      decision: "current",
      task: { taskId: "t-light-17" },
    });
  });

  it("does not treat another department's completed task as the current role's history", () => {
    const photography = task({ assignee: "cinematographer", title: "摄影 handoff：1-7 雨夜重逢" });
    expect(classifyDepartmentRevisionScope([photography], input())).toEqual({
      ok: true,
      decision: "current",
      currentSceneLabel: "1-7 雨夜重逢",
    });
  });

  it("does not scan the Board for ordinary chat or an explicitly named scene", async () => {
    const listTasks = vi.fn(async () => [task()]);
    await expect(resolveDepartmentRevisionScope(input({ userRequest: "这场灯光为什么这样设计？" }), { listTasks }))
      .resolves.toEqual({ ok: true, decision: "not_applicable" });
    await expect(resolveDepartmentRevisionScope(input({ userRequest: "修改 1-1 的灯光" }), { listTasks }))
      .resolves.toEqual({ ok: true, decision: "not_applicable" });
    expect(listTasks).not.toHaveBeenCalled();
  });
});
