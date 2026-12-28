import fs from "node:fs";
import { createHash } from "node:crypto";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { projectWritingOptions, resolveWritingId } from "./writingSkillName";
import type { DramaLibrary } from "../shared/drama/model";
import { bundledDramaSkillId, type DramaSkillSource } from "../shared/dramaSkill";
import { selectAnalysisSource, selectAttachedAnalysisSource, type AnalysisAttachmentSource } from "./analysisSource";
import { analysisUnitContent, inlineAnalysisMaterialChars, readAnalysisUnitMaterial } from "./analysisUnitMaterials";
import { materialPage } from "./materialPage";
import { analysisDesignContext, analysisDesignGuide, readAnalysisDesignImage } from "./analysisDesign";
import { splitBreakdownUnits } from "../shared/drama/originalBreakdownUnits";
import { selectBreakdownScope } from "./analysisScope";
import { priorDirectory, type PromptProfile } from "../shared/drama/originalBreakdownMerge";
import { analysisDeliveryStatus, type AnalysisDetail } from "../shared/drama/projectAnalysis";
import { readDramaDocument } from "./libraryStore";
import { publishAnalysisCards } from "./analysisPublication";
import { readWritingSkillResource, resolveDramaSkill } from "./skillBinding";
import { bindWritingSkillPackage } from "./writingSkillBinding";
import { withOriginalExampleMaterials } from "./originalSkill";
import { setProjectPromptSkill } from "./writingSettings";
import { readRecoveryMaterial, recoveryInfo, submitAnalysisUnit } from "./analysisSubmission";
import {
  digest,
  listAnalysisTasks,
  readAnalysisTask,
  requireAnalysis,
  saveAnalysisTask,
  summary,
  withAnalysisLock,
  type AnalysisTask,
} from "./analysisStore";

import { assetVersionRule, authoredCharacterBreakdownRule, characterInventoryRule, fullCharacterBreakdownRule, propBreakdownRule, wardrobeBreakdownRule } from '../shared/drama/productionRules'
import { characterRelationGuide } from '../shared/drama/characterRelations'
import { visualBreakdownGuide } from '../shared/drama/visualAnalysis'
import { paletteGuide } from '../shared/drama/palette/recommend'
import { isVisualWriter, visualSubjectRule } from '../shared/drama/visualProfile'

const submitGuide =
  "使用 start 或 next 返回的当前段。已返回的 Skill 正文及同一任务中读过的规则可直接沿用，缺少的材料按 materialPaths 读取。用 submit(taskId,unitId,payload) 交本段 JSON。每段包含 meta、roles、scene_index、rows、assets（三类）和 source_check。每场每个片段的摘句从本段原文直接复制，保留原标点。按原文场号，跨集重号使用唯一的集场号及 source_heading。沿用先前的角色 key 和资产标准名。"
  + characterRelationGuide
  + "退稿后按错误提示读取同一任务的 status.recovery，用已保存稿修正出错字段。进度以已交稿段数为准。成稿后向用户转达 deliveryStatus 和全剧资产库入口。";

type AnalysisTurn = {
  assertActive: () => void; command?: string; rescanId?: string;
  publicationMode?: import("../shared/drama/publicationMode").AnalysisPublicationMode;
  expectedLibraryRevision?: number;
};

async function startTask(root: string, projectId: string, args: Record<string, unknown>, fromCanvas: boolean,
  attachment?: AnalysisAttachmentSource, turn?: AnalysisTurn) {
  const origin = attachment || args.attachmentId !== undefined
    ? selectAttachedAnalysisSource(args, fromCanvas ? attachment : undefined)
    : selectAnalysisSource(root, projectId, args);
  if ("sources" in origin)
    return {
      status: "source_required" as const,
      sources: origin.sources,
      guide:
        "有多份文字节点。按用户指定的画布、标题或发送时的选中节点定位来源；仍有歧义时只询问要用哪份。再次调用 start，在 payload 里带所选条目的 sourceCanvasId 和 sourceNodeId。",
    };
  const { script, title, ref } = origin;
  const all = splitBreakdownUnits(script);
  const { units, isWhole } = selectBreakdownScope(all, args, turn?.command);
  if (args.promptSkill !== undefined && typeof args.promptSkill !== "string")
    throw new Error("提示词 Skill 需要名称或编号");
  if (args.rules !== undefined && typeof args.rules !== "string") throw new Error("本次写词规则需要文本");
  const manual = (args.rules as string | undefined)?.trim() || "";
  const mode = args.mode ?? (fromCanvas && args.promptSkill === undefined && !manual ? "analysis" : "full");
  if (mode !== "full" && mode !== "analysis") throw new Error("分析模式无效");
  // A list-only job has the same identity across canvas clients and project BOTs.
  const listOnly = mode === "analysis" && args.promptSkill === undefined && !manual;
  const options = !listOnly && args.promptSkill === undefined && !manual
    ? projectWritingOptions(root, projectId) : undefined;
  if (options?.choiceRequired && mode !== "analysis")
    return { ...options.choiceRequired, guide: options.choiceRequired.guide + " 也可选「仅拆清单」，用 mode=analysis 继续。" };
  const writingDeferred = listOnly || !!options?.choiceRequired;
  const promptSkillId = writingDeferred || manual ? "" : resolveWritingId(((args.promptSkill as string | undefined) ?? options?.preferred?.id ?? "").trim());
  const current = readDramaDocument(root, projectId).document;
  const source = current?.skillSource as DramaSkillSource | undefined;
  const skillId = source?.skillId || bundledDramaSkillId;
  const project = { root, projectId };
  const info = await resolveDramaSkill(skillId, !writingDeferred && !promptSkillId && !manual, project);
  turn?.assertActive();
  attachment?.assertActive();
  const selected = promptSkillId && !manual ? bindWritingSkillPackage(promptSkillId) : undefined;
  if (args.rememberPromptSkill === true && args.promptSkill === undefined)
    throw new Error("保存项目规则时请明确指定 promptSkill");
  const rules = manual || info.packagePrompt || "";
  const fingerprint = manual
    ? createHash("sha256").update(manual).digest("hex")
    : selected?.fingerprint || info.packageFingerprint || "";
  const profile: PromptProfile = selected || rules
    ? { mode: "external", source: manual ? "本次写词规则" : selected?.name || "prompt-skill", fingerprint, ...(selected && { promptSkillId }) }
    : { mode: "builtin", source: "prompt-skill", fingerprint: "", promptSkillId: "" };
  const sourceKey: string[] = [];
  if (ref && "attachmentUrl" in ref) {
    sourceKey.push("attachment", ref.attachmentUrl, ref.textSha256);
    for (const design of attachment?.designs ?? []) sourceKey.push("design", design.url, design.title, design.checksum);
    if (attachment?.designBrief) sourceKey.push("design-brief", attachment.designBrief);
    // A scoped selection needs the complete source for scene ordering at import.
    if (units.map(unit => unit.text).join("") !== script) ref.fullScript = script;
  } else if (ref) sourceKey.push(ref.sourceCanvasId, ref.sourceNodeId);
  const taskKey = [
    projectId,
    units.map((u) => [u.id, u.label, u.episode, u.text]),
    isWhole,
    info.sha256,
    mode,
    { mode: profile.mode, source: profile.source, fingerprint: profile.fingerprint },
    promptSkillId,
  ];
  // One new task per explicit rescan, stable for repeat calls during this turn.
  if (turn?.rescanId) sourceKey.push("fresh-scan", turn.rescanId);
  const taskId = digest([...taskKey, ...(writingDeferred ? ["writing-deferred"] : []), ...sourceKey]);
  if (args.rememberPromptSkill === true && !manual) {
    setProjectPromptSkill(root, projectId, promptSkillId);
  }
  // Before list-only delivery, a job with the built-in writer had no deferred marker.
  const old = readAnalysisTask(root, projectId, taskId)
    ?? (listOnly ? readAnalysisTask(root, projectId, digest([...taskKey, ...sourceKey])) : null);
  if (old) return old;
  const library = (turn?.publicationMode === "replace" ? undefined : current?.library) as DramaLibrary | undefined;
  const images = current?.generation as Record<string, { selected?: { name: string } }> | undefined;
  const confirmedAssets = library?.assets.flatMap((a) => {
    const reference = images?.[a.id]?.selected?.name;
    const roleKey = a.category === "character" && a.subjectId?.startsWith("role:") ? a.subjectId.slice(5) : undefined;
    return !a.archived && !a.identityReview && (reference || a.prompt !== a.sourcePrompt || (listOnly && roleKey))
      ? [{ name: a.canonicalName, reference, ...(roleKey && { roleKey, subject: a.subject }),
          ...(!listOnly && a.prompt !== a.sourcePrompt && { prompt: a.prompt }) }]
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
    ...(writingDeferred && { writingDeferred }),
    skillId,
    scriptTitle: title,
    ...(ref && { sourceRef: ref }),
    ...(attachment?.designs?.length && { designs: attachment.designs, designBrief: attachment.designBrief }),
    confirmedAssets,
    skillVersion: info.version,
    skillSha: info.sha256,
    promptSkillId: selected ? promptSkillId : undefined,
    promptSource: mode === "analysis" ? "仅分析，稍后写词" : profile.mode === "external" ? profile.source : "原版内置写词规则",
    materials: withOriginalExampleMaterials([
      { path: "SKILL.md", text: info.instructions },
      ...info.references.filter((r) => (!writingDeferred && profile.mode === "builtin") || r.path !== "references/03-prompt-rules.md"),
    ], info.version),
    ...(selected && { bound: selected }),
    attachments: info.promptAttachments || [],
    receipts: {},
    ...(mode === "full" && { submissions: {} }),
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
          : turn?.command
            ? units.map(u => u.episode && u.episode !== u.label ? u.episode + " · " + u.label : u.label).join("、")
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
    ...(task.designs?.length && {
      designDocuments: analysisDesignContext(task.designs), designBrief: task.designBrief,
    }),
    ...((task.failedFinal || task.failedUnit) && { recovery: recoveryInfo(task) }),
    openAction: { type: "openDramaAssets", projectId: task.projectId, taskId: task.taskId, label: "打开全剧资产库" },
  };
}
function workUnit(task: AnalysisTask) {
  const result = taskResult(task);
  if (result.recovery) return { ...result, guide: result.recovery.guide };
  const unit = task.units[task.completed];
  if (!unit) return result;
  const { nextUnit, context, paths } = analysisUnitContent(task, unit);
  const materials = withOriginalExampleMaterials(task.materials, task.skillVersion);
  return {
    ...result,
    nextUnit,
    guide: [submitGuide, ...(task.designs?.length ? [analysisDesignGuide] : []),
      visualBreakdownGuide, paletteGuide(task.raw), assetVersionRule, propBreakdownRule, task.mode === 'full' ?
      (isVisualWriter(task.profile) ? fullCharacterBreakdownRule + visualSubjectRule : authoredCharacterBreakdownRule) :
      '核对 confirmedAssets 的 subject 和 name。同一人物沿用 roleKey 作为 role_key，大小写保持一致。新造型只改资产名，场号、服装描述放入使用记录。'].join('\n'),
    modeInstruction:
      task.mode === "analysis"
        ? "本次只分析关系及资产。三类资产行的第三列写空串，稍后统一写词。" + characterInventoryRule
        : "人物定妆的取景、视角、风格与提示词格式由本次写词规则决定，按该规则和剧本写入人物资产行第三列。场景和道具按相应类别写词。同一资产词有中英文两版时，保留两版完整正文，在各版开头分别标明「中文：」和「English:」，供资产库切换查看。" + wardrobeBreakdownRule(task.profile),
    ...context,
    materialGuide: "用同一 taskId 的 material 按需读取缺少的资料。仅当 complete=false 时，按原 path 和返回的 nextOffset 续读。complete=true 时该文件已读完，继续下一步。"
      + (paths.length ? "有 textMaterial 时须读完本段原文，按本段涉及的人物、资产与连戏核对项目资料，再用原 unitId 一次提交。" : ""),
    materialPaths: [...materials.map((m) => m.path), ...(task.designs ?? []).map(m => m.path),
      ...(task.bound ? ["writing/SKILL.md"] : task.rules ? ["writing-rules"] : []), ...paths],
    ...(task.mode === "full" && (task.bound ? { writingMaterials: "沿用本任务已读的 writing/SKILL.md，缺少时用 material 读取。仅按其指引读取 writing/ 下所需的相对路径。目录可列文件，图片用 reference 读取。不支持执行脚本，确需执行时应告知用户。" }
      : task.rules ? { writingMaterials: "沿用本任务已读的 writing-rules，缺少时用 material 读完，按所选规则编写定妆提示词。" } : {})),
    references: [
      ...task.attachments.map((a) => ({ attachmentId: a.id, fileName: a.fileName, contentType: a.contentType })),
      ...(task.designs ?? []).flatMap(doc => doc.pictures.map(({ attachmentId, fileName, contentType }) =>
        ({ attachmentId, fileName, contentType, source: doc.path }))),
    ],
  };
}
export { requireAnalysis } from "./analysisStore";
export function detail(task: AnalysisTask): AnalysisDetail {
  const script = task.units.map((u) => u.text).join("");
  return {
    ...summary(task),
    isWhole: task.isWhole,
    script,
    raw: task.raw,
    writing: task.writingDeferred ? undefined : {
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
  fromCanvas: boolean,
  attachment?: AnalysisAttachmentSource,
  turn?: AnalysisTurn,
): Promise<Record<string, unknown>> {
  if (args.action === "start")
    return withAnalysisLock(root, async () => {
      turn?.assertActive();
      const replacing = turn?.publicationMode && turn.publicationMode !== "append";
      const libraryRevision = replacing ? readDramaDocument(root, projectId).revision : undefined;
      const task = await startTask(root, projectId, args, fromCanvas, attachment, turn);
      if (task.status === "source_required" || task.status === "writing_skill_required") return task;
      const instructions = task.materials.find((m) => m.path === "SKILL.md")?.text;
      return {
        ...workUnit(task),
        ...(replacing && { libraryRevision }),
        skill: {
          name: "drama-master-table",
          version: task.skillVersion,
          sha256: task.skillSha,
          ...(instructions && instructions.length > inlineAnalysisMaterialChars
            ? { instructionsMaterial: { path: "SKILL.md", characters: instructions.length } } : { instructions }),
        },
      };
    });
  if (args.action === "status" && !args.taskId)
    return { tasks: listAnalysisTasks(root, projectId), openAction: { type: "openDramaAssets", projectId } };
  if (args.action === "publish") {
    if (!fromCanvas) throw new Error("请在画布助手或全剧资产库确认入库。");
    const mode = turn?.publicationMode ?? "append";
    if (mode !== "append" && turn?.expectedLibraryRevision === undefined) throw new Error("请先核对要替换的资产库版本。");
    const { task, mode: publicationMode, total, ...receipt } = await publishAnalysisCards(
      root, projectId, args.taskId, args.revision, turn?.assertActive, mode, turn?.expectedLibraryRevision);
    return { ...taskResult(task), status: "published", ...receipt, publicationMode, totalAssets: total };
  }
  if (args.action === "submit")
    return withAnalysisLock(root, async () => {
      turn?.assertActive();
      const task = requireAnalysis(root, projectId, args.taskId);
      await submitAnalysisUnit(root, task, args.unitId, args.payload);
      return taskResult(task);
    });
  const task = requireAnalysis(root, projectId, args.taskId);
  if (args.action === "next") return workUnit(task);
  if (args.action === "status") return taskResult(task);
  if (args.action === "material") {
    let material =
      typeof args.path === "string" && args.path.startsWith("repair/") ? readRecoveryMaterial(task, args.path)
        : typeof args.path === "string" && args.path.startsWith("design/") ? task.designs?.find(doc => doc.path === args.path)?.text
        : typeof args.path === "string" && args.path.startsWith("analysis/") ? readAnalysisUnitMaterial(task, args.path)
        : args.path === "writing-rules" ? task.rules : withOriginalExampleMaterials(task.materials, task.skillVersion).find((m) => m.path === args.path)?.text;
    if (task.bound && typeof args.path === "string" && args.path.startsWith("writing/")) {
      const resource = readWritingSkillResource(task.bound.id, args.path.slice(8) || ".", { root, projectId });
      if ("entries" in resource) return { path: args.path, entries: resource.entries };
      if ("attachment" in resource) return { path: args.path, attachmentId: args.path, contentType: resource.attachment.contentType };
      material = resource.text;
    }
    if (typeof args.path !== "string" || material == null || (args.path === "writing-rules" && !material)) throw new Error("当前任务或分段没有这份材料，请从 next 的 materialPaths 选择。");
    return materialPage(args.path, material, args.offset);
  }
  if (args.action === "reference") {
    if (typeof args.attachmentId === "string" && args.attachmentId.startsWith("design/")) {
      turn?.assertActive();
      const image = await readAnalysisDesignImage(root, projectId, task.designs ?? [], args.attachmentId);
      turn?.assertActive();
      return image;
    }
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

export async function runProjectDramaAnalysis(root: string, projectId: string, args: Record<string, unknown>, fromCanvas = false,
  attachment?: AnalysisAttachmentSource, turn?: AnalysisTurn) {
  const result = await runAnalysis(root, projectId, args, fromCanvas, attachment, turn);
  if (result.status === "ready" || result.status === "analysis") {
    const current = readDramaDocument(root, projectId);
    const applied = current.document?.appliedAnalysisTasks;
    result.libraryRevision ??= current.revision;
    if (Array.isArray(applied) && applied.includes(result.taskId)) result.status = "published";
  }
  const deliveryStatus = analysisDeliveryStatus(result.status);
  return deliveryStatus ? { ...result, deliveryStatus } : result;
}
