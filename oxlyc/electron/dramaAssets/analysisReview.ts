import { readDramaDocument } from "./libraryStore";
import { renderVerifiedMasterTable } from "./originalSkill";
import { detail, requireAnalysis } from "./projectAnalysis";
import { readBoundAnalysisScript } from "./analysisSource";
import { digest, saveAnalysisTask, withAnalysisLock } from "./analysisStore";
import { assetNeedsWriting, importDramaMasterTable, type DramaLibrary } from "../shared/drama/model";
import { updateLegacyPromptCopies } from "../shared/drama/legacyPromptCopies";
import type { PromptProfile, RawProject } from "../shared/drama/originalBreakdownMerge";
import { mergeScopedAnalysis } from "./scopedMerge";
import { splitBreakdownUnits, type BreakdownUnit } from "../shared/drama/originalBreakdownUnits";
import type { DramaSkillSource } from "../shared/dramaSkill";
import type { AnalysisImportGuard } from "../shared/drama/projectAnalysis";
import type { AnalysisTask } from "./analysisStore";

export { listAnalysisTasks as listProjectAnalyses } from "./analysisStore";

function verifyTaskScript(root: string, task: AnalysisTask) {
  const source = readBoundAnalysisScript(root, task.projectId, task.sourceRef, task.units);
  const signature = (unit: BreakdownUnit) =>
    JSON.stringify([unit.episode, unit.label, unit.text.trim()]);
  const expected = task.units.map(signature);
  const keys = new Set(expected);
  // A task saved before bare location headings were recognized can legitimately have one larger unit.
  for (const recognizeLocationHeadings of [true, false]) {
    const sourceUnits = splitBreakdownUnits(source, recognizeLocationHeadings);
    const selected = task.isWhole ? sourceUnits : sourceUnits.filter((u) => keys.has(signature(u)));
    if (digest(selected.map(signature)) === digest(expected)) return { sourceUnits, selected };
  }
  throw new Error("所选范围的剧本已经修改。请按最新正文重新发起分析，旧结果仍可查看和导出。");
}

/** Called synchronously immediately before the library's compare-and-swap, including after the preview was opened. */
export function assertAnalysisImport(root: string, projectId: string, guard: AnalysisImportGuard) {
  const task = requireAnalysis(root, projectId, guard.taskId);
  if (task.revision !== guard.revision || task.status !== "ready") throw new Error("分析任务已变化，请重新预览");
  verifyTaskScript(root, task);
}

export function saveAnalysisPrompts(root: string, projectId: string, id: string, revision: number, raw: RawProject) {
  return withAnalysisLock(root, async () => {
    const task = requireAnalysis(root, projectId, id);
    if (task.revision !== revision || task.status !== "analysis" || !task.raw)
      throw new Error("分析草稿已变化，请重新打开");
    const before = importDramaMasterTable(task.raw, undefined, true);
    const after = importDramaMasterTable(raw, undefined, true);
    if (digest(before.assets.map((a) => a.id)) !== digest(after.assets.map((a) => a.id)))
      throw new Error("写词时资产范围已改变");
    const expected = structuredClone({ rows: task.raw.rows, scene_index: task.raw.scene_index, canon: task.raw.canon });
    const previousPools = task.raw.assets as Record<string, string[][]>;
    const nextPools = raw.assets as Record<string, string[][]>;
    const changed = new Map<string, Map<string, string>>();
    for (const [category, rows] of Object.entries(nextPools)) {
      const old = new Map(previousPools[category]?.map(([name, , prompt]) => [name, prompt]));
      changed.set(category, new Map(rows.filter(([name, , prompt]) => old.get(name) !== prompt)
        .map(([name, , prompt]) => [name, prompt])));
    }
    updateLegacyPromptCopies(expected, (category, name) => changed.get(category)?.get(name));
    for (const field of ["rows", "roles", "scene_index", "source_check"] as const) {
      const submitted = digest(raw[field] ?? null);
      if (submitted === digest(task.raw[field] ?? null)) continue;
      if ((field === "rows" || field === "scene_index") && submitted === digest(expected[field] ?? null)) continue;
      throw new Error("写词时场次与摘句已改变，请重新读取分析草稿");
    }
    if (!after.assets.some(assetNeedsWriting)) {
      const rendered = await renderVerifiedMasterTable(raw, task.units.map((u) => u.text).join(""));
      raw = rendered.raw;
      task.html = rendered.html;
      task.status = "ready";
      const meta = raw.meta as {
        prompt_profile?: PromptProfile;
        asset_prompt_profiles?: Record<string, Record<string, PromptProfile>>;
      };
      const sources = new Set<string>();
      for (const [category, rows] of Object.entries(raw.assets as Record<string, string[][]>)) {
        for (const [name] of rows) {
          const profile = meta?.asset_prompt_profiles?.[category]?.[name] ?? meta?.prompt_profile ?? task.profile;
          sources.add(profile.mode === "builtin" ? "原版内置写词规则" : profile.source);
        }
      }
      task.promptSource = [...sources].join("、") || "原版内置写词规则";
    }
    task.raw = raw;
    saveAnalysisTask(root, task);
    return detail(task);
  });
}

export async function prepareAnalysisImport(root: string, projectId: string, id: string) {
  const task = requireAnalysis(root, projectId, id);
  const result = detail(task);
  if (!result.source || !task.raw) throw new Error("提示词和原版校核完成后可以入库");
  const current = readDramaDocument(root, projectId);
  const oldSource = current.document?.skillSource as DramaSkillSource | undefined;
  const oldLibrary = current.document?.library as DramaLibrary | undefined;
  const { sourceUnits, selected } = verifyTaskScript(root, task);
  const base = digest(oldLibrary ?? null);
  if ((task.isWhole && !task.sourceRef) || !oldLibrary?.scenes.length) return { base, source: result.source };
  if (!oldSource)
    throw new Error("已有资产缺少可合并的原始工作稿。请导入原工作稿或用全剧范围分析；本次分场总表仍可导出。");
  const { raw, script } = mergeScopedAnalysis(oldSource, task.raw, selected, sourceUnits, task.profile);
  const rendered = await renderVerifiedMasterTable(raw, script || undefined);
  return { base, source: { ...result.source, script, ...rendered } };
}
