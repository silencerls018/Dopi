// LibTV / Live TV（无线画布）provider 种子。
// 不是 HTTP 端点，而是本地 `libtv` CLI 二进制（见 libtvCli.ts）。oxlyc 原生 generate 按钮 /
// 模型下拉框 / 结果写回全部走这套，实现与 Live TV 的无缝衔接：
//   · 模型下拉框  ← 种子模型（libtvModelSync.ts 可从 `libtv model search` 刷新扩充）
//   · 点生成       ← runtime 走 process 分支 → spawn libtv → 下发到 Live TV 画布
//   · 结果回显节点 ← libtv 返回的远程 URL 经 localizeTaskAsset 自动落地成 oxlyc-local://
//
// 鉴权 / 门控：LibTV 没有 API key，登录态在本地 `libtv login` 写入的 credentials.json。
// 这里用 `authType:"bearer"` + 登录成功时在 apiKeysByVendor["libtv-live"] 写一个**哨兵**来复用
// oxlyc 既有的「hasApiKey 才进模型下拉」门控（modelCatalogCache.getEnabledVendorKeys）：
// 未登录（无哨兵）→ 模型不显示；登录（有哨兵）→ 模型出现。登录/退出由 LibtvCard + libtvLoginIpc 控制。
import type { HttpOperation } from "./types";

const PROCESS_METHOD = "PROCESS";

// 状态归一：libtvCli 返回 gen_status=success/failed，命中下列映射。
const STATUS: Record<string, string[]> = {
  succeeded: ["success", "completed", "succeeded"],
  failed: ["fail", "failed", "error"],
  running: ["processing", "generating", "running"],
  queued: ["queued", "pending"],
};

// 把 libtv 进程响应（gen_status / video_url）映射到 oxlyc 标准字段。
const IMAGE_RESPONSE = { task_id: "submit_id", status: "gen_status", image_url: "video_url", error_message: "fail_reason" };
const PROVIDER_META = { task_id: "submit_id" };

export const LIBTV_VENDOR_SEED = {
  key: "libtv-live",
  name: "LibTV / Live TV（无线画布）",
  baseUrl: "local://libtv",
  authType: "bearer" as const, // 非 "none" → 进入 hasApiKey 门控；实际传输走 PROCESS(CLI)，不使用此 bearer 头
  authHeader: null,
  enabled: true, // 门控由「哨兵 apiKey」决定；enabled 保持 true，未登录时靠 hasApiKey=false 把模型挡在门外
};

// 初始种子（真实模型列表由 libtvModelSync.ts 从 `libtv model search` 刷新）。
// modelKey = LibTV 模型 key（下拉/去重键）；meta.modelName = LibTV 展示名（`libtv -s model=` 只收
// 模型名字，不收 key——生成时用 modelName 透传，见 libtvCli.ts）。archetypeId 指向 libtv 专用档案
// （libtv-image / libtv-video），统一暴露 quality/resolution/ratio/duration 控件（libtv 统一中转契约）。
export const LIBTV_CURATED_MODELS = [
  // ── 图片 ──
  { modelKey: "lib-image-2.5-s", labelZh: "LibTV · Lib Image 2.5 Pro", kind: "image" as const, archetypeId: "libtv-lib-image-25-pro", meta: { modelName: "Lib Image 2.5 Pro" } },
  { modelKey: "lib-image-2.5-f", labelZh: "LibTV · Lib Image 2.5 Fast", kind: "image" as const, archetypeId: "libtv-lib-image-25-fast", meta: { modelName: "Lib Image 2.5 Fast" } },
  { modelKey: "lib-image-2", labelZh: "LibTV · Lib Image", kind: "image" as const, archetypeId: "libtv-lib-image", meta: { modelName: "Lib Image" } },
  { modelKey: "nebula-ultra", labelZh: "LibTV · General Image Pro", kind: "image" as const, archetypeId: "libtv-general-image-pro", meta: { modelName: "General image Pro" } },
  { modelKey: "nebula-2-flash", labelZh: "LibTV · General Image V2", kind: "image" as const, archetypeId: "libtv-general-image-v2", meta: { modelName: "General image V2" } },
  { modelKey: "qwen-image-3", labelZh: "LibTV · Qwen Image 3.0", kind: "image" as const, archetypeId: "libtv-qwen-image-3", meta: { modelName: "Qwen image 3.0" } },
  { modelKey: "mj-v8.2", labelZh: "LibTV · Style Image V8.2", kind: "image" as const, archetypeId: "libtv-style-image-82", meta: { modelName: "Style Image V8.2" } },
  { modelKey: "doubao-seedream-5-0-pro", labelZh: "LibTV · Seedream 5.0 Pro", kind: "image" as const, archetypeId: "libtv-seedream-50", meta: { modelName: "Seedream 5.0 Pro" } },
  { modelKey: "mj-v8.1", labelZh: "LibTV · Style Image V8.1", kind: "image" as const, archetypeId: "libtv-style-image-81", meta: { modelName: "Style Image V8.1" } },
  { modelKey: "mj-v7", labelZh: "LibTV · Style Image V7", kind: "image" as const, archetypeId: "libtv-style-image-7", meta: { modelName: "Style Image V7" } },
  { modelKey: "mj-niji7", labelZh: "LibTV · Style Image Niji 7", kind: "image" as const, archetypeId: "libtv-style-image-niji7", meta: { modelName: "Style Image Niji 7" } },
  { modelKey: "jimeng-4.6", labelZh: "LibTV · Seedream 4.6", kind: "image" as const, archetypeId: "libtv-seedream-46", meta: { modelName: "Seedream 4.6" } },
  { modelKey: "seedream-5", labelZh: "LibTV · Seedream 5.0 Lite", kind: "image" as const, archetypeId: "libtv-seedream-50-lite", meta: { modelName: "Seedream 5.0 Lite" } },
  { modelKey: "seedream-4.5", labelZh: "LibTV · Seedream 4.5", kind: "image" as const, archetypeId: "libtv-seedream-45", meta: { modelName: "Seedream 4.5" } },
  { modelKey: "z-image", labelZh: "LibTV · Z-image Turbo", kind: "image" as const, archetypeId: "libtv-z-image", meta: { modelName: "Z-image Turbo" } },
  { modelKey: "nebula-core", labelZh: "LibTV · General Image", kind: "image" as const, archetypeId: "libtv-general-image", meta: { modelName: "General image" } },
  { modelKey: "qwen", labelZh: "LibTV · Qwen Image", kind: "image" as const, archetypeId: "libtv-qwen-image", meta: { modelName: "Qwen Image" } },
  { modelKey: "qwen-edit", labelZh: "LibTV · Qwen Edit", kind: "image" as const, archetypeId: "libtv-qwen-edit", meta: { modelName: "Qwen Edit" } },
  { modelKey: "seedream-4", labelZh: "LibTV · Seedream 4.0", kind: "image" as const, archetypeId: "libtv-seedream-40", meta: { modelName: "Seedream 4.0" } },
  // ── 视频 ──
  { modelKey: "star-video2.5", labelZh: "LibTV · Seedance 2.5", kind: "video" as const, archetypeId: "libtv-seedance-25", meta: { modelName: "Seedance 2.5" } },
  { modelKey: "star-video2", labelZh: "LibTV · Seedance 2.0 VIP", kind: "video" as const, archetypeId: "libtv-seedance-20", meta: { modelName: "Seedance 2.0 VIP" } },
  { modelKey: "kling-video-o3", labelZh: "LibTV · Kling 3.0", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling 3.0" } },
  { modelKey: "MiniMax-Hailuo-H3", labelZh: "LibTV · Hailuo H3", kind: "video" as const, archetypeId: "libtv-minimax-h3", meta: { modelName: "Minimax H3" } },
  { modelKey: "viduq3-pro", labelZh: "LibTV · Vidu Q3 Pro", kind: "video" as const, archetypeId: "libtv-vidu-q3", meta: { modelName: "Vidu Q3 Pro" } },
  { modelKey: "wanx2.7-video", labelZh: "LibTV · Wan 2.7", kind: "video" as const, archetypeId: "libtv-wan-27", meta: { modelName: "Wan 2.7" } },
  { modelKey: "star-video2-fast", labelZh: "LibTV · Seedance 2.0 Fast VIP", kind: "video" as const, archetypeId: "libtv-seedance-20", meta: { modelName: "Seedance 2.0 Fast VIP" } },
  { modelKey: "star-video2-mini", labelZh: "LibTV · Seedance 2.0 Mini", kind: "video" as const, archetypeId: "libtv-seedance-20", meta: { modelName: "Seedance 2.0 Mini" } },
  { modelKey: "happy-horse-1.1", labelZh: "LibTV · Happy Horse 1.1", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "Happy Horse 1.1" } },
  { modelKey: "happy-horse-1", labelZh: "LibTV · Happy Horse 1.0", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "Happy Horse 1.0" } },
  { modelKey: "kling-v3-omni", labelZh: "LibTV · Kling O3", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling O3" } },
  { modelKey: "kling-v3-turbo", labelZh: "LibTV · Kling 3.0 Turbo", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling 3.0 Turbo" } },
  { modelKey: "kling-video-o1", labelZh: "LibTV · Kling O1", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling O1" } },
  { modelKey: "wanxiang-v2-6", labelZh: "LibTV · Wan 2.6", kind: "video" as const, archetypeId: "libtv-wan-27", meta: { modelName: "Wan 2.6" } },
  { modelKey: "MiniMax-Hailuo-2.3-Fast", labelZh: "LibTV · Hailuo 2.3 Fast", kind: "video" as const, archetypeId: "libtv-minimax-h3", meta: { modelName: "Hailuo 2.3 Fast" } },
  { modelKey: "MiniMax-Hailuo-2.3", labelZh: "LibTV · Hailuo 2.3", kind: "video" as const, archetypeId: "libtv-minimax-h3", meta: { modelName: "Hailuo 2.3" } },
  { modelKey: "seedance-1.5-pro", labelZh: "LibTV · Seedance 1.5 Pro", kind: "video" as const, archetypeId: "libtv-seedance-20", meta: { modelName: "Seedance1.5 Pro" } },
  { modelKey: "doubao-seedance-pro", labelZh: "LibTV · Seedance 1.0 Pro", kind: "video" as const, archetypeId: "libtv-seedance-20", meta: { modelName: "Seedance 1.0 Pro" } },
  { modelKey: "doubao-seedance-lite", labelZh: "LibTV · Seedance 1.0 Lite", kind: "video" as const, archetypeId: "libtv-seedance-20", meta: { modelName: "Seedance 1.0 Lite" } },
  { modelKey: "kling-v2-6", labelZh: "LibTV · Kling 2.6", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling 2.6" } },
  { modelKey: "kling-v3-motion-control", labelZh: "LibTV · Kling 3.0 动作迁移", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "Kling3.0 动作迁移" } },
  { modelKey: "midjourney-video", labelZh: "LibTV · Style Video", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "Style Video" } },
  { modelKey: "MiniMax-Hailuo-o2", labelZh: "LibTV · Hailuo 02", kind: "video" as const, archetypeId: "libtv-minimax-h3", meta: { modelName: "Hailuo 02" } },
  { modelKey: "viduq2", labelZh: "LibTV · Vidu Q2", kind: "video" as const, archetypeId: "libtv-vidu-q3", meta: { modelName: "Vidu Q2" } },
  { modelKey: "viduq2-pro", labelZh: "LibTV · Vidu Q2 Pro", kind: "video" as const, archetypeId: "libtv-vidu-q3", meta: { modelName: "Vidu Q2 Pro" } },
  { modelKey: "viduq2-turbo", labelZh: "LibTV · Vidu Q2 Turbo", kind: "video" as const, archetypeId: "libtv-vidu-q3", meta: { modelName: "Vidu Q2 Turbo" } },
  { modelKey: "omnihuman-1.5", labelZh: "LibTV · OmniHuman 1.5", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "OmniHuman 1.5" } },
  { modelKey: "kling-v2-5-turbo-pro", labelZh: "LibTV · Kling 2.5", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling 2.5" } },
  { modelKey: "kling-2.1", labelZh: "LibTV · Kling 2.1", kind: "video" as const, archetypeId: "libtv-kling-30", meta: { modelName: "Kling 2.1" } },
  { modelKey: "wanxiang-plus", labelZh: "LibTV · Wan 2.2", kind: "video" as const, archetypeId: "libtv-wan-27", meta: { modelName: "Wan 2.2" } },
  { modelKey: "wanxiang-preview", labelZh: "LibTV · Wan 2.5", kind: "video" as const, archetypeId: "libtv-wan-27", meta: { modelName: "Wan 2.5" } },
  { modelKey: "pixverse-v5.5", labelZh: "LibTV · Pixverse V5.5", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "Pixverse V5.5" } },
  { modelKey: "pixverse-v5", labelZh: "LibTV · Pixverse V5", kind: "video" as const, archetypeId: "libtv-generic-video", meta: { modelName: "Pixverse V5" } },
];

// 进程型 create op：runtime 分流到 libtvCli（nodeType 由 processOperation 按 taskKind 推导）。
// 同一个 op 形状，图片/视频 mapping 共用（只 taskKind 不同）。
const LIBTV_CREATE_OP: HttpOperation = {
  method: PROCESS_METHOD,
  path: "libtv:generate",
  process: {
    bin: "libtv",
    parser: "libtv-cli",
    args: [], // 实际命令在 startLibtvOperation 里拼（含 nodeType + modelKey + prompt + 时间戳节点名）
  },
  response_mapping: IMAGE_RESPONSE,
  provider_meta_mapping: PROVIDER_META,
};

// 通用 mapping（不绑 modelKey）→ 该 vendor 下任意 image/video 模型都能用。
const LIBTV_QUERY_OP: HttpOperation = {
  ...LIBTV_CREATE_OP,
  path: "libtv:query",
  process: { bin: "libtv", parser: "libtv-cli", args: ["query"] },
};

export const LIBTV_CURATED_MAPPINGS = [
  {
    id: "seed-libtv-live-imagegen-text_to_image",
    taskKind: "text_to_image" as const,
    name: "LibTV 文生图",
    create: LIBTV_CREATE_OP,
    query: LIBTV_QUERY_OP,
    statusMapping: STATUS,
  },
  {
    id: "seed-libtv-live-imagegen-text_to_video",
    taskKind: "text_to_video" as const,
    name: "LibTV 文生视频",
    create: LIBTV_CREATE_OP,
    query: LIBTV_QUERY_OP,
    statusMapping: STATUS,
  },
  {
    id: "seed-libtv-live-imagegen-image_edit",
    taskKind: "image_edit" as const,
    name: "LibTV 参考图生成",
    create: LIBTV_CREATE_OP,
    query: LIBTV_QUERY_OP,
    statusMapping: STATUS,
  },
  {
    id: "seed-libtv-live-imagegen-image_to_video",
    taskKind: "image_to_video" as const,
    name: "LibTV 图生视频",
    create: LIBTV_CREATE_OP,
    query: LIBTV_QUERY_OP,
    statusMapping: STATUS,
  },
];

