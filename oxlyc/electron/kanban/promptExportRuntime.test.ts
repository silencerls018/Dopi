import { describe, expect, it } from "vitest";

import { requestProductionCrewRework, validateProductionCrewCandidate } from "./promptExportRuntime";

function shown(task: Record<string, unknown>, parents: string[] = []) {
  return { task: { result: '{"schema":"test","status":"complete"}', ...task }, parents, runs: [] };
}

describe("production crew directed rework", () => {
  it('does not export stale final prose after changing a department creative field', async () => {
    const calls: string[][] = [];
    const payloads: Record<string, unknown> = {
      t_final: shown({ id: 't_final', assignee: 'film-director', body: 'stage: final_synthesis', result: '{"schema":"final-prompt/v1","prompt":"保留原有内容，只修改摄影影响"}' }, ['t_camera']),
      t_camera: shown({ id: 't_camera', assignee: 'cinematographer', result: '{"cuts":[{"cut_id":"CUT01","duration":5}]}' }, ['t_root']),
    };
    const result = await requestProductionCrewRework('t_final', [
      {code:'handoff_cut_duration', path:'parent.result.cuts[0].duration', taskId:'t_camera', message:'时长必须为4秒'},
    ], {runCli: async args => {
      calls.push(args);
      return {code:0, stderr:'', stdout:JSON.stringify(args.includes('show') ? payloads[String(args.at(-2))] : {id:args.includes('cinematographer') ? 't_camera_repair' : 't_final_repair'})};
    }});
    expect(result).toMatchObject({scheduled:true, repairedTaskIds:['t_camera_repair'], finalTaskId:'t_final_repair'});
    const creates = calls.filter(args => args.includes('create'));
    expect(creates).toHaveLength(2);
    expect(creates[1]).toContain('t_camera_repair');
    expect(creates[1].join('\n')).toContain('/result/prompt');
    expect(creates[1].join('\n')).toContain('upstream_prompt_review');
  });
  it('routes plan failures to one director revision before spending work on departments', async () => {
    const calls: string[][] = [];
    const payloads: Record<string, unknown> = {
      t_final: shown({ id: 't_final', assignee: 'film-director', body: 'stage: final_synthesis' }, ['t_camera']),
      t_camera: shown({ id: 't_camera', assignee: 'cinematographer', body: 'brief' }, ['t_root']),
      t_root: shown({ id: 't_root', assignee: 'film-director', body: 'stage: root_orchestration', result:'{"schema":"director-plan/v1","brief":{"schema":"crew-brief/v3","task_kind":"video_prompt"}}',workspace_kind:'dir',workspace_path:'D:/project' }),
    };
    const result = await requestProductionCrewRework('t_final', [
      { code: 'root_stage', path: 'rootTask.body', taskId: 't_root', message: 'wrong stage', category: 'contract', autoRework: false },
      { code: 'handoff_status', path: 'parent.result.status', taskId: 't_camera', message: 'wrong status' },
    ], { runCli: async args => {
      calls.push(args);
      return {code:0, stderr:'', stdout: JSON.stringify(args.includes('show') ? payloads[String(args.at(-2))] : {id:'t_camera_repair'})};
    }});
    expect(result).toMatchObject({scheduled:true, repairedTaskIds:[]});
    const creates = calls.filter(args => args.includes('create'));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toContain('film-director');
    expect(creates[0]).toContain('t_root:director-revision');
    expect(creates[0]).toContain('dir:D:/project');
    expect(creates[0].join('\n')).toContain('source_root_task_id: t_root');
    expect(creates[0].join('\n')).toContain('wrong stage');
  });
  it("stops after two automatic rework rounds", async () => {
    const calls: string[][] = [];
    const result = await requestProductionCrewRework(
      "t_final",
      [{ code: "final_result_schema", path: "finalTask.result.schema", message: "wrong schema", taskId: "t_final" }],
      {
        runCli: async (args) => {
          calls.push(args);
          return {
            code: 0,
            stdout: JSON.stringify({
              task: {
                id: "t_final",
                body: "oxlyc-rework/v1 round=2 source_task_id=t_previous\nstage: final_synthesis",
                assignee: "film-director",
              },
              parents: [],
              runs: [],
            }),
            stderr: "",
          };
        },
      },
    );

    expect(result).toEqual({ scheduled: false, reason: "automatic rework limit reached (2)" });
    expect(calls.filter((args) => args.includes("create"))).toHaveLength(0);
  });

  it("allows at most one automatic semantic timing repair", async () => {
    const result = await requestProductionCrewRework(
      "t_final",
      [{
        code: "coverage_visible_subject", path: "brief.coverage_plan[0].visual_subjects",
        message: "listener missing", taskId: "t_final", category: "content", autoRework: true,
      }],
      {
        runCli: async () => ({
          code: 0,
          stdout: JSON.stringify({
            task: { id: "t_final", body: "oxlyc-rework/v1 round=1 source_task_id=t_previous", assignee: "film-director" },
            parents: [], runs: [],
          }),
          stderr: "",
        }),
      },
    );
    expect(result).toEqual({ scheduled: false, reason: "automatic rework limit reached (1)" });
  });

  it("opens one director plan revision for an unresolved cross-department decision", async () => {
    const calls: string[][] = [];
    const payloads: Record<string, unknown> = {
      t_final: shown(
        {
          id: "t_final",
          title: "导演最终合成",
          body: "stage: final_synthesis",
          assignee: "film-director",
          session_id: "oxlyc:role:project-1:film-director:creation:active",
        },
        ["t_camera"],
      ),
      t_camera: shown({ id: "t_camera", title: "摄影交付", body: "brief", assignee: "cinematographer" }, ["t_root"]),
      t_root: shown({ id: 't_root', assignee: 'film-director', body: 'stage: root_orchestration', result:'{"schema":"director-plan/v1","brief":{"schema":"crew-brief/v3","task_kind":"video_prompt"}}' }),
    };
    const result = await requestProductionCrewRework(
      "t_final",
      [
        {
          code: "unresolved_director_decision",
          path: "finalTask.metadata.resolutions",
          message: "director must decide",
          taskId: "t_camera",
        },
      ],
      {
        runCli: async (args) => {
          calls.push(args);
          if (args.includes("show")) return { code: 0, stdout: JSON.stringify(payloads[String(args.at(-2))]), stderr: "" };
          return { code: 0, stdout: JSON.stringify({ id: "t_final_rework" }), stderr: "" };
        },
      },
    );

    expect(result).toEqual({ scheduled: true, finalTaskId: "t_final_rework", repairedTaskIds: [] });
    const creates = calls.filter((args) => args.includes("create"));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toContain("film-director");
    expect(creates[0]).toContain("t_root:director-revision");
    expect(creates[0].join("\n")).toContain("stage: director_revision");
    expect(creates[0]).not.toContain("--parents");
    expect(creates[0].join("\n")).toContain("project_id=project-1");
  });

  it("carries the encoded project id through later rework rounds", async () => {
    const calls: string[][] = [];
    await requestProductionCrewRework(
      "t_final_rework_1",
      [{ code: "final_result_schema", path: "finalTask.result.schema", message: "bad schema", taskId: "t_final_rework_1" }],
      {
        runCli: async (args) => {
          calls.push(args);
          if (args.includes("show")) {
            return {
              code: 0,
              stdout: JSON.stringify({
                task: {
                  id: "t_final_rework_1",
                  title: "导演最终合成 — 自动返工 1/2",
                  body: "oxlyc-rework/v1 round=1 source_task_id=t_final project_id=project%3Asecond-drive",
                  assignee: "film-director",
                  project_id: null,
                  result: '{"schema":"test"}',
                  session_id: null,
                },
                parents: [],
                runs: [],
              }),
              stderr: "",
            };
          }
          return { code: 0, stdout: JSON.stringify({ id: "t_final_rework_2" }), stderr: "" };
        },
      },
    );

    const create = calls.find((args) => args.includes("create"))!;
    expect(create.join("\n")).toContain("project_id=project%3Asecond-drive");
  });

  it("repairs an attributed department first and points a new director synthesis at its replacement", async () => {
    const calls: string[][] = [];
    let createCount = 0;
    const payloads: Record<string, unknown> = {
      t_final: shown({ id: "t_final", title: "导演最终合成", body: "stage: final_synthesis", assignee: "film-director", session_id: "oxlyc:role:project-new:film-director:creation:active" }, ["t_camera", "t_light"]),
      t_camera: shown({ id: "t_camera", title: "摄影交付", body: "camera brief", assignee: "cinematographer" }, ["t_root"]),
      t_light: shown({ id: "t_light", title: "灯光交付", body: "light brief", assignee: "gaffer" }, ["t_root"]),
    };
    const result = await requestProductionCrewRework(
      "t_final",
      [{ code: "handoff_status", path: "parent.result.status", message: "wrong status", taskId: "t_camera" }],
      {
        runCli: async (args) => {
          calls.push(args);
          if (args.includes("show")) return { code: 0, stdout: JSON.stringify(payloads[String(args.at(-2))]), stderr: "" };
          createCount += 1;
          return { code: 0, stdout: JSON.stringify({ id: createCount === 1 ? "t_camera_rework" : "t_final_rework" }), stderr: "" };
        },
      },
    );

    expect(result).toEqual({
      scheduled: true,
      finalTaskId: "t_final_rework",
      repairedTaskIds: ["t_camera_rework"],
    });
    const creates = calls.filter((args) => args.includes("create"));
    expect(creates).toHaveLength(2);
    expect(creates[0]).toContain("cinematographer");
    expect(creates[0]).toContain("t_root");
    expect(creates[0].join("\n")).toContain("project_id=project-new");
    expect(creates[1]).toContain("film-director");
    expect(creates[1]).toContain("t_camera_rework");
    expect(creates[1]).toContain("t_light");
    expect(creates[0].join("\n")).toContain("位置：parent.result.status");
    expect(creates[0].join("\n")).toContain("repair_scope：parent.result.status");
  });

  it("never schedules contract failures or unlocated content failures", async () => {
    const calls: string[][] = [];
    const options = {
      runCli: async (args: string[]) => {
        calls.push(args);
        return { code: 0, stdout: "{}", stderr: "" };
      },
    };

    await expect(requestProductionCrewRework(
      "t_final",
      [{
        code: "brief_contract",
        path: "finalTask.body",
        message: "missing brief",
        taskId: "t_final",
        category: "contract",
        autoRework: false,
      }],
      options,
    )).resolves.toMatchObject({ scheduled: false, reason: expect.stringContaining("contract issue") });

    await expect(requestProductionCrewRework(
      "t_final",
      [{ code: "final_result_keys", path: "finalTask.result", message: "wrong keys", taskId: "t_final" }],
      options,
    )).resolves.toMatchObject({ scheduled: false, reason: expect.stringContaining("not precisely") });

    expect(calls).toHaveLength(0);
  });
});

describe("production crew graph hydration", () => {
  it("hydrates department_task_map cards that are intentionally outside the final parent chain", async () => {
    const shownIds: string[] = [];
    const payloads: Record<string, unknown> = {
      t_final: shown({ id: "t_final", assignee: "film-director", status: "done" }, ["t_camera", "t_light"]),
      t_camera: shown({ id: "t_camera", assignee: "cinematographer", status: "done" }, ["t_root"]),
      t_light: shown({ id: "t_light", assignee: "gaffer", status: "done" }, ["t_root"]),
      t_root: {
        task: { id: "t_root", assignee: "film-director", status: "done" },
        parents: [],
        runs: [{ metadata: { department_task_map: {
          cinematographer: "t_camera",
          gaffer: "t_light",
          "production-designer": "t_art",
        } } }],
      },
      t_art: shown({ id: "t_art", assignee: "production-designer", status: "done" }, ["t_root"]),
    };

    await validateProductionCrewCandidate(
      { id: "t_final" },
      Object.values(payloads).map((payload) => (payload as { task: Record<string, unknown> }).task),
      {
        runCli: async (args) => {
          const taskId = String(args.at(-2));
          shownIds.push(taskId);
          return { code: 0, stdout: JSON.stringify(payloads[taskId]), stderr: "" };
        },
      },
    );

    expect(shownIds).toContain("t_art");
  });
});
