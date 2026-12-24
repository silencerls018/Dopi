// 6home 供应商种子 + 模型 + mapping 声明。
//
// 与其他通道最大的不同：**没有 HTTP body**。6home 的提交是「先上传拿 fileId → 再 POST 表单」的
// 多步流程，走通用 HttpOperation 表达不了，故挂在 process transport 的 'sixhome' parser 上
// （processOperation.ts 按 parser 分派；两套实现——纯 HTTP / 浏览器驱动——由用户选的连接方式决定）。
//
// catalog 的模型行：**上游有几个模型就是几行**（对齐官网——官网「模型」下拉里就是这些，
// 每个模型服务端下发自己的分辨率/比例/时长集合）。节点模型下拉里直接列这些行，
// 选中哪一行 = 提交时发哪个 modelKey。
//   - 视频 13 行（SIXHOME_VIDEO_MAPPINGS，taskKind=image_to_video）
//   - 生图 8 行（SIXHOME_IMAGE_MAPPINGS，taskKind=text_to_image / image_edit 各一条）
import type { HttpOperation, Mapping, Vendor } from "./types";
import {
  SIXHOME_ARCHETYPE_ID,
  SIXHOME_BASE_URL,
  SIXHOME_MODELS,
  SIXHOME_WIRE_PARAM_SOURCE,
} from "./sixhomeContract";
import {
  SIXHOME_IMAGE_ARCHETYPE_ID,
  SIXHOME_IMAGE_MODELS,
  SIXHOME_IMAGE_WIRE_PARAM_SOURCE,
} from "./sixhomeImageContract";
import type { ParamMap } from "./paramTranslate";

export const SIXHOME_VENDOR_SEED: {
  key: string;
  name: string;
  baseUrl: string;
  authType: Vendor["authType"];
} = {
  key: "sixhome",
  // 视频 + 生图两条链路共用这一个供应商（官网也是同一套账号/积分）。
  name: "6home",
  baseUrl: SIXHOME_BASE_URL,
  // 6home 用 cookie 会话鉴权，既不是 Bearer 也不是 x-api-key → 走 none（自建请求层管 cookie）。
  authType: "none",
};

/**
 * 旧版 catalog 只种的**伪模型行**（当时 13 个真实模型挂在档案的变体轴上，节点钉的是这一行）。
 * 老装机里残留的行 = 退役对象；存量节点靠它迁移到对应模型行（见 src/config/modelArchetypes/sixhome.ts）。
 */
export const SIXHOME_LEGACY_MODEL_KEY = "sixhome";

const responseMapping = {
  task_id: "submit_id",
  status: "gen_status",
  image_url: "video_url",
  video_url: "video_url",
  error_message: "fail_reason",
  // 成品落盘名（可选）：通道给出就用它，没给就沿用厂商 URL 自带的名字。
  // 6home 给的是**节点的文件名**（画布节点「22 社区调解室」→ 落盘 22 社区调解室.png）。
  asset_name: "asset_name",
};

/**
 * 铁律翻译层：档案的中性 canonical 参数 → 6home 的表单字段名。
 * 规则由契约表 SIXHOME_WIRE_PARAM_SOURCE 生成（不手抄第二份），runtime 的 applyParamMap 会把它注入
 * request.params；通道层（纯 HTTP / 浏览器）再按同一张表读 wire 键。
 * 这样 paramConsistency 不变量能机器确认「档案声明的每个参数都被 6home 消费」，而不是静默丢弃。
 */
export const SIXHOME_PARAM_MAP: ParamMap = {
  rules: Object.entries(SIXHOME_WIRE_PARAM_SOURCE).map(([wire, from]) => ({ wire, from })),
};

export const SIXHOME_CREATE_OP: HttpOperation = {
  method: "PROCESS",
  path: "sixhome:generate",
  process: { bin: "sixhome", parser: "sixhome", args: ["create", "sixhome"] },
  paramMap: SIXHOME_PARAM_MAP,
  response_mapping: responseMapping,
  provider_meta_mapping: { task_id: "submit_id" },
};

export const SIXHOME_QUERY_OP: HttpOperation = {
  method: "PROCESS",
  path: "sixhome:generate",
  process: { bin: "sixhome", parser: "sixhome", args: ["query", "sixhome"] },
  response_mapping: responseMapping,
  provider_meta_mapping: { task_id: "submit_id" },
};

/** 线上 data-task-status → 我们的状态词（sixhomeJobs.SIXHOME_STATUS_BY_CODE 的同一套）。 */
export const SIXHOME_STATUS_MAPPING: Record<string, string[]> = {
  queued: ["queued"],
  running: ["running"],
  succeeded: ["succeeded"],
  failed: ["failed"],
  cancelled: ["cancelled"],
};

/**
 * catalog 的 13 个模型行（官网「模型」下拉一一对应）。
 *
 * 行 modelKey = 线上提交的 modelKey（wire 键，也是节点存的模型身份）；
 * labelZh = 线上显示名（节点模型下拉里显示的就是它）。
 */
export const SIXHOME_CATALOG_MODELS: ReadonlyArray<{
  modelKey: string;
  labelZh: string;
  kind: "video";
  archetypeId: string;
  canonicalModelId: string;
}> = SIXHOME_MODELS.map((model) => ({
  modelKey: model.modelKey,
  labelZh: model.name,
  kind: "video" as const,
  archetypeId: SIXHOME_ARCHETYPE_ID,
  // 去重键：**不与其他家的同名模型合并**（「N 家」）。
  // 6home 的「Seedance 2.5」是 6home 平台上的那一档——参数档位、参考面、@ 引用规则都与其他家不同，
  // 合并成一条会让用户选了模型却发到别家（自动选最优按供应商分级，6home 永远排在后面）。
  canonicalModelId: `sixhome/${model.modelKey}`,
}));

/**
 * 每个模型一条 mapping：(vendor, taskKind, modelKey) 精确路由
 * （见 catalog/types.selectTaskMapping——同 vendor 下两个模型共用一个 taskKind 时靠 modelKey 分流）。
 */
export const sixhomeVideoMapping = (model: { modelKey: string; name: string }): Mapping => ({
  id: `seed-sixhome-${model.modelKey}-image_to_video`,
  vendorKey: SIXHOME_VENDOR_SEED.key,
  taskKind: "image_to_video",
  modelKey: model.modelKey,
  name: `6home · ${model.name}`,
  enabled: true,
  create: SIXHOME_CREATE_OP,
  query: SIXHOME_QUERY_OP,
  statusMapping: SIXHOME_STATUS_MAPPING,
  createdAt: "",
  updatedAt: "",
});
export const SIXHOME_VIDEO_MAPPINGS: Mapping[] = SIXHOME_MODELS.map(sixhomeVideoMapping);

/** 13 个上游模型的 modelKey 列表（catalog 模型行 + 档案参数收窄都按它走；供测试与 UI 对账）。 */
export const SIXHOME_MODEL_KEYS: string[] = SIXHOME_MODELS.map((model) => model.modelKey);

// ── 生图（6home 图片链路）────────────────────────────────────────────────────

/**
 * 铁律翻译层（生图）：档案的中性 canonical 参数 → 6home 生图表单的 wire 字段名。
 *
 * 与视频那张表**分开**：生图多两个参数（细节等级 / 生成张数），视频多三个（时长 / 音频开关 / 多镜头）。
 * 共用一张表会让两个 op 互相声明对方用不到的参数，paramConsistency 就失去意义了。
 */
export const SIXHOME_IMAGE_PARAM_MAP: ParamMap = {
  rules: Object.entries(SIXHOME_IMAGE_WIRE_PARAM_SOURCE).map(([wire, from]) => ({ wire, from })),
};

/** 生图提交/轮询 op（process transport，parser=sixhome-image；与视频那条链路各走各的）。 */
export const SIXHOME_IMAGE_CREATE_OP: HttpOperation = {
  method: "PROCESS",
  path: "sixhome:image",
  process: { bin: "sixhome", parser: "sixhome-image", args: ["create", "sixhome-image"] },
  paramMap: SIXHOME_IMAGE_PARAM_MAP,
  response_mapping: {
    task_id: "submit_id",
    status: "gen_status",
    image_url: "image_url",
    error_message: "fail_reason",
    // 成品落盘名（可选）：通道给出就用它，没给就沿用厂商 URL 自带的名字。
    asset_name: "asset_name",
  },
  provider_meta_mapping: { task_id: "submit_id" },
};

export const SIXHOME_IMAGE_QUERY_OP: HttpOperation = {
  method: "PROCESS",
  path: "sixhome:image",
  process: { bin: "sixhome", parser: "sixhome-image", args: ["query", "sixhome-image"] },
  response_mapping: {
    task_id: "submit_id",
    status: "gen_status",
    image_url: "image_url",
    error_message: "fail_reason",
    asset_name: "asset_name",
  },
  provider_meta_mapping: { task_id: "submit_id" },
};

/** 线上生图状态词 → 我们的状态词（runtime 的 statusMapping 据此归一；与视频同一套词表）。 */
export const SIXHOME_IMAGE_STATUS_MAPPING: Record<string, string[]> = {
  queued: ["queued"],
  running: ["running"],
  succeeded: ["succeeded"],
  failed: ["failed"],
  cancelled: ["cancelled"],
};

/**
 * catalog 的 8 个**生图**模型行（官网「AI生图 → 创建生图」的模型下拉一一对应）。
 *
 * 行 modelKey = 线上提交的 modelKey；labelZh = 线上显示名。
 */
export const SIXHOME_IMAGE_CATALOG_MODELS: ReadonlyArray<{
  modelKey: string;
  labelZh: string;
  kind: "image";
  archetypeId: string;
  canonicalModelId: string;
}> = SIXHOME_IMAGE_MODELS.map((model) => ({
  modelKey: model.modelKey,
  labelZh: model.name,
  kind: "image" as const,
  archetypeId: SIXHOME_IMAGE_ARCHETYPE_ID,
  // 去重键：**不与其他家的同名模型合并**（「N 家」）——理由同视频侧：
  // 6home 上的 GPT Image 2 / Nano Banana Pro 参数档位与别家不同，合并会让用户选了模型却发到别家。
  canonicalModelId: `sixhome/${model.modelKey}`,
}));

/**
 * 每个生图模型**两条** mapping：文生图（text_to_image）+ 图生图（image_edit）。
 *
 * 官网只有一个生图页面（参考图可选、最多 4 张），两条 mapping 打的是**同一个表单**——
 * 分成两个 taskKind 是为了对齐 DOPI 的档案模式（文生图模式无参考槽 / 图生图模式有 image_ref 槽）：
 * 连了参考图 → 节点自动切到图生图模式 → 走 image_edit mapping；没连图 → 走 text_to_image。
 */
export const sixhomeImageMappings = (model: { modelKey: string; name: string }): Mapping[] => {
  const base = {
    vendorKey: SIXHOME_VENDOR_SEED.key,
    modelKey: model.modelKey,
    enabled: true,
    create: SIXHOME_IMAGE_CREATE_OP,
    query: SIXHOME_IMAGE_QUERY_OP,
    statusMapping: SIXHOME_IMAGE_STATUS_MAPPING,
    createdAt: "",
    updatedAt: "",
  };
  return [
    {
      ...base,
      id: `seed-sixhome-${model.modelKey}-text_to_image`,
      taskKind: "text_to_image" as const,
      name: `6home · ${model.name} · 文生图`,
    },
    {
      ...base,
      id: `seed-sixhome-${model.modelKey}-image_edit`,
      taskKind: "image_edit" as const,
      name: `6home · ${model.name} · 图生图`,
    },
  ];
};
export const SIXHOME_IMAGE_MAPPINGS: Mapping[] = SIXHOME_IMAGE_MODELS.flatMap(sixhomeImageMappings);

/** 8 个生图模型的 modelKey 列表（catalog 模型行 + 档案参数收窄都按它走；供测试与 UI 对账）。 */
export const SIXHOME_IMAGE_MODEL_KEYS: string[] = SIXHOME_IMAGE_MODELS.map((model) => model.modelKey);
