// 6home（create.6home.cn）**图片**通道的契约单源：端点、表单字段名、模型能力目录、纯函数编解码。
//
// 与视频侧（sixhomeContract.ts）**分开成文件**：视频那份已 721 行，再塞图片会顶破单文件 800 行上限；
// 且图片与视频是**两套独立端点**（/createimageTask/* vs /cretevideoTask/*），混在一起迟早串味。
//
// 契约逐字来自线上创建页（2026-11-01 登录态实测，抓的是原始 HTML + 内联 JS）：
//   - 创建页 GET  /createimageTask/addorupdate  → SSR HTML，表单 id=ciForm，action=/createimageTask/save
//   - 上传     POST /createimageTask/upload     → multipart(字段名 file) → { code:200, data:{ fileId, previewUrl } }
//   - 提交     POST /createimageTask/save       → urlencoded（字段名抄自 #ciForm 的 name 属性）
//   - 列表     GET  /createimageTask/list        → SSR HTML，一页 20 张卡
//
// 三个与视频侧不同的点（都是线上事实，不是我们发明）：
//   ① 上传字段名是 **file**（视频的参考图是 imgfile、音频也是 file —— 别照抄视频那套）。
//   ② 提交成功后是 **303 跳回列表页**（响应体为空），不像视频那样回一个带文案的结果页
//      → 提交成败只能靠「列表页里出现一个更大的任务号」来认（与视频链路的第 ③ 级降级同款思路）。
//   ③ 生图页**没有 @ 引用**（整页 HTML 里一个 '@' 都没有）→ 档案不声明 mentionLabels，
//      沿用通用英文 kind 口径，不假装上游认 @图N。

import { isRequestedImageRatio } from "../shared/imagePortraitRatios";
import { claimFreshSixhomeCard, decodeSixhomeHtmlEntities, extractSixhomeCardPrompt } from "./sixhomeTaskIdentity";
import type { SixhomeClaimedCard } from "./sixhomeTaskIdentity";

/** 6home 图片档案 id（渲染层档案 + catalog 模型的 meta.archetypeId 共用这一份）。 */
export const SIXHOME_IMAGE_ARCHETYPE_ID = "sixhome-image";

export const SIXHOME_IMAGE_ENDPOINTS = {
  createPage: "/createimageTask/addorupdate",
  submit: "/createimageTask/save",
  uploadImage: "/createimageTask/upload",
  taskList: "/createimageTask/list",
} as const;

/** 创建页表单字段名（抄自线上 #ciForm 的 name 属性）。 */
export const SIXHOME_IMAGE_FORM_FIELDS = {
  prompt: "prompt",
  modelKey: "modelKey",
  quality: "quality",
  aspectRatio: "aspectRatio",
  detailLevel: "detailLevel",
  imageCount: "imageCount",
  referenceImages: "referenceImages",
} as const;

/**
 * 中性 canonical 参数键 → 6home 生图表单的 wire 字段名（**唯一真相源**）。
 *
 * 与视频侧那张表**分开**：两张表都喂各自 op 的 paramMap（铁律翻译层），让 paramConsistency
 * 不变量能机器校验「档案每个参数都被 6home 消费」。视频侧没有 detailLevel/imageCount，
 * 图片侧没有 duration/generateAudio —— 混成一张表会让两个 op 互相声明对方用不到的参数。
 */
export const SIXHOME_IMAGE_WIRE_PARAM_SOURCE = {
  quality: "resolution",
  aspectRatio: "aspect_ratio",
  detailLevel: "detail_level",
  imageCount: "count",
} as const;

export type SixhomeImageWireParam = keyof typeof SIXHOME_IMAGE_WIRE_PARAM_SOURCE;

/**
 * 读一个 6home 生图 wire 参数：wire 键优先（runtime 已按 paramMap 注入），回落 canonical 键
 * （直调/旧节点没走 paramMap 时仍能工作）。与视频侧同一个口径。
 */
export function readSixhomeImageWireParam(params: Record<string, unknown>, wire: SixhomeImageWireParam): unknown {
  const value = params[wire];
  if (value !== undefined && value !== null && value !== "") return value;
  return params[SIXHOME_IMAGE_WIRE_PARAM_SOURCE[wire]];
}

/**
 * 6home 上的一个可选生图模型。
 *
 * 能力矩阵**逐项抄自线上创建页内联脚本里的 models 数组**（服务端下发的那份），不是猜的：
 * 每个模型自带自己的分辨率 / 比例 / 细节等级集合（线上切模型时那三组下拉会跟着变）。
 */
export type SixhomeImageModel = {
  /** 提交时发的 modelKey（线上 #modelKey 的值）。 */
  modelKey: string;
  /** 线上显示名。 */
  name: string;
  /** 可选分辨率。 */
  qualities: string[];
  /** 可选宽高比。 */
  aspectRatios: string[];
  /** 可选细节等级；**空数组 = 线上把该控件整个隐藏了**（提交时不带 detailLevel）。 */
  detailLevels: string[];
};

/** 线上 8 个生图模型（顺序 = 线上「模型」下拉的顺序）。 */
export const SIXHOME_IMAGE_MODELS: SixhomeImageModel[] = [
  {
    modelKey: "gpt-image-2.5-sunburst",
    name: "GPT Image 2.5 Sunburst",
    qualities: ["1080p", "1440p", "2160p"],
    aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "21:9"],
    detailLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    modelKey: "gpt-image-2.5-flare",
    name: "GPT Image 2.5 Flare",
    qualities: ["1080p", "1440p", "2160p"],
    aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "21:9"],
    detailLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    modelKey: "gpt-image-2.0",
    name: "GPT Image 2",
    qualities: ["1080p", "1440p", "2160p"],
    aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "21:9"],
    detailLevels: ["low", "medium", "high"],
  },
  {
    modelKey: "gemini-3.1-flash",
    name: "Nano Banana 2",
    qualities: ["512p", "1080p", "1440p", "2160p"],
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4"],
    detailLevels: [],
  },
  {
    modelKey: "seedream-5.0-lite",
    name: "Seedream 5.0 Lite",
    qualities: ["1440p", "1800p", "2160p"],
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4"],
    detailLevels: [],
  },
  {
    modelKey: "qwen-image",
    name: "Qwen Image",
    qualities: ["720p", "1080p"],
    aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"],
    detailLevels: [],
  },
  {
    modelKey: "gemini-3.0",
    name: "Nano Banana Pro",
    qualities: ["1080p", "1440p", "2160p"],
    aspectRatios: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4"],
    detailLevels: [],
  },
  {
    modelKey: "kling-image-o3",
    name: "Kling Image O3",
    qualities: ["1080p", "1440p", "2160p"],
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
    detailLevels: [],
  },
];

/** 按 modelKey 取模型；认不出时回落到线上默认档（isDefault=1 的 gpt-image-2.0）。 */
export function sixhomeImageModelByKey(modelKey: string | null | undefined): SixhomeImageModel {
  const key = String(modelKey || "").trim();
  const found = SIXHOME_IMAGE_MODELS.find((m) => m.modelKey === key);
  return found ?? SIXHOME_IMAGE_MODELS.find((m) => m.modelKey === "gpt-image-2.0")!;
}

/** 线上默认档：创建页首次打开时选中（models 数组里 isDefault=1 的那个）。 */
export const SIXHOME_IMAGE_DEFAULT_MODEL_KEY = "gpt-image-2.0";

/** Each 6home catalog row selects one billable upstream model. A shared
 * archetype's default in params.model must never replace that selected row. */
export function sixhomeImageSubmissionModel(catalogKey: unknown, parameterKey: unknown, synced?: SixhomeImageModel): SixhomeImageModel {
  const key = String(catalogKey ?? "").trim() || String(parameterKey ?? "").trim() || SIXHOME_IMAGE_DEFAULT_MODEL_KEY;
  const model = synced?.modelKey === key ? synced : SIXHOME_IMAGE_MODELS.find(candidate => candidate.modelKey === key);
  if (!model) throw new Error(`6home 未识别所选生图模型「${key}」，请重新选择模型后提交。`);
  return model;
}

/** 参考图上限：线上创建页固定 4 个槽位（refGrid 渲染 4 个 .ci-ref-slot）。 */
export const SIXHOME_IMAGE_REFERENCE_MAX = 4;

/**
 * 上传闸门：**20MB**（线上客户端硬拦：>20MB 直接 alert「图片过大（上限 20MB）」，413 也会提示同口径）。
 *
 * 与视频侧的 10MB 不是一回事——视频那道闸在**建任务时**（先扣积分再失败，必须提前拦）；
 * 生图的上传是**独立的一步**，传不上去就压根没有任务、不会扣积分，所以这里只要贴着 20MB 处理即可。
 *
 * 线上还有一条「>1.5MB 就在浏览器里压成 jpeg（长边 2048、q0.82）」的**客户端**规则；
 * 那是为上传速度做的降质，我们不照抄——只在**超过 20MB 闸门**时才压，且贴着闸门保真。
 */
export const SIXHOME_IMAGE_FILE_MAX_BYTES = 20 * 1024 * 1024;

/** 提交生图的表单体（纯函数，可单测）。 */
export type SixhomeImageSubmitInput = {
  modelKey: string;
  quality: string;
  aspectRatio: string;
  /** 细节等级；模型不支持时忽略（线上那个模型连控件都没有）。 */
  detailLevel?: string;
  /** 生成张数 1-4。 */
  imageCount: number;
  prompt: string;
  /** 参考图 fileId，按槽位顺序（槽 1 在前）。 */
  referenceFileIds: number[];
};

/**
 * 生成提交生图的 urlencoded 表单体。
 *
 * 字段与线上 #ciForm 完全一致；两处**按模型收窄**的地方与线上 JS 同口径：
 *   - quality / aspectRatio 默认取模型第一档，两个用户主动尝试的竖幅直接交给服务端判断；
 *   - detailLevel **只在模型支持时才发**（线上对不支持的模型会把这个下拉整个清空，提交时就不带它）。
 */
export function buildSixhomeImageSubmitForm(input: SixhomeImageSubmitInput, model = sixhomeImageModelByKey(input.modelKey)): Record<string, string> {
  const quality = model.qualities.includes(input.quality) ? input.quality : model.qualities[0];
  const aspectRatio = model.aspectRatios.includes(input.aspectRatio) || isRequestedImageRatio(input.aspectRatio)
    ? input.aspectRatio
    : model.aspectRatios[0];
  const imageCount = Math.min(4, Math.max(1, Math.round(input.imageCount) || 1));
  const form: Record<string, string> = {
    [SIXHOME_IMAGE_FORM_FIELDS.prompt]: input.prompt,
    [SIXHOME_IMAGE_FORM_FIELDS.modelKey]: model.modelKey,
    [SIXHOME_IMAGE_FORM_FIELDS.quality]: quality,
    [SIXHOME_IMAGE_FORM_FIELDS.aspectRatio]: aspectRatio,
    [SIXHOME_IMAGE_FORM_FIELDS.imageCount]: String(imageCount),
    [SIXHOME_IMAGE_FORM_FIELDS.referenceImages]: JSON.stringify(
      input.referenceFileIds.filter((id) => Number.isFinite(id) && id > 0),
    ),
  };
  if (model.detailLevels.length) {
    // 线上默认是 medium（beanForm.detailLevel || 'medium'）→ 取该模型档位表里的第 2 档。
    const wanted = String(input.detailLevel ?? "");
    const fallback = model.detailLevels[1] ?? model.detailLevels[0];
    form[SIXHOME_IMAGE_FORM_FIELDS.detailLevel] = model.detailLevels.includes(wanted) ? wanted : fallback;
  }
  return form;
}

/** 解析生图参考图上传响应（线上：{ code:200, data:{ fileId, previewUrl } }）。 */
export function parseSixhomeImageTaskUpload(payload: unknown): { fileId: number; previewUrl: string } {
  const record = (payload || {}) as {
    code?: unknown;
    msg?: unknown;
    data?: { fileId?: unknown; previewUrl?: unknown };
  };
  if (record.code !== 200) {
    const message = typeof record.msg === "string" && record.msg ? record.msg : "未知错误";
    throw new Error(`6home 参考图上传失败：${message}`);
  }
  const fileId = Number(record.data?.fileId);
  if (!Number.isFinite(fileId) || fileId <= 0) {
    throw new Error("6home 参考图上传失败：服务未返回可用的文件编号。");
  }
  return {
    fileId,
    previewUrl: typeof record.data?.previewUrl === "string" ? record.data.previewUrl : "",
  };
}

/** 线上任务列表里一张生图卡的解析结果。 */
export type SixhomeImageTaskCard = {
  id: string;
  /** DOPI 状态词（queued / running / succeeded / failed / cancelled）。 */
  status: string;
  /** 线上的状态文案（成功 / 排队 / 生成中 / 失败 …），原样保留便于诊断。 */
  statusLabel: string;
  /** 线上显示的模型名（如 GPT Image 2.5 Sunburst）。 */
  modelName: string;
  prompt: string;
  /** The merchant's full-text title, when present. Visible card text can be abbreviated. */
  fullPrompt?: string;
  /** 成品图 URL（一张卡可能有 1-4 张）。 */
  imageUrls: string[];
  /** 本次消耗的积分（线上卡片右下角「积分 40」）。 */
  credits: number;
  /** 失败原因（线上失败卡上的人话文案；抓不到就是空串）。 */
  error: string;
};

/** 线上状态文案 → DOPI 状态词（**按文案**认，不认 class：线上给不同状态配的 CSS class 不稳定）。 */
export const SIXHOME_IMAGE_STATUS_BY_LABEL: Record<string, string> = {
  成功: "succeeded",
  完成: "succeeded",
  排队: "queued",
  等待: "queued",
  生成中: "running",
  进行中: "running",
  失败: "failed",
  错误: "failed",
  已取消: "cancelled",
  取消: "cancelled",
};

const CARD_SPLIT = /<div class="cv-card ci-card"/g;

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 解析线上生图列表页 HTML → 任务卡数组（**纯函数**，可单测）。
 *
 * 线上生图卡的结构（实测）与视频卡不同：没有 data-task-id / data-task-status，
 * 编号标签可以是「#9422」或「平台#1279」，状态在同排的另一个 label 里。
 */
export function parseSixhomeImageTaskList(html: string): SixhomeImageTaskCard[] {
  const cards: SixhomeImageTaskCard[] = [];
  const blocks = String(html || "").split(CARD_SPLIT).slice(1);
  for (const block of blocks) {
    const labels = [...block.matchAll(/<span\b[^>]*\sclass=["']label label-[^"']+["'][^>]*>([^<]*)<\/span>/gi)].map((m) => m[1].trim());
    const idPattern = /^(?:平台\s*)?#\s*(\d+)$/u;
    const idLabel = labels.find(label => idPattern.test(label)) ?? "";
    const id = idPattern.exec(idLabel)?.[1];
    if (!id) continue;
    const statusLabel = labels.find((label) => label in SIXHOME_IMAGE_STATUS_BY_LABEL) ?? "";
    const modelName = labels.find((label) => label !== idLabel && label !== statusLabel) ?? "";
    const imageUrls = [...block.matchAll(/<a class="ci-thumb" href="([^"]+)"/g)].map((m) => m[1]);
    const promptTag = /<div\b(?=[^>]*\bclass="[^"]*\bcv-card-prompt\b[^"]*")[^>]*>/i.exec(block)?.[0];
    const fullPrompt = decodeSixhomeHtmlEntities(/\stitle="([^"]*)"/i.exec(promptTag ?? "")?.[1] ?? "").trim();
    const prompt = fullPrompt || extractSixhomeCardPrompt(block, "div", "cv-card-prompt");
    const credits = Number.parseInt(/<div class="ci-credits">[^<]*?(\d+)/.exec(block)?.[1] ?? "", 10) || 0;
    const error = textOf(
      /<div class="[^"]*(?:ci-error|cv-error|error|fail)[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block)?.[1] ?? "",
    );
    cards.push({
      id,
      status: SIXHOME_IMAGE_STATUS_BY_LABEL[statusLabel] ?? "running",
      statusLabel,
      modelName,
      prompt,
      ...(fullPrompt && { fullPrompt }),
      imageUrls,
      credits,
      error,
    });
  }
  return cards;
}

/** 取列表页里最大的任务 ID（没有则 0）。 */
export function maxSixhomeImageTaskId(cards: SixhomeImageTaskCard[]): number {
  let max = 0;
  for (const card of cards) {
    const id = Number(card.id);
    if (Number.isFinite(id) && id > max) max = id;
  }
  return max;
}

/**
 * 在卡片里挑出「比 beforeMax 更新」的那张。纯函数，可单测。
 *
 * 生图提交成功后是 303 跳回列表页 → 响应体本身就是列表页；提交前先记下最大 ID，
 * 就能从响应体里直接认出「这是刚建的那张」，不用等轮询（与视频链路同一套思路）。
 *
 * **认领顺序**（2026-11-01 真机事故后改）：并发提交时，光靠「id 更大」会领走别人的任务
 * （6 个节点绑错、3 条任务的图没人看）。已知提交提示词时，只认领匹配的新卡。
 */
export function pickFreshSixhomeImageTask(
  cards: SixhomeImageTaskCard[],
  beforeMax: number,
  sentPrompt?: string | null,
): SixhomeImageTaskCard | null {
  return claimFreshSixhomeImageTask(cards, beforeMax, sentPrompt)?.card ?? null;
}

/**
 * 同 {@link pickFreshSixhomeImageTask}，但**带认领策略**（诊断用）：
 * "prompt" = 匹配提交的提示词；"fallback-max-id" = 调用方未提供提示词。
 */
export function claimFreshSixhomeImageTask(
  cards: SixhomeImageTaskCard[],
  beforeMax: number,
  sentPrompt?: string | null,
): SixhomeClaimedCard<SixhomeImageTaskCard> | null {
  const claim = claimFreshSixhomeCard(cards, beforeMax, sentPrompt);
  // A different prompt can appear first when several assets are submitted together.
  if (sentPrompt?.trim() && claim?.strategy === "fallback-max-id") return null;
  return claim;
}
