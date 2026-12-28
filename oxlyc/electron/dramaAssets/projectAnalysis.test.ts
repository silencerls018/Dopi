import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { detail, requireAnalysis, runProjectDramaAnalysis } from "./projectAnalysis";
import { assertAnalysisImport, prepareAnalysisImport, saveAnalysisPrompts } from "./analysisReview";
import { digest, saveAnalysisTask } from "./analysisStore";
import { importDramaMasterTable, type DramaLibrary } from "../shared/drama/model";
import { readDramaDocument, writeDramaDocument } from "./libraryStore";
import { appendAnalysisCards, publishAnalysisCards } from "./analysisPublication";
import { addManualAsset } from "../shared/drama/sceneSupplements";
import { isProductionAsset } from "../shared/drama/productionRules";
import { splitBreakdownUnits } from "../shared/drama/originalBreakdownUnits";
import { priorDirectory } from "../shared/drama/originalBreakdownMerge";
import { listDirectoryWritingSkills, setWritingDirectory } from "./writingDirectory";
import { setProjectPromptSkill } from "./writingSettings";
import * as projects from "../projects/repository";
import { withCanvasDirectory } from "../ai/nativeCanvas/canvasDirectory";
import { createWorkBuddyMcpRelay } from "../ai/nativeCanvas/workbuddyMcpRelay";
import { dramaAnalysisTool } from "../shared/dramaAnalysisTool";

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
it("serves the schema's complete example on new and resumed tasks with the matching contract", async () => {
  const path = "assets/example/末班车.json";
  const { taskId, materialPaths } = await run({ action: "start" });
  const read = () => run({ action: "material", taskId, path });
  expect(materialPaths).toContain(path);
  expect((await run({ action: "next", taskId })).materialPaths).toContain(path);
  const page = await read();
  expect(page).toMatchObject({ path, offset: 0, text: fixture("json"), complete: true });
  expect(page).not.toHaveProperty("nextOffset");
  // A native conversation resumed from the old response may still request its EOF cursor.
  const eof = await run({ action: "material", taskId, path, offset: fixture("json").length });
  expect(eof).toMatchObject({ complete: true, text: "", guide: expect.stringContaining("停止续读") });
  expect(eof).not.toHaveProperty("nextOffset");
  expect(await read()).toEqual(page);

  const saved = requireAnalysis(root, projectId, taskId);
  expect(saved.materials.find(m => m.path === path)?.text).toBe(fixture("json"));
  saved.materials = saved.materials.filter(m => m.path !== path);
  saveAnalysisTask(root, saved);
  expect((await run({ action: "next", taskId })).materialPaths).toContain(path);
  expect(await read()).toMatchObject({ path, text: fixture("json"), complete: true });
  await expect(run({ action: "material", taskId, path: "assets/example/legacy-synthetic.json" })).rejects.toThrow("没有这份材料");
  await expect(run({ action: "material", taskId, path: "assets/example/../../SKILL.md" })).rejects.toThrow("没有这份材料");

  saved.materials.find(m => m.path === "references/02-data-schema.md")!.text += "\n另一字段契约";
  saveAnalysisTask(root, saved);
  expect((await run({ action: "next", taskId })).materialPaths).not.toContain(path);
  await expect(read()).rejects.toThrow("没有这份材料");
});

it("keeps list-only canvas jobs independent of installed writers and still supports explicit writing", async () => {
  const canvasStart = (args = {}) => runProjectDramaAnalysis(root, projectId, { action: "start", ...args }, true);
  expect(await canvasStart()).toMatchObject({ mode: "analysis" });
  expect(await run({ action: "start" })).toMatchObject({ mode: "full" });
  const dir = path.join(root, "skills", "cinematic-director");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "SKILL.md"), "# 电影摄影\n按剧本写词");
  const secondFile = path.join(root, "skills", "水墨.md");
  fs.writeFileSync(secondFile, "# 水墨\n留白写意");
  const writers = listDirectoryWritingSkills();
  const ink = writers.find(w => w.fileName === "水墨.md")!;
  const tasksBefore = await run({ action: "status" });
  const defaults = { status: "collecting", mode: "full", promptSource: "原版内置写词规则" };
  expect(await canvasStart()).toMatchObject({ mode: "analysis", status: "collecting" });
  expect(await canvasStart({ mode: "full" })).toMatchObject(defaults);
  expect(await run({ action: "start" })).toMatchObject(defaults);
  expect(await run({ action: "status" })).toEqual(tasksBefore);
  const deferred = await canvasStart({ mode: "analysis" });
  expect(deferred.materialPaths).not.toContain("writing/SKILL.md");
  expect(detail(requireAnalysis(root, projectId, deferred.taskId)).writing).toBeUndefined();
  const selected = await canvasStart({ promptSkill: ink.id });
  expect(selected).toMatchObject({ mode: "full", promptSource: "水墨" });
  expect(requireAnalysis(root, projectId, selected.taskId).profile).toMatchObject({ promptSkillId: ink.id });
  const handWritten = await canvasStart({ rules: "使用本次手绘写法", promptSkill: ink.id });
  expect(handWritten).toMatchObject({ mode: "full", promptSource: "本次写词规则" });
  expect(handWritten.modeInstruction).toContain("按用户模板保留完整成品正文，另在 edit_prompt");
  expect(handWritten.modeInstruction).not.toContain("同一句换装指令");
  const manualTask = requireAnalysis(root, projectId, handWritten.taskId);
  expect(manualTask.profile).not.toHaveProperty("promptSkillId");
  expect(manualTask.promptSkillId).toBeUndefined();
  const builtin = await canvasStart({ promptSkill: "" });
  expect(requireAnalysis(root, projectId, builtin.taskId).profile).toMatchObject({ mode: "builtin", promptSkillId: "" });
  setProjectPromptSkill(root, projectId, ink.id);
  expect(await canvasStart()).toMatchObject({ mode: "analysis", taskId: deferred.taskId });
  expect(await canvasStart({ mode: "full" })).toMatchObject({ mode: "full", promptSource: "水墨" });
  fs.unlinkSync(secondFile);
  expect(await canvasStart({ mode: "full" })).toMatchObject({ status: "writing_skill_required", projectDefault: null });
  const stale = await canvasStart({ mode: "analysis" });
  expect(detail(requireAnalysis(root, projectId, stale.taskId)).writing).toBeUndefined();
});

it('keeps a one-line imported scene out of the display heading and selected scope while preserving its exact source', async () => {
  const heading = 'SC01 ' + '暮色中的长镜头。'.repeat(1400) + '最后一句。';
  writeScript(heading);
  const work = await run({ action: 'start', scenes: ['01'] });
  const { headingsMaterial, textMaterial } = work.nextUnit as { headingsMaterial: { path: string }; textMaterial: { path: string } };
  expect(JSON.stringify(work)).not.toContain('最后一句。');
  const read = (path: string) => run({ action: 'material', taskId: work.taskId, path });
  expect((await read(textMaterial.path)).text).toBe(heading);
  expect(JSON.parse(String((await read(headingsMaterial.path)).text)).heading).toBe(heading);
  expect((await read((work.scopeMaterial as { path: string }).path)).text).toBe(heading);
});

it("pages wardrobe history by the current unit's named roles while preserving conflicting looks", async () => {
  writeScript('SC12 车站夜\n林岚换回来时的衣服，穿高跟鞋。');
  const { taskId } = await run({ action: "start", mode: "analysis" });
  const saved = requireAnalysis(root, projectId, taskId);
  const fits = Array.from({ length: 120 }, (_, n) => ({ sc: String(n), role_key: "lin", asset: "林岚冬装", fit: n % 2 ? "白色大衣" : "灰色风衣" }));
  saved.raw = { ...sample, roles: [{ key: "lin", name: "林岚" }, { key: "wu", name: "吴越" }],
    rows: [...fits, { sc: "03", role_key: "wu", asset: "吴越", fit: "无关的卫衣" }] };
  saveAnalysisTask(root, saved);
  const next = await run({ action: "next", taskId });
  const resource = next.wardrobeHistoryMaterial as { path: string };
  expect(next.materialPaths).toContain(resource.path);
  expect(JSON.stringify(next)).not.toContain("白色大衣");
  const page = await run({ action: "material", taskId, path: resource.path });
  expect(JSON.parse(String(page.text)).rows).toEqual(fits.map(row => ({ ...row, name: "林岚" })));
});

it("pages a long scene and all three saved project lookups without splitting the unit or leaking another unit's material", async () => {
  const opening = 'SC01 车站夜\n';
  const script = opening + '雨'.repeat(15999 - opening.length) + '🌧尾句。'.repeat(5000) + '\n' + 'SC02 清晨\n列车进站。';
  writeScript(script);
  const { taskId } = await run({ action: 'start', mode: 'analysis' });
  const saved = requireAnalysis(root, projectId, taskId);
  expect(saved.total).toBe(2);
  // Existing v1 tasks already have these snapshots. Recovery must work without
  // copying the material into the saved task or requiring new checkpoint fields.
  saved.raw = { ...sample, canon: { note: '此前接受的角色与场次。'.repeat(2500) } };
  saved.projectDirectory = priorDirectory({ ...sample, canon: { note: '已有的项目参考。'.repeat(2800) } });
  saved.confirmedAssets = [{ name: '钟面', reference: '钟面.png', prompt: '用户亲自确认的提示词。'.repeat(2500) }];
  saveAnalysisTask(root, saved);

  const result = await run({ action: 'next', taskId });
  const restarted = await run({ action: 'start', mode: 'analysis' });
  expect(restarted.nextUnit).toEqual(result.nextUnit);
  const skill = saved.materials.find(item => item.path === 'SKILL.md')!;
  expect(restarted.skill).toMatchObject({ instructionsMaterial: { path: skill.path, characters: skill.text.length } });
  expect(await run({ action: 'material', taskId, path: skill.path })).toMatchObject({ text: skill.text, complete: true });
  expect(result).toMatchObject({ taskId, total: 2, completed: 0, nextUnit: { unitId: saved.units[0].id } });
  const advertised = JSON.stringify(result);
  expect(advertised).not.toMatch(/🌧|用户亲自确认|已有的项目参考|此前接受的角色与场次/u);
  const materials = [
    [(result.nextUnit as {textMaterial:{path:string}}).textMaterial, saved.units[0].text],
    [result.confirmedAssetsMaterial, JSON.stringify(saved.confirmedAssets)],
    [result.priorDirectoryMaterial, JSON.stringify(priorDirectory(saved.raw))],
    [result.existingProjectDirectoryMaterial, JSON.stringify(saved.projectDirectory)],
  ] as Array<[{ path: string; characters: number }, string]>;
  for (const [resource, expected] of materials) {
    expect(result.materialPaths).toContain(resource.path);
    expect(resource.characters).toBe(expected.length);
    let offset = 0, joined = '';
    for (;;) {
      const page = await run({ action: 'material', taskId, path: resource.path, offset });
      const chunk = page.text as string;
      expect(page.offset).toBe(offset);
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(16000);
      expect(chunk).not.toMatch(/[\uD800-\uDBFF]$/u);
      joined += chunk;
      expect(page.complete).toBe(joined.length === expected.length);
      if (page.complete) {
        expect(page).not.toHaveProperty('nextOffset');
        break;
      }
      expect(page.nextOffset).toBe(joined.length);
      offset = Number(page.nextOffset);
    }
    expect(joined).toBe(expected);
  }
  const path = materials[0][0].path;
  await expect(runProjectDramaAnalysis(root, 'different-project', { action: 'material', taskId, path })).rejects.toThrow();
  for (const offset of [-1, 16000, saved.units[0].text.length + 1, null, 1.5]) {
    await expect(run({ action: 'material', taskId, path, offset })).rejects.toThrow('读取位置');
  }
  saved.completed = 1; saveAnalysisTask(root, saved);
  await expect(run({ action: 'material', taskId, path })).rejects.toThrow();
  expect(await run({ action: 'next', taskId })).toMatchObject({ nextUnit: { unitId: saved.units[1].id, text: saved.units[1].text } });
});
it("reads the live default writing folder for new analyses and retains an existing task's writing snapshot", async () => {
  const local = path.join(root, "skills", "cinematic-director");
  fs.mkdirSync(local);
  const file = path.join(local, "SKILL.md");
  fs.writeFileSync(file, "---\nname: cinematic-director\ndescription: 摄影写词\n---\n旧版光线指引");
  fs.mkdirSync(path.join(local, "references"));
  fs.writeFileSync(path.join(local, "references/light.md"), "只按需读取的灯光模板");
  const image = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9mmXUAAAAASUVORK5CYII=", "base64");
  fs.writeFileSync(path.join(local, "references/light.png"), image);
  setProjectPromptSkill(root, projectId, listDirectoryWritingSkills()[0].id);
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
function sceneDraft(index = 0) {
  const sc = sample.scene_index[index].sc;
  const raw = structuredClone(sample);
  raw.scene_index = raw.scene_index.slice(index, index + 1);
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
const firstScene = () => sceneDraft();

async function completedCardList() {
  const task = await run({ action: "start", mode: "analysis", scenes: ["01"] });
  const raw = firstScene();
  for (const rows of Object.values(raw.assets) as string[][][]) for (const row of rows) row[2] = "";
  await run({ action: "submit", taskId: task.taskId, unitId: (task.nextUnit as { unitId: string }).unitId, payload: raw });
  return requireAnalysis(root, projectId, task.taskId);
}

it("keeps structured look changes through submission and publication without creating a written prompt", async () => {
  const quote = "林岚脱下雨衣，换上蓝色外套。";
  writeScript("SC01 候车室 夜 内\n" + quote);
  const task = await run({ action: "start", mode: "analysis" });
  const changes = ["脱下雨衣", "换上蓝色外套"];
  const payload = {
    roles: [{ key: "LIN", name: "林岚", type: "主角" }], scene_index: [{ sc: "01", scname: "候车室" }],
    assets: { 人物资产: [["雨衣", "01", ""], ["蓝外套", "01", ""]], 场景资产: [], 道具资产: [] },
    rows: ["雨衣", "蓝外套"].map(asset => ({ asset, role_key: "LIN", sc: "01", scname: "候车室", fit: asset, state: "无", scenes: [], props: [] })),
    look_edits: { 蓝外套: { source_asset: "雨衣", edit_kind: "wardrobe", changes, edit_prompt: "" } },
    source_check: { "01": [{ quote }] },
  };
  const result = await run({ action: "submit", taskId: task.taskId, unitId: (task.nextUnit as { unitId: string }).unitId, payload });
  expect(requireAnalysis(root, projectId, task.taskId).raw).toMatchObject({ look_edits: payload.look_edits, assets: payload.assets });
  await publishAnalysisCards(root, projectId, task.taskId, result.revision);
  expect(readDramaDocument(root, projectId).document?.library).toMatchObject({ assets: [{ prompt: "" }, {
    prompt: "", sourcePrompt: "", dependencies: [{ editKind: "wardrobe", editPrompt: changes.join("\n") }],
  }] });
});

it("keeps outfit alternatives in the breakdown without adopting them as clothing or prompts", async () => {
  const quote = "林岚脱下雨衣，换回来时的衣服，穿上高跟鞋。";
  writeScript("SC01 候车室 夜 内\n" + quote);
  const task = await run({ action: "start", mode: "analysis" });
  expect(task.modeInstruction).toContain("outfit_suggestions");
  expect(task.modeInstruction).toContain("服装款式未交代");
  const suggestions = ["长袖衬衫配西裤", "收腰连衣裙", "针织开衫配半身裙"];
  const payload = {
    roles: [{ key: "LIN", name: "林岚", type: "主角", profession: "律师", intro: "刚出庭" }], scene_index: [{ sc: "01", scname: "候车室" }],
    assets: { 人物资产: [["雨衣", "01", ""], ["换装", "01", ""]], 场景资产: [], 道具资产: [] },
    rows: ["雨衣", "换装"].map(asset => ({
      asset, role_key: "LIN", sc: "01", scname: "候车室", state: "无", scenes: [], props: [],
      fit: asset === "换装" ? "服装款式未交代，穿上高跟鞋" : asset,
    })),
    look_edits: { 换装: {
      source_asset: "雨衣", edit_kind: "wardrobe", changes: "脱下雨衣，穿上高跟鞋", edit_prompt: "", outfit_suggestions: suggestions,
    } },
    source_check: { "01": [{ quote }] },
  };
  const result = await run({ action: "submit", taskId: task.taskId, unitId: (task.nextUnit as { unitId: string }).unitId, payload });
  expect(requireAnalysis(root, projectId, task.taskId).raw).toMatchObject({ look_edits: payload.look_edits, rows: payload.rows });
  await publishAnalysisCards(root, projectId, task.taskId, result.revision);
  const library = readDramaDocument(root, projectId).document?.library as DramaLibrary;
  expect(library).toMatchObject({ cast: [{ key: "LIN", occupation: "律师", intro: "刚出庭" }], assets: [{ prompt: "" }, {
    outfitSuggestions: suggestions,
    prompt: "", sourcePrompt: "", dependencies: [{ editPrompt: "脱下雨衣，穿上高跟鞋" }],
  }] });
  const facts = library.assets.map(({ prompt, sourcePrompt, usages, dependencies, states, statePrompts }) =>
    ({ prompt, sourcePrompt, usages, dependencies, states, statePrompts }));
  for (const suggestion of suggestions) expect(JSON.stringify(facts)).not.toContain(suggestion);
});

it("publishes only explicitly adopted cards, retaining the previous library, and reports the result once", async () => {
  const task = await completedCardList();
  const args = { action: "publish", taskId: task.taskId, revision: task.revision };
  const list = importDramaMasterTable(task.raw, undefined, true);
  const saved = addManualAsset({ version: 1, title: "手工清单", assets: [], scenes: [] }, { name: "1", category: "scene" }, [], "");
  const generation = { [saved.assetId]: { status: "ready", selected: { mediaKey: "test.jpg" }, history: [] } };
  const layout = { [saved.assetId]: { x: 31, y: 12 } };
  writeDramaDocument(root, projectId, 0, { version: 1, library: saved.library, generation, layout });
  await expect(run(args)).rejects.toThrow("画布助手");
  await expect(publishAnalysisCards(root, projectId, task.taskId, 0)).rejects.toThrow("草稿已变化");
  await expect(publishAnalysisCards(root, projectId, task.taskId, task.revision, () => {
    throw new Error("操作已停止");
  })).rejects.toThrow("操作已停止");
  expect(readDramaDocument(root, projectId).revision).toBe(1);
  const [first, again] = await Promise.all([runProjectDramaAnalysis(root, projectId, args, true),
    publishAnalysisCards(root, projectId, task.taskId, task.revision)]);
  expect(first).toMatchObject({ status: "published", added: list.assets.length, totalAssets: list.assets.length + 1, alreadyPublished: false });
  expect(again).toMatchObject({ added: 0, alreadyPublished: true });
  const { document, revision } = readDramaDocument(root, projectId);
  expect(revision).toBe(2);
  expect(document).toMatchObject({ appliedAnalysisTasks: [task.taskId], layout, generation });
  expect(document?.skillSource).toBeUndefined();
  const library = document?.library as typeof list;
  expect(library.assets[0]).toEqual(saved.library.assets[0]);
  expect(library.assets.filter(isProductionAsset)).toHaveLength(list.assets.length + 1);
  expect(library.assets.every(a => !a.prompt)).toBe(true);
  expect(library.scenes).toEqual(list.scenes);
  expect(await run({ action: "status", taskId: task.taskId })).toMatchObject({ status: "published" });
  expect(await run({ action: "status" })).toMatchObject({ tasks: [{ status: "published" }] });
  await expect(saveAnalysisPrompts(root, projectId, task.taskId, task.revision, task.raw!)).rejects.toThrow("已入库");
});

it("rejects partial tasks, changed scripts and stale task revisions before publishing any cards", async () => {
  const partial = await run({ action: "start", mode: "analysis", scenes: ["01"] });
  await expect(publishAnalysisCards(root, projectId, partial.taskId, partial.revision)).rejects.toThrow("完成");
  const task = await completedCardList();
  writeScript("第一场 改写后的剧本");
  await expect(publishAnalysisCards(root, projectId, task.taskId, task.revision)).rejects.toThrow("剧本已经修改");
  expect(readDramaDocument(root, projectId)).toEqual({ document: null, revision: 0 });
});

it("respects a user removal during additive analysis without blocking unrelated additions", () => {
  const incoming = importDramaMasterTable(firstScene());
  const retired = { ...incoming.assets[0], archived: true, userDeleted: true as const };
  const previous = { ...incoming, assets: [retired] };
  const merged = appendAnalysisCards(incoming, previous);
  expect(merged.added).toBe(incoming.assets.length - 1);
  expect(merged.library.assets[0]).toEqual(retired);
  expect(merged.library.assets.filter(a => !a.archived).flatMap(a => a.dependencies.map(d => d.sourceId))).not.toContain(retired.id);
});

it("does not erase existing production prompts, reuse conflicting scene numbers or unarchive retired cards", async () => {
  const task = await completedCardList();
  const list = importDramaMasterTable(task.raw, undefined, true);
  const previous = importDramaMasterTable(firstScene());
  const edited = previous.assets[0];
  edited.name = "用户改过的卡名";
  edited.prompt = "手动编写的提示词";
  const before = structuredClone(previous);
  const merged = appendAnalysisCards(list, previous);
  expect(merged.added).toBe(0);
  expect(merged.library.assets).toEqual(before.assets);
  expect(previous).toEqual(before);
  const other = structuredClone(previous);
  other.scenes[0].name = "另一份剧本";
  expect(() => appendAnalysisCards(list, other)).toThrow("场号");
  previous.assets[0].archived = true;
  const skipped = appendAnalysisCards(list, previous);
  expect(skipped.added).toBe(0);
  expect(skipped.library.assets[0]).toEqual(previous.assets[0]);
});

it("resumes the same leased upload through chat ID changes, keeps revisions distinct and verifies import against the attached text", async () => {
  writeScript("");
  const attachment = { attachmentId: "turn-1", attachmentUrl: "oxlyc-local://asset/" + projectId + "/assets/imported/01.docx",
    title: "01.docx", script: units[0].text, assertActive: vi.fn() };
  const start = (source = attachment, args: Record<string, unknown> = {}) => runProjectDramaAnalysis(root, projectId, {
    action: "start", mode: "full", attachmentId: source.attachmentId, ...args,
  }, true, source);
  await expect(run({ action: "start", attachmentId: attachment.attachmentId })).rejects.toThrow("对话可读取");
  await expect(start(attachment, { attachmentId: "wrong" })).rejects.toThrow("对话可读取");
  await expect(start(attachment, { sourceNodeId: "script" })).rejects.toThrow("一个剧本来源");
  const expired = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { throw new Error("已停止"); });
  await expect(start({ ...attachment, assertActive: expired })).rejects.toThrow("已停止");
  expect((await run({ action: "status" })).tasks).toEqual([]);
  const task = await start();
  expect(task).toMatchObject({ scriptTitle: "01.docx", scope: "01.docx", nextUnit: { text: units[0].text } });
  expect((await start({ ...attachment, attachmentId: "remembered-document" })).taskId).toBe(task.taskId);
  expect((await start({ ...attachment, script: units[1].text })).taskId).not.toBe(task.taskId);
  const saved = requireAnalysis(root, projectId, task.taskId);
  expect(saved.sourceRef).toEqual({ attachmentUrl: attachment.attachmentUrl, textSha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  const submitted = await run({ action: "submit", taskId: task.taskId, unitId: saved.units[0].id, payload: firstScene() });
  writeScript("SC01 新剧本\n内容已经修改。");
  writeDramaDocument(root, projectId, 0, { version: 1, library: importDramaMasterTable(sample),
    skillSource: { skillId: saved.skillId, raw: sample, script: fixture("txt").trim(), sourceChecked: true }, layout: {}, generation: {} });
  const prepared = await prepareAnalysisImport(root, projectId, saved.taskId);
  expect(importDramaMasterTable(prepared.source.raw).scenes.map(scene => scene.id)).toEqual(sample.scene_index.map((s: { sc: string }) => s.sc));
  expect(() => assertAnalysisImport(root, projectId, { taskId: saved.taskId, revision: Number(submitted.revision) })).not.toThrow();
});

it("retains the original episode and scene order when only part of an attachment is analyzed", async () => {
  const attachment = { attachmentId: "document-from-chat", attachmentUrl: "oxlyc-local://asset/" + projectId + "/assets/imported/episode.docx",
    title: "episode.docx", script: fixture("txt").trim(), assertActive() {} };
  const task = await runProjectDramaAnalysis(root, projectId,
    { action: "start", attachmentId: attachment.attachmentId, mode: "full", scenes: ["01"] }, true, attachment);
  const saved = requireAnalysis(root, projectId, task.taskId);
  expect(saved.sourceRef).toMatchObject({ fullScript: attachment.script });
  await run({ action: "submit", taskId: saved.taskId, unitId: saved.units[0].id, payload: firstScene() });
  writeScript("");
  expect((await prepareAnalysisImport(root, projectId, saved.taskId)).source.script).toBe(saved.units[0].text);
});

it('does not acknowledge a failed draft write or a renderer timeout during final repair', async () => {
  const { taskId } = await run({ action: 'start', scenes: ['01'] });
  const task = requireAnalysis(root, projectId, taskId);
  const submit = (payload: unknown) => run({ action: 'submit', taskId, unitId: task.units[0].id, payload });
  const storage = await import('./analysisStore');
  const failedWrite = new Error('mock disk failure');
  const save = vi.spyOn(storage, 'saveAnalysisTask').mockImplementationOnce(() => { throw failedWrite });
  try {
    await expect(submit({ rows: [] })).rejects.toBe(failedWrite);
    expect(requireAnalysis(root, projectId, taskId).revision).toBe(task.revision);
  } finally { save.mockRestore() }
  const bad = firstScene();
  bad.scene_index[0].source_heading = 'SC01 不存在的标题';
  await expect(submit(bad)).rejects.toMatchObject({ performed: 'draft_saved' });
  const failed = requireAnalysis(root, projectId, taskId);
  expect(failed.failedFinal).toBeDefined();
  const original = await import('./originalSkill');
  const render = vi.spyOn(original, 'renderVerifiedMasterTable').mockRejectedValueOnce(new Error('原版总表校验超时'));
  try {
    const timeout = submit({ repairRevision: failed.revision, draft: firstScene() });
    await expect(timeout).rejects.toThrow('原版总表校验超时');
    await expect(timeout).rejects.not.toHaveProperty('performed');
    expect(requireAnalysis(root, projectId, taskId).failedFinal).toEqual(failed.failedFinal);
  } finally { render.mockRestore() }
});

it('repairs an accepted scene after final validation without rebuilding the task or resubmitting its last unit', async () => {
  const { taskId } = await run({ action: 'start', scenes: ['01', '03'] });
  const [first, last] = requireAnalysis(root, projectId, taskId).units;
  const good = firstScene(), bad = structuredClone(good);
  bad.scene_index[0].source_heading = 'SC01 不存在的标题';
  const submit = (unitId: string, payload: unknown) => run({ action: 'submit', unitId, payload, taskId });
  await submit(first.id, bad);
  const end = sceneDraft(2);
  await expect(submit(last.id, end)).rejects.toMatchObject({
    message: expect.stringContaining('status.recovery'), performed: 'draft_saved', taskId, unitId: last.id,
  });
  const failed = requireAnalysis(root, projectId, taskId);
  expect(failed).toMatchObject({ completed: 1, status: 'collecting', error: expect.stringContaining('原文标题找不到') });
  await expect(submit(last.id, end)).rejects.toMatchObject({
    message: expect.stringContaining('status.recovery'), performed: 'draft_retained', revision: failed.revision,
  });
  const status = await run({ action: 'status', taskId });
  expect(status.revision).toBe(failed.revision);
  const recovery = status.recovery as { units: { unitId: string; draftPath: string; sourcePath: string }[] };
  const clue = recovery.units.find(u => u.unitId === first.id)!;
  expect(clue).toMatchObject({ matchesScene: '01' });
  const next = await run({ action: 'next', taskId });
  expect(next.recovery).toEqual(recovery);
  expect(next.guide).toEqual(expect.stringContaining(first.id));
  expect(next).not.toHaveProperty('nextUnit');
  expect((await run({ action: 'start', scenes: ['01', '03'] })).nextUnit).toBeUndefined();
  expect(JSON.parse(String((await run({ action: 'material', taskId, path: clue.draftPath })).text))).toEqual(bad);
  expect((await run({ action: 'material', taskId, path: clue.sourcePath })).text).toBe(first.text);
  await expect(submit(first.id, { repairRevision: failed.revision - 1, draft: good })).rejects.toThrow('版本已变化');
  await expect(submit(first.id, { repairRevision: failed.revision, draft: { ...good, source_check: [] } })).rejects.toMatchObject({
    message: expect.stringContaining('source_check 应为对象'), performed: 'draft_retained', unitId: first.id, revision: failed.revision + 1,
  });
  const retry = await run({ action: 'next', taskId });
  expect(retry).toMatchObject({
    status: 'collecting', completed: 1, guide: expect.stringContaining('draft.json'),
    recovery: { reason: expect.stringContaining('原文标题找不到'), lastAttemptError: expect.stringContaining('source_check 应为对象'),
      units: [{ unitId: first.id, matchesScene: '01' }, { unitId: last.id }] },
  });
  expect(retry).not.toHaveProperty('nextUnit');
  expect(retry.revision).toBeGreaterThan(failed.revision);
  const lastDraft = await run({ action: 'material', taskId, path: 'repair/' + last.id + '/draft.json' });
  expect(JSON.parse(String(lastDraft.text))).toEqual(end);
  const final = await submit(first.id, { repairRevision: retry.revision, draft: good });
  expect(final).toMatchObject({ status: 'ready', completed: 2, total: 2, taskId });
  expect((await submit(last.id, end)).revision).toBe(final.revision);
  const saved = requireAnalysis(root, projectId, taskId);
  expect(saved.failedFinal).toBeUndefined();
  expect(saved.submissions).toBeUndefined();
  expect(saved.raw?.scene_index).toEqual([...good.scene_index, ...end.scene_index]);
});

it("recovers four accepted units and a saved fifth through the WorkBuddy MCP directory using only the corrected evidence field", async () => {
  // Extend the public example with a fifth scene and omit one evidenced character
  // from the first scene's source check, as in the interrupted workflow.
  writeScript(fixture("txt").trim() + "\n\n" + units[2].text.replaceAll("SC03", "SC05"));
  const drafts = [0, 1, 2, 3].map(sceneDraft);
  drafts.push(JSON.parse(JSON.stringify(sceneDraft(2)).replaceAll("03", "05")));
  const correct = drafts[0];
  const missingCharacter = structuredClone(correct);
  delete missingCharacter.source_check["01"][2].cast;
  const { taskId } = await run({ action: "start", mode: "full", rules: "沿用示例中的角色定妆。" });
  const unitIds = requireAnalysis(root, projectId, taskId).units.map(unit => unit.id);
  expect(unitIds).toHaveLength(5);
  for (let i = 0; i < 4; i++) {
    await run({ action: "submit", taskId, unitId: unitIds[i], payload: i === 0 ? missingCharacter : drafts[i] });
  }
  await expect(run({ action: "submit", taskId, unitId: unitIds[4], payload: drafts[4] })).rejects.toThrow("工作稿多列");

  const business = vi.fn(async (name: string, args: unknown) => {
    expect(name).toBe(dramaAnalysisTool.name);
    const result = await runProjectDramaAnalysis(root, projectId, dramaAnalysisTool.build(args as Record<string, unknown>), true);
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  });
  const directory = withCanvasDirectory({ listTools: async () => [dramaAnalysisTool], callTool: business },
    { argumentFormat: "object-or-json", continuationTaskId: String(taskId) });
  const relay = await createWorkBuddyMcpRelay(directory, await directory.listTools(), new AbortController().signal);
  let sequence = 0;
  async function call(args: unknown, direct = false) {
    const response = await fetch(relay.server.url, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: relay.server.headers[0].value },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++sequence, method: "tools/call",
        params: direct ? { name: dramaAnalysisTool.name, arguments: args }
          : { name: "oxlyc_canvas_run", arguments: { name: dramaAnalysisTool.name, arguments: args } } }),
    });
    expect(response.ok).toBe(true);
    const { result } = await response.json();
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }
  const submit = (payload: unknown) => ({ action: "submit", taskId, unitId: unitIds[0], payload });
  try {
    const { recovery } = await call({ action: "status", taskId });
    expect(recovery.units[0]).toMatchObject({ unitId: unitIds[0], matchesScene: "01" });
    const read = (path: string) => call({ action: "material", taskId, path });
    const base = await read(recovery.units[0].draftPath);
    expect(base.complete).toBe(true);
    expect(JSON.parse(base.text)).toEqual(missingCharacter);
    expect((await read(recovery.units[0].sourcePath)).text).toBe(units[0].text);

    const full = submit({ repairRevision: recovery.revision, draft: correct });
    const reached = business.mock.calls.length;
    await expect(call(JSON.stringify(full).slice(0, -1))).rejects.toThrow("本次未执行");
    expect(business).toHaveBeenCalledTimes(reached);
    expect(requireAnalysis(root, projectId, taskId).revision).toBe(recovery.revision);

    const metadataOnly = submit({ repairRevision: recovery.revision, draft: { meta: { title: "校对示例" } } });
    await expect(call(metadataOnly)).rejects.toThrow("scene_index");
    await expect(call(submit({ repairRevision: recovery.revision, draft: { ...correct, roles: [], rows: [] } }))).rejects.toThrow("版本");
    const retry = await call(JSON.stringify({ action: "status", taskId }));
    expect(retry).toMatchObject({ status: "collecting", completed: 4, total: 5, recovery: { lastAttemptError: expect.stringContaining("scene_index") } });
    const fields = { source_check: correct.source_check };
    const revision = retry.revision;
    for (const [invalid, reason] of [
      [{ fields }, "repairRevision"],
      [{ repairRevision: revision, fields: {} }, "顶层字段"],
      [{ repairRevision: revision, fields: { unknownField: true } }, "顶层字段"],
      [{ repairRevision: revision, fields: [] }, "应为对象"],
      [{ repairRevision: revision, draft: correct, fields }, "其中之一"],
      [{ repairRevision: recovery.revision, fields }, "版本"],
    ] as const) {
      await expect(call(submit(invalid))).rejects.toThrow(reason);
    }
    const pending = requireAnalysis(root, projectId, taskId);
    expect(pending.submissions?.[unitIds[0]]).toEqual(missingCharacter);
    expect(pending.failedFinal?.payload).toEqual(drafts[4]);
    expect(pending.revision).toBe(revision);

    const completed = await call({ action: "submit", unitId: unitIds[0], payload: { repairRevision: revision, fields } }, true);
    expect(completed).toMatchObject({ status: "ready", completed: 5, total: 5, taskId });
    const saved = requireAnalysis(root, projectId, taskId);
    expect(saved.receipts).toEqual(Object.fromEntries(unitIds.map((id, i) => [id, digest(drafts[i])])));
    expect(saved.promptSource).toBe(pending.promptSource);
    expect(saved.failedFinal).toBeUndefined();
    expect(saved.raw?.source_check).toMatchObject(correct.source_check);
  } finally { relay.close(); }
});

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
  expect(modeInstruction).toContain("「中文：」和「English:」");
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
  expect(replies[0]).toMatchObject({ status: "ready", completed: 1, deliveryStatus: expect.stringContaining("待入库") });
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
  const published = { status: "published", deliveryStatus: expect.stringContaining("已入库") };
  expect(await run({ action: "status", taskId })).toMatchObject(published);
  expect(await run(submit)).toMatchObject(published);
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
  expect(a.modeInstruction).toContain("changes 必须写明");
  expect(a.modeInstruction).toContain("换回旧装时追溯");
  expect(a.modeInstruction).toContain("缺项记入 meta.todos");
  expect(a.guide).not.toContain("资产第三列与 edit_prompt 只写");
  const raw = firstScene();
  await expect(run({ action: "submit", taskId: a.taskId, unitId: (a.nextUnit as { unitId: string }).unitId, payload: raw }))
    .rejects.toThrow("本次只拆资产清单");
  expect(requireAnalysis(root, projectId, a.taskId)).toMatchObject({ completed: 0, raw: null });
  for (const rows of Object.values(raw.assets) as string[][][]) for (const row of rows) row[2] = "";
  expect(await run({ action: "submit", taskId: a.taskId, unitId: (a.nextUnit as { unitId: string }).unitId, payload: raw }))
    .toMatchObject({ status: "analysis", deliveryStatus: expect.stringContaining("分析草稿待审核") });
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

it("accepts matching legacy scene prompt copies and still rejects unrelated scene edits", async () => {
  const start = await run({ action: "start", mode: "analysis", scenes: ["01"] });
  const raw = firstScene();
  for (const rows of Object.values(raw.assets) as string[][][]) for (const row of rows) row[2] = "";
  await run({ action: "submit", taskId: start.taskId, unitId: (start.nextUnit as { unitId: string }).unitId, payload: raw });
  const old = requireAnalysis(root, projectId, start.taskId);
  const row = (old.raw!.rows as { props: string[]; prop_items?: string[][] }[])[0];
  const prop = row.props[0];
  row.prop_items = [[prop, ""]];
  saveAnalysisTask(root, old);
  const update = structuredClone(old.raw!);
  const prompt = "一张缺角的红色纸质车票。";
  (update.assets as Record<string, string[][]>)["道具资产"].find(([name]) => name === prop)![2] = prompt;
  const copy = (update.rows as { prop_items: string[][] }[])[0].prop_items[0];
  copy[1] = "与已采纳的提示词不同";
  const save = () => saveAnalysisPrompts(root, projectId, old.taskId, old.revision, update);
  await expect(save()).rejects.toThrow("场次与摘句已改变");
  copy[1] = prompt;
  copy[0] = "另一个道具";
  await expect(save()).rejects.toThrow("场次与摘句已改变");
  copy[0] = prop;
  expect((await save()).raw?.rows).toEqual(update.rows);
});
