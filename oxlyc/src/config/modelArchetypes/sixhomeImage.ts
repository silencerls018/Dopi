import type { ModelParameterControl } from "../modelCatalogMeta";
import type { ArchetypeMode, ModelArchetype } from "./types";
import {
  SIXHOME_IMAGE_ARCHETYPE_ID,
  SIXHOME_IMAGE_DEFAULT_MODEL_KEY,
  SIXHOME_IMAGE_MODELS,
  sixhomeImageModelByKey,
  type SixhomeImageModel,
} from "../../../electron/catalog/sixhomeImageContract";

// 6home（create.6home.cn）**生图**档案。契约逐项对账自**线上创建页**（2026-11-01 登录态实测，
// 抓的是原始 HTML + 内联 JS 里服务端下发的那份 models 表）：
//   - 模型下拉 8 个，每个模型服务端下发自己的分辨率 / 比例 / 细节等级集合
//     （见 SIXHOME_IMAGE_MODELS）。**8 个模型在 DOPI 里也是 8 个独立模型行**（catalog 里各一行，
//     节点模型下拉里直接列出，和官网一样）——不是一行「6home 生图」再让用户去高级设置里挑。
//   - 参考图：**可选，最多 4 张**（线上固定 4 个槽位，标签写「参考图（可选，最多 4 张，图生图）」）。
//     大小上限 20MB（线上客户端硬拦 + 413 提示同口径）。
//   - 细节等级：只有 GPT Image 三档有（low/medium/high，2.5 两档还多 xhigh/max）；
//     其余 5 个模型线上把这个控件**整个隐藏**了 → 档案不声明该参数，提交时也不带这个字段。
//   - 生成张数 1-4。
//
// 两模式：文生图（无参考槽）/ 图生图（image_ref 槽 1-4）——对应官网那一页的两种用法
// （参考图可空 = 文生图，给了参考图 = 图生图）。连线参考图时画布会自动把节点切到图生图模式
// （通用规则：当前模式收不下这条边 → 切到档案里第一个收得下的模式）。
//
// **不声明 mentionLabels**：生图页整页 HTML 里一个 '@' 都没有——官网生图**不认 @ 引用**，
// 声明一个标签反而是假装上游认这套写法。沿用通用英文 kind 口径（其余档案行为一字不变）。
//
// 身份声明刻意只用档案 id（"sixhome-image"）而不是 8 个 modelKey：其中 qwen-image / gpt-image-2.0 /
// gemini-3.0 等 modelKey 与既有档案（qwen-image 档案 / gpt-image-2 档案）**整串相等**，
// 写进 identifierPatterns 会跨供应商抢档案。6home 的模型一律由 catalog 行显式带 meta.archetypeId
// 认领（resolveBaseArchetype 里显式 id 优先于 pattern 匹配），不会串味。

const opt = (values: string[]): ModelParameterControl["options"] =>
  values.map((value) => ({ value, label: value }));

/**
 * 各模型共用的「生成张数」（线上 1-4）。
 * 键取 count → 落进画布的「数量」组，画布自身的倍率变体随之收成 1（不重复乘算）。
 */
const COUNT_PARAM: ModelParameterControl = {
  key: "count",
  label: "生成张数",
  type: "select",
  options: opt(["1", "2", "3", "4"]),
  defaultValue: "1",
};

/** 按模型把参数收窄到该模型线上真实支持的集合（线上服务端下发的值，不是猜的）。 */
function paramsForModel(model: SixhomeImageModel): ModelParameterControl[] {
  const params: ModelParameterControl[] = [
    // 分辨率：线上默认取该模型档位表的第一项（如 Nano Banana 2 = 512p）。
    { key: "resolution", label: "分辨率", type: "select", options: opt(model.qualities), defaultValue: model.qualities[0] },
    // 宽高比：同上，取该模型第一项（部分模型第一项是 auto）。
    { key: "aspect_ratio", label: "比例", type: "select", options: opt(model.aspectRatios), defaultValue: model.aspectRatios[0] },
  ];
  // 细节等级：只有支持该档位的模型才有这个控件（线上对不支持的模型把它整个隐藏）。
  if (model.detailLevels.length) {
    params.push({
      key: "detail_level",
      label: "细节等级",
      type: "select",
      options: opt(model.detailLevels),
      defaultValue: model.detailLevels.includes("medium") ? "medium" : model.detailLevels[0],
    });
  }
  params.push(COUNT_PARAM);
  return params;
}

const T2I_MODE: ArchetypeMode = {
  id: "t2i",
  intent: "text",
  vendorTerm: "文生图",
  hint: "纯文字生成图像",
  promptRequired: true,
  transportTaskKind: "text_to_image",
  slots: [],
  params: [],
};

const I2I_MODE: ArchetypeMode = {
  id: "i2i",
  intent: "edit",
  vendorTerm: "图生图",
  hint: "给图（最多 4 张）+ 提示词生成，参考图可选",
  promptRequired: true,
  transportTaskKind: "image_edit",
  slots: [
    {
      kind: "image_ref",
      label: "参考图",
      min: 1,
      max: 4,
      // 面板默认摆 4 个空位 = 线上那 4 个槽位（defaultCount 只管展示，max 才是发送截断的真相源）。
      group: "reference_images",
      groupLabel: "参考图片",
      defaultCount: 4,
    },
  ],
  params: [],
};

/** 档案的公共部分（与具体模型无关的那一半）。 */
const BASE_ARCHETYPE: ModelArchetype = {
  id: SIXHOME_IMAGE_ARCHETYPE_ID,
  family: "sixhome-image",
  label: "6home 生图",
  kind: "image",
  defaultModeId: "t2i",
  transportTaskKind: "text_to_image",
  // 只认档案 id：8 个 modelKey 与既有档案有整串冲突，认领走 catalog 行的 meta.archetypeId。
  identifierPatterns: [SIXHOME_IMAGE_ARCHETYPE_ID],
  modes: [T2I_MODE, I2I_MODE],
};

/**
 * **按模型特化档案**：8 个模型共用档案形状，只有参数档位与实际发请求的 modelKey 不同。
 *
 * - 参数：分辨率/比例/细节等级收窄到该模型线上真实支持的集合（UI 选项与发送值同一份来源）。
 * - `modelEnum`：实际发请求的 modelKey（线上 #modelKey 的值）——发请求时由
 *   buildArchetypeInputParams 落到 params.model，通道层原样填进表单。
 *
 * 认不出的 modelKey 回落到线上默认档（gpt-image-2.0），与通道层的兜底一致。
 */
export function sixhomeImageArchetype(modelKey: string | null | undefined, synced?: SixhomeImageModel): ModelArchetype {
  const model = synced && synced.modelKey === modelKey ? synced : sixhomeImageModelByKey(modelKey);
  const params = paramsForModel(model);
  return {
    ...BASE_ARCHETYPE,
    modes: [
      { ...T2I_MODE, modelEnum: model.modelKey, params },
      { ...I2I_MODE, modelEnum: model.modelKey, params },
    ],
  };
}

/** 注册进档案表的这一份 = 默认模型（线上创建页首次打开时的档位）。 */
export const SIXHOME_IMAGE_ARCHETYPE: ModelArchetype = sixhomeImageArchetype(SIXHOME_IMAGE_DEFAULT_MODEL_KEY);

/** 这个 modelKey 是不是 6home 的**生图**模型（供应商下视频/生图两族模型共存，解析时要分清）。 */
export function isSixhomeImageModelKey(modelKey: string | null | undefined): boolean {
  const key = String(modelKey || "").trim();
  if (!key) return false;
  return SIXHOME_IMAGE_MODELS.some((model) => model.modelKey === key);
}
