import type { ModelParameterControl } from "../modelCatalogMeta";
import type { ModelOption } from "../models";
import type { ArchetypeMode, ModelArchetype } from "./types";
import {
  SIXHOME_ARCHETYPE_ID,
  SIXHOME_DEFAULT_MODEL_KEY,
  SIXHOME_MENTION_LABELS,
  SIXHOME_MODELS,
  sixhomeModelByKey,
  type SixhomeModel,
} from "../../../electron/catalog/sixhomeContract";

// 6home（create.6home.cn）视频档案。契约逐项对账自**线上创建页**（2026-10-31 实测）：
//   - 模型下拉 13 个，每个模型服务端下发自己的分辨率 / 宽高比 / 时长集合（见 SIXHOME_MODELS）。
//     **13 个模型在 DOPI 里也是 13 个独立模型行**（catalog 里各一行，节点模型下拉里直接列出，
//     和官网一样）——不是一行「6home 视频」再让用户去高级设置里挑。
//   - 参考图片：7 个编号槽起，可加到 30；分辨率 300-6000px、长宽比 0.4-2.5。
//     大小按**生成侧 10MB** 写（线上区块小字写 ≤30MB 那是上传口口径；建任务时还有一道 10MB 的闸，
//     超限会先建任务先扣积分再失败——真机任务 15762/15763 都栽在这）。本通道超限会在本机自动压缩。
//   - 自定义音频：3 个编号槽起，可加到 10；单段 2~30 秒、≤10MB（音频不能自动压缩，只能预检）。
//     段数上限**随模型变**（Seedance 2.0 最多 3 段、2.5 最多 10 段，见 SIXHOME_MODELS.audioCap），
//     官网那边是随模型动态渲染的（#audioModelHint）——所以**不写进静态槽位提示**，
//     否则换到 2.0 时那句就变成假话。
//   - 选项：音频开关 / 多镜头 / 渲染数量 1-4。
//
// 档案形状：13 个模型**共用一套档案**（参考槽、@ 提及标签、参数键完全一致），
// 差别只在**分辨率/比例/时长按模型收窄**——所以按模型特化档案（sixhomeVideoArchetype），
// 而不是复制 13 份档案、也不是把 13 个模型塞进「变体轴」（变体只会出现在高级设置里，不是模型下拉）。
//
// 身份声明刻意只用档案 id（"sixhome-video"）而不是 13 个 modelKey：其中 seedance-2.5 / veo-3.1 等
// modelKey 与既有档案（kie / 自建）**整串相等**，写进 identifierPatterns 会跨供应商抢档案
// （index.ts 的两趟解析是「全表先找精确整串」）。6home 的模型一律由 catalog 行显式带 meta.archetypeId
// 认领（resolveBaseArchetype 里显式 id 优先于 pattern 匹配），不会串味。

const opt = (values: string[]): ModelParameterControl["options"] =>
  values.map((value) => ({ value, label: value }));

/**
 * 时长按模型逐个列出可选秒数。例如 Veo 3.1 只支持 4、6、8 秒。
 */
const durationOptions = (durations: number[]): ModelParameterControl["options"] =>
  durations.map((value) => ({ value, label: `${value}` }));

/** 各模型共用的开关与计数（13 个模型都一样）。 */
const COMMON_PARAMS: ModelParameterControl[] = [
  // 音频开关：线上默认「关」，本档案按需求默认「开」。
  { key: "generate_audio", label: "音频开关", type: "boolean", options: [], defaultValue: true },
  // 多镜头：6home 平台侧开关（Ark 无对应 wire 字段），由通道层映射到表单的 multiCamera。
  { key: "multi_camera", label: "多镜头", type: "boolean", options: [], defaultValue: true },
  // 渲染数量：线上 1-4 个。键取 count → 落进画布的「数量」组，画布自身的倍率变体随之收成 1（不重复乘算）。
  { key: "count", label: "渲染数量", type: "select", options: opt(["1", "2", "3", "4"]), defaultValue: "1" },
];

/** 按模型把参数收窄到该模型真实支持的集合（线上服务端下发的值，不是猜的）。 */
function paramsForModel(model: SixhomeModel): ModelParameterControl[] {
  const quality = model.qualities.includes("720p") ? "720p" : model.qualities[0];
  const aspectRatio = model.aspectRatios.includes("16:9") ? "16:9" : model.aspectRatios[0];
  return [
    { key: "resolution", label: "分辨率", type: "select", options: opt(model.qualities), defaultValue: quality },
    { key: "aspect_ratio", label: "宽高比", type: "select", options: opt(model.aspectRatios), defaultValue: aspectRatio },
    { key: "duration", label: "时长", type: "select", options: durationOptions(model.durations), defaultValue: model.durations[0] },
    ...COMMON_PARAMS,
  ];
}

const REFERENCE_MODE: ArchetypeMode = {
  id: "reference",
  intent: "character",
  vendorTerm: "参考生视频",
  hint: "添加参考图与自定义音频后提交构建，编号即提示词里的 @图N / @音频N",
  promptRequired: true,
  transportTaskKind: "image_to_video",
  slots: [
    {
      kind: "image_ref",
      label: "参考图",
      min: 1,
      max: 30,
      // 编号只作用于面板徽标；**不设 characterIndexed** —— 那会把发送前的 @ 投影改成 @characterN。
      numbered: true,
      group: "reference_images",
      groupLabel: "参考图片",
      defaultCount: 7,
    },
    {
      kind: "audio_ref",
      label: "自定义音频",
      min: 0,
      max: 10,
      numbered: true,
      group: "custom_audio",
      groupLabel: "自定义音频",
      defaultCount: 3,
      // 规格说明对用户没有可操作性：段数上限还随模型变（2.0 最多 3 段 / 2.5 最多 10 段），
      // 静态写死会变成假话；超限则由通道在提交前报错。所以这里不声明 constraint。
    },
  ],
  params: [],
};

/** 档案的公共部分（与具体模型无关的那一半）。 */
const BASE_ARCHETYPE: ModelArchetype = {
  id: SIXHOME_ARCHETYPE_ID,
  family: "sixhome",
  label: "6home 视频",
  kind: "video",
  defaultModeId: "reference",
  transportTaskKind: "image_to_video",
  // 线上**校验**提示词里的 @ 引用：6home 认的是 @图N / @音频N，DOPI 默认投影成英文 kind
  // （@imageN / @audioN）→ 提交会被上游拒（"提示词中的 @ 引用无效"，2026-10-31 真机实测）。
  // 标签声明在这里，投影层（promptMentions）按档案取用，其余档案不受影响。
  mentionLabels: { ...SIXHOME_MENTION_LABELS },
  // 「全能参考」提示：6home 的模式叫「参考生视频」(id='reference')，名字对不上老判据，
  // 会被误报「此模型没有全能参考模式」（2026-10-31 真机实测）。这里显式声明。
  omniLike: true,
  // 尾帧落到 image_ref[1]：6home 有 30 张参考图，尾帧正是走数组第二位（与落槽器同口径，
  // 否则校验器会拒「连第 2 张图」）。显式声明，不牵连其他档案。
  lastFrameToImageRef: true,
  // 只认档案 id：13 个 modelKey 与既有档案有整串冲突，认领走 catalog 行的 meta.archetypeId。
  identifierPatterns: [SIXHOME_ARCHETYPE_ID],
  modes: [REFERENCE_MODE],
};

/**
 * **按模型特化档案**：13 个模型共用档案形状，只有参数档位与实际发请求的 modelKey 不同。
 *
 * - 参数：分辨率/比例/时长收窄到该模型线上真实支持的集合（UI 选项与发送值同一份来源）。
 * - `modeEnum`：实际发请求的 modelKey（线上 #modelKey 的值）——发请求时由
 *   buildArchetypeInputParams 落到 params.model，通道层原样填进表单。
 *
 * 认不出的 modelKey 回落到线上默认档（seedance-2.0-standard），与通道层的兜底一致。
 */
export function sixhomeVideoArchetype(modelKey: string | null | undefined, synced?: SixhomeModel): ModelArchetype {
  const model = synced && synced.modelKey === modelKey ? synced : sixhomeModelByKey(modelKey);
  return {
    ...BASE_ARCHETYPE,
    modes: [{
      ...REFERENCE_MODE, modelEnum: model.modelKey, params: paramsForModel(model),
      slots: REFERENCE_MODE.slots.map(slot => slot.kind === "image_ref" && model.imageCap
        ? { ...slot, max: model.imageCap, defaultCount: Math.min(slot.defaultCount ?? 7, model.imageCap) } : slot),
    }],
  };
}

/** 注册进档案表的这一份 = 默认模型（线上创建页首次打开时的档位）。 */
export const SIXHOME_VIDEO_ARCHETYPE: ModelArchetype = sixhomeVideoArchetype(SIXHOME_DEFAULT_MODEL_KEY);

/**
 * 旧节点迁移：伪模型行 'sixhome' → 真实模型行。
 *
 * 旧版 catalog 只种了一行伪模型，13 个真实模型挂在**档案变体轴**上（meta.archetype.variantId
 * 就是 modelKey）。现在每个模型都是独立 catalog 行 → 把旧节点落到用户当初选的那一行，
 * 而不是走通用「供应商断开自愈」（那会默默换成列表第一个模型 = 丢用户的选择）。
 */
export function sixhomeLegacyModelKey(meta: Record<string, unknown> | null | undefined): string | null {
  if (!meta) return null;
  if (String(meta.modelKey || "").trim() !== "sixhome") return null;
  const arch = meta.archetype as { variantId?: unknown } | undefined;
  const variantId = typeof arch?.variantId === "string" ? arch.variantId.trim() : "";
  if (variantId && SIXHOME_MODELS.some((model) => model.modelKey === variantId)) return variantId;
  return SIXHOME_DEFAULT_MODEL_KEY;
}

/**
 * 旧节点的迁移补丁（落哪一行 + 写回哪些字段）。目录里还没有对应模型行 → null（等目录刷新后再迁）。
 */
export function sixhomeLegacyModelPatch(
  meta: Record<string, unknown> | null | undefined,
  options: readonly ModelOption[],
): Record<string, unknown> | null {
  const modelKey = sixhomeLegacyModelKey(meta);
  if (!modelKey) return null;
  const target = options.find(
    (option) => option.vendor === "sixhome" && (option.modelKey === modelKey || option.value === modelKey),
  );
  if (!target) return null;
  return {
    modelKey: target.modelKey || target.value,
    modelAlias: target.modelAlias || target.value,
    modelVendor: "sixhome",
    vendor: "sixhome",
    modelLabel: target.label,
    // 变体轴退役 → 只留档案 + 模式，不留 variantId。
    archetype: { id: SIXHOME_ARCHETYPE_ID, modeId: REFERENCE_MODE.id },
  };
}
