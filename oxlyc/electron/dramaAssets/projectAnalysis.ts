import fs from "node:fs";
import { createHash } from "node:crypto";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { listNativeCanvasSkills } from "../ai/nativeCanvas/skills";
import type { DramaLibrary } from "../shared/drama/model";
import { bundledDramaSkillId, type DramaSkillSource } from "../shared/dramaSkill";
import { selectAnalysisSource } from "./analysisSource";
import { splitBreakdownUnits, type BreakdownUnit } from "../shared/drama/originalBreakdownUnits";
import { mergeBreakdownUnit, priorDirectory, record, type PromptProfile } from "../shared/drama/originalBreakdownMerge";
import type { AnalysisDetail } from "../shared/drama/projectAnalysis";
import { readDramaDocument } from "./libraryStore";
import { readWritingSkillResource, resolveDramaSkill } from "./skillBinding";
import { bindWritingSkillPackage } from "./writingSkillBinding";
import { effectiveProjectPromptSkill, hiddenInstalledWritingSkills, setProjectPromptSkill } from "./writingSettings";
import { isDirectoryWritingSkill, listDirectoryWritingSkills } from "./writingDirectory";
import { includeProjectReferences } from "./analysisCatalog";
import { renderOriginalMasterTable } from "./originalSkill";
import {
  digest,
  listAnalysisTasks,
  readAnalysisTask,
  saveAnalysisTask,
  summary,
  withAnalysisLock,
  type AnalysisTask,
} from "./analysisStore";

import { annotateModelProps, basicPortraitRule, characterIdentityRule, propBreakdownRule } from '../shared/drama/productionRules'

const submitGuide =
  "按本任务绑定的原版 Skill 逐段提交。先读 material 列出的 SKILL.md、字段契约及适用规则。用 submit(taskId,unitId,payload) 交本段 JSON。每段包含 meta、roles、scene_index、rows、assets（三类）和 source_check，每场每个片段附本段原句。按原文场号，跨集重号使用唯一的集场号及 source_heading。沿用先前的角色 key 和资产标准名。meta.character_relations 的每项为 {from,to,label,sceneId,quote}，from/to 为角色 key，quote 为该场 source_check 中的连续原句；只有同场时留空。收到 ready 或 analysis 后向用户提供打开全剧资产库的入口。";

function sceneNumber(label: string) {
  const match =
    /^(?:(?:SC(?:ENE)?\.?\s*[-#]?\s*)|第\s*|场(?:次|景)\s*[：:]?\s*)?(\d+(?:[-－]\d+)?[a-z]?)(?:场|\b|(?=[\s：:·.、—–-]))/iu.exec(
      label,
    );
  return match?.[1]
    .toLowerCase()
    .replace(/－/g, "-")
    .replace(/(^|-)0+(?=\d)/g, "$1");
}
function selectUnits(all: BreakdownUnit[], args: Record<string, unknown>) {
  const episode = typeof args.episode === "string" ? args.episode.trim() : "";
  const episodes = [...new Set(all.map((u) => u.episode).filter(Boolean))];
  const exact = episodes.find((e) => e === episode);
  const matches = exact ? [exact] : episodes.filter((e) => e.includes(episode));
  if (episode && matches.length !== 1) throw new Error("集名不明确，请选择：" + episodes.join("、"));
  const inEpisode = episode ? all.filter((u) => u.episode === matches[0]) : all;
  if (args.scenes === undefined) return inEpisode;
  if (!Array.isArray(args.scenes) || !args.scenes.length) throw new Error("scenes 需要一个或多个场次名称");
  const ids = new Set<string>();
  for (const name of args.scenes) {
    if (typeof name !== "string" || !name.trim()) throw new Error("场名不能为空");
    const s = name.trim();
    const num = sceneNumber(s);
    let found = inEpisode.filter((u) => u.label === s || u.id === s);
    if (!found.length && num) found = inEpisode.filter((u) => sceneNumber(u.label) === num);
    if (!found.length) found = inEpisode.filter((u) => u.label.includes(s));
    if (found.length !== 1)
      throw new Error("无法唯一确定场次「" + s + "」，可用场次：" + inEpisode.map((u) => u.label).join("、"));
    ids.add(found[0].id);
  }
  return inEpisode.filter((u) => ids.has(u.id));
}
function resolveWritingId(value: string) {
  if (!value || isDirectoryWritingSkill(value)) return value;
  const hidden = new Set(hiddenInstalledWritingSkills());
  if (value.startsWith("user:")) {
    if (hidden.has(value)) throw new Error("所选写词 Skill 已移除。");
    return value;
  }
  const found = [...listNativeCanvasSkills(), ...listDirectoryWritingSkills()].filter((s) => !hidden.has(s.id) && s.name === value && s.name !== "drama-master-table");
  if (found.length !== 1)
    throw new Error("无法唯一确定提示词 Skill「" + value + "」。请从资产库写词设置选择已导入的 Skill。");
  return found[0].id;
}
async function startTask(root: string, projectId: string, args: Record<string, unknown>) {
  const origin = selectAnalysisSource(root, projectId, args);
  if ("sources" in origin)
    return {
      status: "source_required" as const,
      sources: origin.sources,
      guide:
        "有多份文字节点。按用户指定的画布、标题或发送时的选中节点定位来源；仍有歧义时只询问要用哪份。再次调用 start，在 payload 里带所选条目的 sourceCanvasId 和 sourceNodeId。",
    };
  const { script, title, ref } = origin;
  const all = splitBreakdownUnits(script);
  const units = selectUnits(all, args);
  const mode = args.mode ?? "full";
  if (mode !== "full" && mode !== "analysis") throw new Error("分析模式无效");
  const current = readDramaDocument(root, projectId).document;
  const source = current?.skillSource as DramaSkillSource | undefined;
  const skillId = source?.skillId || bundledDramaSkillId;
  if (args.promptSkill !== undefined && typeof args.promptSkill !== "string")
    throw new Error("提示词 Skill 需要名称或编号");
  if (args.rules !== undefined && typeof args.rules !== "string") throw new Error("本次写词规则需要文本");
  const requested =
    args.promptSkill === undefined ? (effectiveProjectPromptSkill(root, projectId) ?? "") : (args.promptSkill as string);
  const promptSkillId = resolveWritingId(requested.trim());
  const manual = (args.rules as string | undefined)?.trim() || "";
  const project = { root, projectId };
  const info = await resolveDramaSkill(skillId, !promptSkillId && !manual, project);
  const selected = promptSkillId && !manual ? bindWritingSkillPackage(promptSkillId) : undefined;
  if (args.rememberPromptSkill === true && args.promptSkill === undefined)
    throw new Error("保存项目规则时请明确指定 promptSkill");
  const rules = manual || info.packagePrompt || "";
  const fingerprint = manual
    ? createHash("sha256").update(manual).digest("hex")
    : selected?.fingerprint || info.packageFingerprint || "";
  const profile: PromptProfile = selected || rules
    ? { mode: "external", source: manual ? "本次写词规则" : selected?.name || "prompt-skill", fingerprint }
    : { mode: "builtin", source: "prompt-skill", fingerprint: "" };
  const isWhole = args.scenes === undefined && !args.episode;
  const taskId = digest([
    projectId,
    units.map((u) => [u.id, u.label, u.episode, u.text]),
    isWhole,
    info.sha256,
    mode,
    profile,
    promptSkillId,
    ...(ref ? [ref.sourceCanvasId, ref.sourceNodeId] : []),
  ]);
  if (args.rememberPromptSkill === true) {
    setProjectPromptSkill(root, projectId, promptSkillId);
  }
  const old = readAnalysisTask(root, projectId, taskId);
  if (old) return old;
  const library = current?.library as DramaLibrary | undefined;
  const images = current?.generation as Record<string, { selected?: { name: string } }> | undefined;
  const confirmedAssets = library?.assets.flatMap((a) => {
    const reference = images?.[a.id]?.selected?.name;
    return !a.archived && (reference || a.prompt !== a.sourcePrompt)
      ? [{ name: a.canonicalName, reference, ...(a.prompt !== a.sourcePrompt && { prompt: a.prompt }) }]
      : [];
  });
  const task: AnalysisTask = {
    version: 1,
    taskId,
    projectId,
    revision: 0,
    mode,
    isWhole,
    profile,
    rules,
    skillId,
    scriptTitle: title,
    ...(ref && { sourceRef: ref }),
    confirmedAssets,
    skillVersion: info.version,
    skillSha: info.sha256,
    promptSkillId: promptSkillId || undefined,
    promptSource: mode === "analysis" ? "仅分析，稍后写词" : profile.mode === "external" ? profile.source : "原版内置写词规则",
    materials: [
      { path: "SKILL.md", text: info.instructions },
      ...info.references.filter((r) => profile.mode === "builtin" || r.path !== "references/03-prompt-rules.md"),
    ],
    ...(selected && { bound: selected }),
    attachments: info.promptAttachments || [],
    receipts: {},
    raw: null,
    ...(source && { projectDirectory: priorDirectory(source.raw), existingRaw: source.raw }),
    units,
    total: units.length,
    completed: 0,
    status: "collecting",
    updatedAt: 0,
    scope:
      isWhole && ref
        ? title
        : isWhole
          ? "全剧"
          : args.episode && !args.scenes
            ? String(args.episode)
            : units.map((u) => u.label).join("、"),
  };
  saveAnalysisTask(root, task);
  return task;
}
function taskResult(task: AnalysisTask) {
  return {
    ...summary(task),
    openAction: { type: "openDramaAssets", projectId: task.projectId, taskId: task.taskId, label: "打开全剧资产库" },
  };
}
function workUnit(task: AnalysisTask) {
  const unit = task.units[task.completed];
  if (!unit) return taskResult(task);
  return {
    ...taskResult(task),
    nextUnit: { unitId: unit.id, heading: unit.label, episode: unit.episode, text: unit.text },
    guide: [submitGuide, propBreakdownRule, characterIdentityRule, task.mode === 'full' ? basicPortraitRule : ''].filter(Boolean).join('\n'),
    modeInstruction:
      task.mode === "analysis"
        ? "本次只分析关系及资产。三类资产行的第三列写空串，稍后统一写词。已有同一人物底图、只换衣装的造型，在 look_edits 登记 source_asset 和 edit_kind=wardrobe，编辑词也留到写词阶段。"
        : "人物定妆的取景、视角、风格与提示词格式由本次写词规则决定，按该规则和剧本写入人物资产行第三列。场景和道具按相应类别写词。已有同一人物底图且只换衣装时，在 look_edits 登记 source_asset 和 edit_kind=wardrobe。目标人物资产行第三列及该条目的编辑词只写换上的衣物、鞋帽与配饰。有妆发、伤情等变化时另写实际编辑要求。",
    confirmedAssets: task.confirmedAssets,
    existingProjectDirectory: task.projectDirectory,
    priorDirectory: priorDirectory(task.raw),
    materialPaths: [...task.materials.map((m) => m.path), ...(task.bound ? ["writing/SKILL.md"] : task.rules ? ["writing-rules"] : [])],
    ...(task.mode === "full" && (task.bound ? { writingMaterials: "用 material 读取 writing/SKILL.md，仅按其指引读取 writing/ 下所需的相对路径。目录可列文件，图片用 reference 读取。不支持执行脚本；确需执行时应告知用户。" }
      : task.rules ? { writingMaterials: "用 material 读取 writing-rules，按 nextOffset 续读至末尾，按所选规则编写定妆提示词。" } : {})),
    references: task.attachments.map((a) => ({ attachmentId: a.id, fileName: a.fileName, contentType: a.contentType })),
  };
}
export function requireAnalysis(root: string, id: string, taskId: unknown) {
  const task = readAnalysisTask(root, id, taskId);
  if (!task) throw new Error("当前项目找不到这项分析任务");
  return task;
}
export function detail(task: AnalysisTask): AnalysisDetail {
  const script = task.units.map((u) => u.text).join("");
  return {
    ...summary(task),
    script,
    raw: task.raw,
    writing: {
      skillId: task.skillId,
      promptSkillId: task.promptSkillId,
      ...(task.bound && { bound: task.bound }),
      rules: task.bound ? "" : task.rules || task.materials.find((m) => m.path === "references/03-prompt-rules.md")?.text || "",
      profile: task.profile,
      attachments: task.attachments,
    },
    ...(task.raw && task.html
      ? {
          source: {
            raw: task.raw,
            html: task.html,
            script,
            sourceChecked: true,
            skillId: task.skillId,
            sha256: task.skillSha,
            version: task.skillVersion,
            promptSource: task.promptSource,
            promptSkillId: task.promptSkillId,
          },
        }
      : {}),
  };
}

async function runAnalysis(
  root: string,
  projectId: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (args.action === "start")
    return withAnalysisLock(root, async () => {
      const task = await startTask(root, projectId, args);
      if (task.status === "source_required") return task;
      return {
        ...workUnit(task),
        skill: {
          name: "drama-master-table",
          version: task.skillVersion,
          sha256: task.skillSha,
          instructions: task.materials.find((m) => m.path === "SKILL.md")?.text,
        },
      };
    });
  if (args.action === "status" && !args.taskId)
    return { tasks: listAnalysisTasks(root, projectId), openAction: { type: "openDramaAssets", projectId } };
  if (args.action === "submit")
    return withAnalysisLock(root, async () => {
      const task = requireAnalysis(root, projectId, args.taskId);
      const unitId = args.unitId;
      if (typeof unitId !== "string" || !task.units.some((unit) => unit.id === unitId)) throw new Error("分段编号无效");
      const delta = record(args.payload, "本段工作稿");
      if (Buffer.byteLength(JSON.stringify(delta)) > 8 * 1024 * 1024) throw new Error("单段工作稿超过 8 MB");
      const submitted = digest(delta);
      if (task.receipts[unitId] === submitted) return taskResult(task);
      const unit = task.units[task.completed];
      if (unit?.id !== unitId || task.status !== "collecting")
        throw new Error("该分段已提交或顺序有变化，请先读取当前进度");
      try {
        const base = includeProjectReferences(delta, task.raw, task.existingRaw, task.profile);
        const merged = mergeBreakdownUnit(base, annotateModelProps(delta, base), unit.text, task.profile, task.mode === "analysis", true);
        const last = task.completed + 1 === task.total;
        const rendered =
          last && task.mode === "full"
            ? await renderOriginalMasterTable(merged.raw, task.units.map((u) => u.text).join(""))
            : null;
        task.raw = merged.raw;
        task.completed++;
        task.receipts[unitId] = submitted;
        if (rendered) task.html = rendered.html;
        if (last) task.status = rendered ? "ready" : "analysis";
        delete task.error;
      } catch (error) {
        task.error = error instanceof Error ? error.message : String(error);
        saveAnalysisTask(root, task);
        throw error;
      }
      saveAnalysisTask(root, task);
      return taskResult(task);
    });
  const task = requireAnalysis(root, projectId, args.taskId);
  if (args.action === "next") return workUnit(task);
  if (args.action === "status") return taskResult(task);
  if (args.action === "material") {
    let material =
      args.path === "writing-rules" ? task.rules : task.materials.find((m) => m.path === args.path)?.text;
    if (task.bound && typeof args.path === "string" && args.path.startsWith("writing/")) {
      const resource = readWritingSkillResource(task.bound.id, args.path.slice(8) || ".", { root, projectId });
      if ("entries" in resource) return { path: args.path, entries: resource.entries };
      if ("attachment" in resource) return { path: args.path, attachmentId: args.path, contentType: resource.attachment.contentType };
      material = resource.text;
    }
    if (material == null || (args.path === "writing-rules" && !material)) throw new Error("任务中没有这份写词材料或 Skill 文件");
    const offset = args.offset ?? 0;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > material.length)
      throw new Error("材料读取位置无效");
    const text = material.slice(offset, offset + 16000);
    return {
      path: args.path,
      text,
      nextOffset: offset + text.length,
      complete: offset + text.length >= material.length,
    };
  }
  if (args.action === "reference") {
    let attachment = task.attachments.find((a) => a.id === args.attachmentId);
    if (task.bound && typeof args.attachmentId === "string" && args.attachmentId.startsWith("writing/")) {
      const resource = readWritingSkillResource(task.bound.id, args.attachmentId.slice(8), { root, projectId });
      if ("attachment" in resource) attachment = resource.attachment;
    }
    const file = attachment && absolutePathFromLocalAssetUrl(attachment.url, projectId);
    if (!file || !attachment) throw new Error("任务的参考图不存在");
    return { mimeType: attachment.contentType, data: fs.readFileSync(file).toString("base64") };
  }
  throw new Error("未知全剧资产分析操作");
}

export async function runProjectDramaAnalysis(root: string, projectId: string, args: Record<string, unknown>) {
  const result = await runAnalysis(root, projectId, args);
  if (result.status === "ready") {
    const applied = readDramaDocument(root, projectId).document?.appliedAnalysisTasks;
    if (Array.isArray(applied) && applied.includes(result.taskId)) return { ...result, status: "published" };
  }
  return result;
}
