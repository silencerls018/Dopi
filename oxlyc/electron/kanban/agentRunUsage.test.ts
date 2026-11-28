import { describe, expect, it } from "vitest";
import type { AgentWorkStatus } from "./agentWorkStatus";
import { crewRunIdFromTask, summarizeCrewRunUsage } from "./agentRunUsage";

function agent(assignee: string, tasks: AgentWorkStatus["tasks"]): AgentWorkStatus {
  return {
    assignee,
    displayName: assignee,
    status: "done",
    counts: { running: 0, blocked: 0, pending: 0, done: tasks.length },
    tasks,
  };
}

const usage = (totalTokens: number) => ({ inputTokens: totalTokens - 10, outputTokens: 10, totalTokens });

describe("crew run token usage", () => {
  it("reads a stable run id from nested crew contracts", () => {
    expect(crewRunIdFromTask({
      id: "department",
      body: "brief",
      result: JSON.stringify({ schema: "camera-handoff/v1", root_task_id: "root-1" }),
    })).toBe("root-1");
    expect(crewRunIdFromTask({
      id: "root-2",
      body: JSON.stringify({ schema: "crew-root-task/v1", stage: "root_orchestration" }),
      result: null,
    })).toBe("root-2");
  });

  it("keeps repeated executions of the same script separate and retains the previous total", () => {
    const result = summarizeCrewRunUsage([
      agent("film-director", [
        { id: "root-1", title: "first", status: "done", createdAt: 10, body: '{"schema":"crew-root-task/v1","brief_id":"root-1"}', usage: usage(100) },
        { id: "root-2", title: "second", status: "running", createdAt: 20, body: '{"schema":"crew-root-task/v1","brief_id":"root-2"}', usage: usage(40) },
      ]),
      agent("cinematographer", [
        { id: "camera-1", title: "camera", status: "done", createdAt: 11, result: '{"root_task_id":"root-1"}', usage: usage(50) },
        { id: "camera-2", title: "camera", status: "running", createdAt: 21, result: '{"root_task_id":"root-2"}', usage: usage(20) },
      ]),
    ]);

    expect(result.current).toMatchObject({ runId: "root-2", totalTokens: 60, finished: false });
    expect(result.previous).toMatchObject({ runId: "root-1", totalTokens: 150, finished: true });
    expect(result.current?.roles).toEqual(expect.arrayContaining([
      expect.objectContaining({ assignee: "film-director", totalTokens: 40 }),
      expect.objectContaining({ assignee: "cinematographer", totalTokens: 20 }),
    ]));
  });
});
