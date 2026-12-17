import fs from "node:fs";
import { createHash } from "node:crypto";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { projectWritingOptions, resolveWritingId } from "./writingSkillName";
import type { DramaLibrary } from "../shared/drama/model";
import { bundledDramaSkillId, type DramaSkillSource } from "../shared/dramaSkill";
import { selectAnalysisSource, selectAttachedAnalysisSource, type AnalysisAttachmentSource } from "./analysisSource";
import { analysisUnitContent, inlineAnalysisMaterialChars, readAnalysisUnitMaterial } from "./analysisUnitMaterials";
import { splitBreakdownUnits, type BreakdownUnit } from "../shared/drama/originalBreakdownUnits";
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

import { basicPortraitRule, characterIdentityRule, propBreakdownRule } from '../shared/drama/productionRules'
import { characterRelationGuide } from '../shared/drama/characterRelations'

const submitGuide =
  "使用 start 或 next 返回的当前段。已返回的 Skill 正文及同一任务中读过的规则可直接沿用，缺少的材料按 materialPaths 读取。用 submit(taskId,unitId,payload) 交本段 JSON。每段包含 meta、roles、scene_index、rows、assets（三类）和 source_check。每场每个片段的摘句从本段原文直接复制，保留原标点。按原文场号，跨集重号使用唯一的集场号及 source_heading。沿用先前的角色 key 和资产标准名。"
  + characterRelationGuide
  + "退稿后按错误提示读取同一任务的 status.recovery，用已保存稿修正出错字段。进度以已交稿段数为准。成稿后向用户转达 deliveryStatus 和全剧资产库入口。";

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
async function startTask(root: string, projectId: string, args: Record<string, unknown>, fromCanvas: boolean, attachment?: AnalysisAttachmentSource) {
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
  const units = selectUnits(all, args);
  if (args.promptSkill !== undefined && typeof args.promptSkill !== "string")
    throw new Error("提示词 Skill 需要名称或编号");
  if (args.rules !== undefined && typeof args.rules !== "string") throw new Error("本次写词规则需要文本");
  const manual = (args.rules as string | undefined)?.trim() || "";
  const mode = args.mode ?? (fromCanvas && args.promptSkill === undefined && !manual ? "analysis" : "full");
  if (mode !== "full" && mode !== "analysis") throw new Error("分析模式无效");
  const options = args.promptSkill === undefined && !manual
    ? projectWritingOptions(root, projectId, fromCanvas && args.mode === undefined) : undefined;
  if (options?.choiceRequired && args.mode !== "analysis")
    return { ...options.choiceRequired, guide: options.choiceRequired.guide + " 也可选「仅拆清单」，用 mode=analysis 继续。" };
  const writingDeferred = !!options?.choiceRequired;
  const promptSkillId = writingDeferred ? "" : resolveWritingId(((args.promptSkill as string | undefined) ?? options?.preferred?.id ?? "").trim());
  const current = readDramaDocument(root, projectId).document;
  const source = current?.skillSource as DramaSkillSource | undefined;
  const skillId = source?.skillId || bundledDramaSkillId;
  const project = { root, projectId };
  const info = await resolveDramaSkill(skillId, !writingDeferred && !promptSkillId && !manual, project);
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
  const isWhole = args.scenes === undefined && !args.episode;
  const sourceKey: string[] = [];
  if (ref && "attachmentUrl" in ref) {
    sourceKey.push("attachment", ref.attachmentUrl, ref.textSha256);
    // A scoped selection needs the complete source for scene ordering at import.
    if (units.map(unit => unit.text).join("") !== script) ref.fullScript = script;
  } else if (ref) sourceKey.push(ref.sourceCanvasId, ref.sourceNodeId);
  const taskId = digest([
    projectId,
    units.map((u) => [u.id, u.label, u.episode, u.text]),
    isWhole,
    info.sha256,
    mode,
    { mode: profile.mode, source: profile.source, fingerprint: profile.fingerprint },
    promptSkillId,
    ...(writingDeferred ? ["writing-deferred"] : []),
    ...sourceKey,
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
    ...(writingDeferred && { writingDeferred }),
    skillId,
    scriptTitle: title,
    ...(ref && { sourceRef: ref }),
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
    guide: [submitGuide, propBreakdownRule, characterIdentityRule, task.mode === 'full' ? basicPortraitRule : ''].filter(Boolean).join('\n'),
    modeInstruction:
      task.mode === "analysis"
        ? "本次只分析关系及资产。三类资产行的第三列写空串，稍后统一写词。已有同一人物底图、只换衣装的造型，在 look_edits 登记 source_asset 和 edit_kind=wardrobe，编辑词也留到写词阶段。"
        : "人物定妆的取景、视角、风格与提示词格式由本次写词规则决定，按该规则和剧本写入人物资产行第三列。场景和道具按相应类别写词。同一资产词有中英文两版时，保留两版完整正文，在各版开头分别标明「中文：」和「English:」，供资产库切换查看。已有同一人物底图且只换衣装时，在 look_edits 登记 source_asset 和 edit_kind=wardrobe。目标人物资产行第三列及该条目的编辑词只写换上的衣物、鞋帽与配饰。有妆发、伤情等变化时另写实际编辑要求。",
    ...context,
    ...(paths.length && { materialGuide: "使用同一 taskId 的 material(path,offset) 读取本段列出的资料，按 nextOffset 续读。textMaterial 是本段完整原文，读到 complete 后按原 unitId 一次提交；按本段涉及的人物、资产与连戏核对已确认的项目资料。" }),
    materialPaths: [...materials.map((m) => m.path), ...(task.bound ? ["writing/SKILL.md"] : task.rules ? ["writing-rules"] : []), ...paths],
    ...(task.mode === "full" && (task.bound ? { writingMaterials: "用 material 读取 writing/SKILL.md，仅按其指引读取 writing/ 下所需的相对路径。目录可列文件，图片用 reference 读取。不支持执行脚本；确需执行时应告知用户。" }
      : task.rules ? { writingMaterials: "用 material 读取 writing-rules，按 nextOffset 续读至末尾，按所选规则编写定妆提示词。" } : {})),
    references: task.attachments.map((a) => ({ attachmentId: a.id, fileName: a.fileName, contentType: a.contentType })),
  };
}
export { requireAnalysis } from "./analysisStore";
export function detail(task: AnalysisTask): AnalysisDetail {
  const script = task.units.map((u) => u.text).join("");
  return {
    ...summary(task),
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
): Promise<Record<string, unknown>> {
  if (args.action === "start")
    return withAnalysisLock(root, async () => {
      const task = await startTask(root, projectId, args, fromCanvas, attachment);
      if (task.status === "source_required" || task.status === "writing_skill_required") return task;
      const instructions = task.materials.find((m) => m.path === "SKILL.md")?.text;
      return {
        ...workUnit(task),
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
    const { task, added, total, alreadyPublished } = await publishAnalysisCards(root, projectId, args.taskId, args.revision);
    return { ...taskResult(task), status: "published", added, totalAssets: total, alreadyPublished };
  }
  if (args.action === "submit")
    return withAnalysisLock(root, async () => {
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
        : typeof args.path === "string" && args.path.startsWith("analysis/") ? readAnalysisUnitMaterial(task, args.path)
        : args.path === "writing-rules" ? task.rules : withOriginalExampleMaterials(task.materials, task.skillVersion).find((m) => m.path === args.path)?.text;
    if (task.bound && typeof args.path === "string" && args.path.startsWith("writing/")) {
      const resource = readWritingSkillResource(task.bound.id, args.path.slice(8) || ".", { root, projectId });
      if ("entries" in resource) return { path: args.path, entries: resource.entries };
      if ("attachment" in resource) return { path: args.path, attachmentId: args.path, contentType: resource.attachment.contentType };
      material = resource.text;
    }
    if (material == null || (args.path === "writing-rules" && !material)) throw new Error("当前任务或分段没有这份材料，请从 next 的 materialPaths 选择。");
    const offset = args.offset ?? 0;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > material.length)
      throw new Error("材料读取位置无效");
    let end = Math.min(offset + 16000, material.length);
    // Return complete Unicode code points at page boundaries.
    if (end < material.length && /[\uD800-\uDBFF]/u.test(material[end - 1]) && /[\uDC00-\uDFFF]/u.test(material[end])) end--;
    const text = material.slice(offset, end);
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

export async function runProjectDramaAnalysis(root: string, projectId: string, args: Record<string, unknown>, fromCanvas = false,
  attachment?: AnalysisAttachmentSource) {
  const result = await runAnalysis(root, projectId, args, fromCanvas, attachment);
  if (result.status === "ready" || result.status === "analysis") {
    const applied = readDramaDocument(root, projectId).document?.appliedAnalysisTasks;
    if (Array.isArray(applied) && applied.includes(result.taskId)) result.status = "published";
  }
  const deliveryStatus = analysisDeliveryStatus(result.status);
  return deliveryStatus ? { ...result, deliveryStatus } : result;
}
