import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { detail, requireAnalysis, runProjectDramaAnalysis } from "./projectAnalysis";
import { assertAnalysisImport, prepareAnalysisImport, saveAnalysisPrompts } from "./analysisReview";
import { importDramaMasterTable } from "../shared/drama/model";
import { writeDramaDocument } from "./libraryStore";
import { splitBreakdownUnits } from "../shared/drama/originalBreakdownUnits";
import { setWritingDirectory } from "./writingDirectory";
import * as projects from "../projects/repository";

const zip = unzipSync(fs.readFileSync("resources/drama-master-table/drama-master-table.zip"));
const fixture = (ext: string) => Buffer.from(zip["drama-master-table/assets/example/末班车." + ext]).toString("utf8");
const sample = JSON.parse(fixture("json"));
const units = splitBreakdownUnits(fixture("txt").trim());
const projectId = "test-asset-analysis";
let root: string;
function writeScript(text: string) {
  fs.writeFileSync(
    path.join(root, ".oxlyc/project.json"),
    JSON.stringify({
      id: projectId,
      payload: {
        workbenchDocument: {
          contentJson: {
            type: "doc",
            content: text
              .split(/\r?\n/)
              .map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
          },
        },
      },
    }),
  );
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dopi-analysis-test-"));
  vi.stubEnv("OXLYC_SETTINGS_DIR", path.join(root, "settings"));
  fs.mkdirSync(path.join(root, "skills"));
  setWritingDirectory(path.join(root, "skills"));
  fs.mkdirSync(path.join(root, ".oxlyc"));
  writeScript(fixture("txt").trim());
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) });
const run = (args: Record<string, unknown>) => runProjectDramaAnalysis(root, projectId, args);
const manifestPath = () => path.join(root, ".oxlyc/project.json");
it("reads the live default writing folder for new analyses and retains an existing task's writing snapshot", async () => {
  const local = path.join(root, "skills", "cinematic-director");
  fs.mkdirSync(local);
  const file = path.join(local, "SKILL.md");
  fs.writeFileSync(file, "---\nname: cinematic-director\ndescription: 摄影写词\n---\n旧版光线指引");
  fs.mkdirSync(path.join(local, "references"));
  fs.writeFileSync(path.join(local, "references/light.md"), "只按需读取的灯光模板");
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9mmXUAAAAASUVORK5CYII=", "base64");
  fs.writeFileSync(path.join(local, "references/light.png"), image);
  const first = await run({ action: "start", scenes: ["01"] });
  const material = (taskId: unknown) => run({ action: "material", taskId, path: "writing/SKILL.md" });
  expect(JSON.stringify(first)).not.toContain("只按需读取的灯光模板");
  expect(detail(requireAnalysis(root, projectId, first.taskId)).writing).toMatchObject({
    rules: "", bound: { id: expect.stringMatching(/^writing-bound:/), name: "cinematic-director" },
  });
  expect(await run({ action: "material", taskId: first.taskId, path: "writing/references" })).toMatchObject({ entries: ["light.md", "light.png"] });
  expect(await run({ action: "material", taskId: first.taskId, path: "writing/references/light.md" })).toMatchObject({ text: "只按需读取的灯光模板" });
  expect(first.references).toEqual([]);
  const imageRef = await run({ action: "material", taskId: first.taskId, path: "writing/references/light.png" });
  expect(imageRef).toMatchObject({ attachmentId: "writing/references/light.png", contentType: "image/png" });
  const resolver = vi.spyOn(projects, "resolveProjectRelativePath").mockImplementation((requested, file) => {
    if (requested !== projectId) throw new Error("wrong project");
    return path.join(root, file);
  });
  try {
    expect(await run({ action: "reference", taskId: first.taskId, attachmentId: imageRef.attachmentId }))
      .toMatchObject({ mimeType: "image/png", data: image.toString("base64") });
  } finally { resolver.mockRestore() }
  expect(await material(first.taskId)).toHaveProperty("text", expect.stringContaining("旧版光线指引"));
  fs.writeFileSync(file, "---\nname: cinematic-director\ndescription: 摄影写词\n---\n新版镜头指引");
  const second = await run({ action: "start", scenes: ["01"], promptSkill: "cinematic-director", rememberPromptSkill: true });
  expect(second.taskId).not.toBe(first.taskId);
  expect(await material(second.taskId)).toHaveProperty("text", expect.stringContaining("新版镜头指引"));
  expect(await material(first.taskId)).toHaveProperty("text", expect.stringContaining("旧版光线指引"));
  expect((await run({ action: "start", scenes: ["01"] })).taskId).toBe(second.taskId);
});
const textNode = (id: string, title: string, script: string) => ({
  id,
  title,
  kind: "text",
  prompt: "旧摘要",
  contentJson: {
    type: "doc",
    content: script.split("\n").map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
  },
});
function firstScene() {
  const sc = sample.scene_index[0].sc;
  const raw = structuredClone(sample);
  raw.scene_index = raw.scene_index.slice(0, 1);
  raw.rows = raw.rows.filter((row: { sc: string }) => row.sc === sc);
  raw.source_check = { [sc]: raw.source_check[sc] };
  for (const [category, entries] of Object.entries(raw.assets)) {
    raw.assets[category] = (entries as string[][])
      .filter((r) => r[1].match(/\d+/g)?.includes(sc))
      .map((row) => [row[0], "场次 " + sc, row[2]]);
    const names = new Set(raw.assets[category].map((row: string[]) => row[0]));
    const versions = raw.asset_versions[category];
    if (versions) {
      for (const name of Object.keys(versions)) {
        if (!names.has(name)) delete versions[name];
        else if (versions[name].states)
          versions[name].states = versions[name].states
            .filter((s: { scenes: string[] }) => s.scenes.includes(sc))
            .map((s: object) => ({ ...s, scenes: [sc] }));
      }
    }
  }
  raw.look_edits = {};
  return raw;
}

it.each([
  ["single-portrait", "半身侧面自然光人像。", "林岚穿灰雨衣，半身侧面，站台的天光落在领口。"],
  ["turnaround", "同页绘制正面、侧面和背面三视图。", "灰雨衣定妆，正面、侧面、背面三视图并排。"],
])("uses the selected composition from %s through strict scene submission and import", async (name, rule, prompt) => {
  const folder = path.join(root, "skills", name);
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "SKILL.md"), `---\nname: ${name}\ndescription: 人物定妆写词\n---\n${rule}`);
  const { taskId, nextUnit, materialPaths } = await run({ action: "start", scenes: ["01"], promptSkill: name });
  expect(materialPaths).toContain("writing/SKILL.md");
  expect(materialPaths).not.toContain("references/03-prompt-rules.md");
  expect(await run({ action: "material", taskId, path: "writing/SKILL.md" })).toMatchObject({
    text: expect.stringContaining(rule), complete: true,
  });

  const draft = firstScene();
  const portrait = draft.assets["人物资产"][0];
  portrait[2] = prompt;
  await run({ action: "submit", taskId, unitId: (nextUnit as { unitId: string }).unitId, payload: draft });
  const { source } = await prepareAnalysisImport(root, projectId, String(taskId));
  const asset = importDramaMasterTable(source.raw).assets.find(a => a.canonicalName === portrait[0]);
  expect(asset?.prompt).toBe(prompt);
  expect(source.html).toContain(prompt);
});

it("resumes a scoped task across sessions, rejects a wrong quote, accepts idempotent delivery, and strictly renders before import", async () => {
  const { taskId, nextUnit, modeInstruction } = await run({ action: "start", scenes: ["01"] });
  expect(modeInstruction).toContain("只写换上的衣物");
  expect((await run({ action: "start", scenes: [units[0].label] })).taskId).toBe(taskId);
  expect(await run({ action: "material", taskId, path: "SKILL.md" })).toHaveProperty(
    "text",
    expect.stringContaining("prompt-skill/"),
  );
  const unitId = (nextUnit as { unitId: string }).unitId;
  const raw = firstScene(),
    wrong = structuredClone(raw);
  wrong.source_check[sample.scene_index[0].sc][0].quote = "这句话没有出现在剧本。";
  await expect(run({ action: "submit", taskId, unitId, payload: wrong })).rejects.toThrow("原文中找不到");
  const submit = { action: "submit", taskId, unitId, payload: raw };
  const replies = await Promise.all([run(submit), run(submit)]);
  expect(replies[0]).toMatchObject({ status: "ready", completed: 1 });
  expect(replies[0].revision).toBe(replies[1].revision);
  const prepared = await prepareAnalysisImport(root, projectId, String(taskId));
  expect(prepared.source).toMatchObject({ sourceChecked: true, html: expect.stringContaining("<html") });
  writeDramaDocument(root, projectId, 0, {
    version: 1,
    library: importDramaMasterTable(prepared.source.raw),
    skillSource: prepared.source,
    layout: {},
    generation: {},
    appliedAnalysisTasks: [taskId],
  });
  expect((await run({ action: "status", taskId })).status).toBe("published");
  writeScript("SC01 新剧本\n内容已经修改。");
  await expect(prepareAnalysisImport(root, projectId, String(taskId))).rejects.toThrow("剧本已经修改");
  expect(() =>
    assertAnalysisImport(root, projectId, { taskId: String(taskId), revision: Number(replies[0].revision) }),
  ).toThrow("剧本已经修改");
});

it("retains explicit scope even when the project editor contains just that scene", async () => {
  writeScript(units[0].text.trim());
  const part = await run({ action: "start", scenes: ["01"] });
  const whole = await run({ action: "start" });
  expect(part.taskId).not.toBe(whole.taskId);
  expect(requireAnalysis(root, projectId, part.taskId).isWhole).toBe(false);
});

it("lists ambiguous canvas sources for BOT, resolves a named source before the editor and binds the node identity", async () => {
  writeScript("");
  const project = JSON.parse(fs.readFileSync(manifestPath(), "utf8"));
  const nodeA = textNode("script", "分场剧本", units[0].text);
  const nodeB = textNode("script", "导演修订", units[0].text);
  project.payload.generationCanvases = [
    { id: "a", name: "1-1", snapshot: { nodes: [nodeA, { id: "pic", kind: "image", prompt: "图像提示词" }] } },
    { id: "b", name: "1-2", snapshot: { nodes: [nodeB, textNode("empty", "空节点", "")] } },
  ];
  project.payload.generationCanvas = { nodes: [nodeA] };
  fs.writeFileSync(manifestPath(), JSON.stringify(project));
  const choice = await run({ action: "start" });
  expect(choice).toMatchObject({
    status: "source_required",
    sources: [
      { sourceCanvasId: "a", sourceNodeId: "script", title: "分场剧本" },
      { sourceCanvasId: "b", sourceNodeId: "script", title: "导演修订" },
    ],
  });
  expect(choice.taskId).toBeUndefined();
  expect((await run({ action: "status" })).tasks).toEqual([]);
  const args = { action: "start", sourceNodeId: "script" };
  const a = await run({ ...args, expectedCanvasId: "a" });
  const b = await run({ ...args, sourceCanvasId: "b" });
  expect(a.taskId).not.toBe(b.taskId);
  expect(a.nextUnit).toMatchObject({ text: units[0].text.trim() });
  expect(requireAnalysis(root, projectId, a.taskId).sourceRef).toEqual({ sourceCanvasId: "a", sourceNodeId: "script" });
  await expect(run({ ...args, sourceCanvasId: "missing" })).rejects.toThrow("指定画布");
  project.payload.workbenchDocument = { contentJson: textNode("", "", units[1].text).contentJson };
  fs.writeFileSync(manifestPath(), JSON.stringify(project));
  expect(await run({ action: "start" })).toMatchObject({ nextUnit: { text: units[1].text.trim() } });
  expect((await run({ ...args, sourceCanvasId: "a" })).taskId).toBe(a.taskId);
  await run({
    action: "submit",
    taskId: a.taskId,
    unitId: (a.nextUnit as { unitId: string }).unitId,
    payload: firstScene(),
  });
  expect((await prepareAnalysisImport(root, projectId, String(a.taskId))).source.sourceChecked).toBe(true);
  project.payload.generationCanvases[0].snapshot.nodes = [textNode("script", "改名", units[1].text)];
  fs.writeFileSync(manifestPath(), JSON.stringify(project));
  await expect(prepareAnalysisImport(root, projectId, String(a.taskId))).rejects.toThrow("剧本已经修改");
  project.payload.generationCanvases[0].snapshot.nodes = [];
  fs.writeFileSync(manifestPath(), JSON.stringify(project));
  await expect(prepareAnalysisImport(root, projectId, String(a.taskId))).rejects.toThrow("原文字节点");
  fs.writeFileSync(manifestPath(), JSON.stringify({ ...project, id: "other" }));
  await expect(run({ ...args, sourceCanvasId: "b" })).rejects.toThrow("所属项目");
});

it("resolves a single legacy text node and preserves the library's other scenes when its entire node is imported", async () => {
  const prior = {
    skillId: "builtin:drama-master-table-1.7.1",
    raw: sample,
    script: fixture("txt").trim(),
    sourceChecked: true,
  };
  writeDramaDocument(root, projectId, 0, {
    version: 1,
    library: importDramaMasterTable(sample),
    skillSource: prior,
    layout: {},
    generation: {},
  });
  writeScript("");
  const project = JSON.parse(fs.readFileSync(manifestPath(), "utf8"));
  project.payload.generationCanvas = {
    nodes: [{ id: "legacy", kind: "text", title: "第一场", prompt: units[0].text }],
  };
  fs.writeFileSync(manifestPath(), JSON.stringify(project));
  const task = await run({ action: "start" });
  expect(requireAnalysis(root, projectId, task.taskId).sourceRef).toEqual({
    sourceCanvasId: "canvas-1-1",
    sourceNodeId: "legacy",
  });
  await run({
    action: "submit",
    taskId: task.taskId,
    unitId: (task.nextUnit as { unitId: string }).unitId,
    payload: firstScene(),
  });
  const prepared = await prepareAnalysisImport(root, projectId, String(task.taskId));
  expect(importDramaMasterTable(prepared.source.raw).scenes.map((s) => s.id)).toEqual(
    sample.scene_index.map((s: { sc: string }) => s.sc),
  );
});

it("preserves all other scenes when a single existing scene is submitted", async () => {
  const prior = {
    skillId: "builtin:drama-master-table-1.7.1",
    raw: sample,
    script: fixture("txt").trim(),
    sourceChecked: true,
  };
  writeDramaDocument(root, projectId, 0, {
    version: 1,
    library: importDramaMasterTable(sample),
    skillSource: prior,
    layout: {},
    generation: {},
  });
  const started = await run({ action: "start", scenes: ["01"] });
  await run({
    action: "submit",
    taskId: started.taskId,
    unitId: (started.nextUnit as { unitId: string }).unitId,
    payload: firstScene(),
  });
  const prepared = await prepareAnalysisImport(root, projectId, String(started.taskId));
  const merged = importDramaMasterTable(prepared.source.raw);
  expect(merged.scenes.map((s) => s.id)).toEqual(sample.scene_index.map((s: { sc: string }) => s.sc));
  expect(merged.assets.length).toBe(importDramaMasterTable(sample).assets.length);
  expect(prepared.source.sourceChecked).toBe(true);
});

it("keeps the relationship draft readable with empty prompts and publishes HTML only after the final missing prompt is accepted", async () => {
  const a = await run({ action: "start", mode: "analysis", scenes: ["01"] });
  expect(a.modeInstruction).toContain("edit_kind=wardrobe");
  expect(a.modeInstruction).toContain("第三列写空串");
  const raw = firstScene();
  for (const rows of Object.values(raw.assets) as string[][][]) for (const row of rows) row[2] = "";
  await run({ action: "submit", taskId: a.taskId, unitId: (a.nextUnit as { unitId: string }).unitId, payload: raw });
  const d = detail(requireAnalysis(root, projectId, a.taskId));
  expect(d.status).toBe("analysis");
  if (!d.promptFile || !('relativePath' in d.promptFile)) throw new Error('缺少分析提示词文件');
  const markdown = path.join(root, d.promptFile.relativePath);
  expect(fs.readFileSync(markdown, 'utf8')).toContain('待写词');
  expect(d.source).toBeUndefined();
  await expect(prepareAnalysisImport(root, projectId, d.taskId)).rejects.toThrow("提示词");
  const updated = structuredClone(d.raw!);
  const full = firstScene();
  const pools = updated.assets as Record<string, string[][]>;
  for (const [k, rows] of Object.entries(pools))
    for (const row of rows) row[2] = full.assets[k].find((r: string[]) => r[0] === row[0])[2];
  const last = pools["人物资产"][0],
    lastPrompt = last[2];
  last[2] = "";
  const partial = await saveAnalysisPrompts(root, projectId, d.taskId, d.revision, updated);
  expect(partial.status).toBe("analysis");
  expect(partial.promptFile).toEqual(d.promptFile);
  const partialText = fs.readFileSync(markdown, 'utf8');
  expect(partialText).toContain('```text\n');
  expect(partialText).toContain('待写词');
  last[2] = lastPrompt;
  await expect(saveAnalysisPrompts(root, projectId, d.taskId, d.revision, updated)).rejects.toThrow("草稿已变化");
  const done = await saveAnalysisPrompts(root, projectId, d.taskId, partial.revision, updated);
  expect(done.source?.html).toContain("<html");
  expect(done.promptFile).toEqual(d.promptFile);
  const finalText = fs.readFileSync(markdown, 'utf8');
  expect(finalText).not.toContain('待写词');
  expect(finalText).toContain('```text\n' + lastPrompt + '\n```');
});
