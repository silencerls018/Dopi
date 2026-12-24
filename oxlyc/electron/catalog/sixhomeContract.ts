// 6home（create.6home.cn）执行通道的**契约单源**：端点、表单字段名、模型能力目录、纯函数编解码。
//
// 为什么走 HTTP 而不是驱动网页：6home 是服务端渲染 + 普通 form POST（实测创建页 39 个请求零 XHR/fetch），
// 关键接口全是同源 HTTP，契约从线上资源逐字对账而来：
//   - POST /loginact                  form(username,password) → { status:'0' }  登录（无验证码、无二次验证）
//   - POST /cretevideoTask/ossimg     multipart(imgfile)      → { status:0, data:{ fileId } }  上传参考图
//   - POST /cretevideoTask/upload     multipart(file)         → { code:200, fileId }            上传自定义音频
//   - POST /cretevideoTask/insertOrupdate  form-urlencoded                                提交构建
//   - GET  /cretevideoTask/list        服务端渲染列表页（轮询任务状态）
//
// 所以本通道**不开任何浏览器窗口**：Electron 持久 session 分区管 cookie（落盘），掉线后用 /loginact 自动续登。
// 字段名抄自线上 #addform 的 name 属性——不是猜的，改动必须先复核线上表单。

export const SIXHOME_BASE_URL = "https://createus.6home.cn";
/** 持久分区：cookie 落盘，掉线后若仍在有效期内无需重新登录。 */
export const SIXHOME_SESSION_PARTITION = "persist:sixhome";

export const SIXHOME_ENDPOINTS = {
  login: "/loginact",
  createPage: "/cretevideoTask/addorupdate",
  submit: "/cretevideoTask/insertOrupdate",
  uploadImage: "/cretevideoTask/ossimg",
  uploadAudio: "/cretevideoTask/upload",
  taskList: "/cretevideoTask/list",
} as const;

/** 创建页表单字段名（抄自线上 #addform 的 name 属性）。 */
export const SIXHOME_FORM_FIELDS = {
  title: "title",
  prompt: "prompt",
  modelKey: "modelKey",
  quality: "quality",
  aspectRatio: "aspectRatio",
  duration: "duration",
  referenceImages: "referenceImages",
  audioExtra: "audioExtra",
  generateAudio: "generateAudio",
  multiCamera: "multiCamera",
  renderCount: "renderCount",
  voiceMapJson: "voiceMapJson",
} as const;

/**
 * 中性 canonical 参数键 → 6home 提交表单的 wire 字段名（**唯一真相源**）。
 *
 * 这张表同时喂两个地方：
 *   ① catalog 的 paramMap（铁律翻译层：档案声明的中性参数 → 该站字段名），
 *      让 paramConsistency 不变量能机器校验「档案每个参数都被 6home 消费」，不靠人肉对齐；
 *   ② 通道层读参数（wire 键优先，回落 canonical 键）——两条实现（纯 HTTP / 浏览器）共用。
 *
 * 字段名与 SIXHOME_FORM_FIELDS 完全一致（线上 #addform 的 name 属性），不是另起一套。
 */
export const SIXHOME_WIRE_PARAM_SOURCE = {
  quality: "resolution",
  aspectRatio: "aspect_ratio",
  duration: "duration",
  generateAudio: "generate_audio",
  multiCamera: "multi_camera",
  renderCount: "count",
} as const;

export type SixhomeWireParam = keyof typeof SIXHOME_WIRE_PARAM_SOURCE;

/**
 * 读一个 6home wire 参数：wire 键优先（runtime 已按 paramMap 注入），回落 canonical 键
 * （直调/旧节点没走 paramMap 时仍能工作）。
 */
export function readSixhomeWireParam(params: Record<string, unknown>, wire: SixhomeWireParam): unknown {
  const value = params[wire];
  if (value !== undefined && value !== null && value !== "") return value;
  return params[SIXHOME_WIRE_PARAM_SOURCE[wire]];
}

export function readSixhomeVideoOptions(params: Record<string, unknown>) {
  const str = (wire: SixhomeWireParam): string => {
    const value = readSixhomeWireParam(params, wire);
    return value === undefined || value === null ? "" : String(value).trim();
  };
  const bool = (wire: SixhomeWireParam, fallback: boolean): boolean => {
    const value = readSixhomeWireParam(params, wire);
    if (value === undefined || value === null || value === "") return fallback;
    if (typeof value === "boolean") return value;
    const text = String(value).toLowerCase();
    return text === "true" || text === "1" || text === "on" || text === "yes";
  };
  return {
    quality: str("quality"),
    aspectRatio: str("aspectRatio"),
    duration: Number.parseInt(str("duration"), 10) || 0,
    generateAudio: bool("generateAudio", true),
    multiCamera: bool("multiCamera", true),
    renderCount: Number.parseInt(str("renderCount"), 10) || 1,
  };
}

/**
 * 6home 提示词里的 @ 提及标签（线上实测：imageMentionLabel='图'、audioMentionLabel='音频'）。
 *
 * 线上**校验**提示词里的 @ 引用：标签写法对不上就直接拒（"提示词中的 @ 引用无效，请检查参考图"，
 * 2026-10-31 真机实测）。DOPI 侧的 @ 投影默认是英文 kind（@imageN / @audioN），所以本通道必须
 * 声明自己的标签——见 src/config/modelArchetypes/sixhome.ts 的 mentionLabels。
 */
export const SIXHOME_MENTION_LABELS = { image: "图", audio: "音频" } as const;

/** 参考图片区块：默认 7 个编号槽，可加到 30 个（线上 DEFAULT_SLOT_COUNT / MAX_SLOT_COUNT）。 */
export const SIXHOME_REFERENCE_SLOT_DEFAULT = 7;
export const SIXHOME_REFERENCE_SLOT_MAX = 30;
/** 自定义音频区块：默认 3 个编号槽，可加到 10 个（线上 DEFAULT_AUDIO_SLOT_COUNT / MAX_AUDIO_SLOT_COUNT）。 */
export const SIXHOME_AUDIO_SLOT_DEFAULT = 3;
export const SIXHOME_AUDIO_SLOT_MAX = 10;

/**
 * 生成侧的**真实文件上限**（真机实测：19MB 原图建任务时被拒，报 "File too large (19MB). Max: 10MB"）。
 *
 * 注意口径差：线上创建页区块小字写「≤30MB」是**上传口**的文案，而**创建任务**时还有一道 10MB 的闸，
 * 而且是**先建任务、先扣积分、再失败**（真机任务 15762 / 15763 都栽在这）。所以本通道按 10MB 兜底。
 */
export const SIXHOME_FILE_MAX_BYTES = 10 * 1024 * 1024;
/** 边长上限（线上文案：分辨率 300-6000px）。 */
export const SIXHOME_MAX_EDGE = 6000;

/** 线上文件的硬规格。maxBytes = 生成侧真实闸门；uploadHintMaxBytes = 上传口文案口径（仅展示参考）。 */
export const SIXHOME_IMAGE_SPEC = {
  minEdge: 300,
  maxEdge: SIXHOME_MAX_EDGE,
  minRatio: 0.4,
  maxRatio: 2.5,
  maxBytes: SIXHOME_FILE_MAX_BYTES,
  uploadHintMaxBytes: 30 * 1024 * 1024,
  extensions: ["jpg", "jpeg", "png", "gif"],
} as const;

export const SIXHOME_AUDIO_SPEC = {
  /** 生成侧与参考图同一道闸（上传口文案写 15MB）。 */
  maxBytes: SIXHOME_FILE_MAX_BYTES,
  uploadHintMaxBytes: 15 * 1024 * 1024,
  extensions: ["mp3", "wav"],
} as const;

/** 文件大小的人话（错误提示用）。 */
export function formatSixhomeFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${bytes}B`;
}

/** 上传自定义音频时的 content-type（线上只认 mp3 / wav）。 */
export function sixhomeAudioContentType(fileName: string): string {
  return fileName.toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg";
}

/**
 * 从创建页里把「多少 MB / 多少 px / 多少秒」这类尺寸提示抠出来（纯函数，可单测）。
 *
 * 用途：线上区块小字是**上传口**口径（参考图写 ≤30MB），而**创建任务**时还有一道 10MB 的闸
 * （真机实测）。两套数字并存时，最省事的定论方式就是把页面原文记进诊断，下次真机跑完直接对账，
 * 而不是继续靠推断。
 */
export function extractSixhomeSizeHints(html: string): string[] {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ");
  const out = new Set<string>();
  for (const match of text.matchAll(/[^<>]{0,40}?(?:\d+(?:\.\d+)?)\s*(?:MB|KB|px|秒|分钟)[^<>]{0,30}/g)) {
    const hint = match[0].replace(/\s+/g, " ").trim();
    if (hint.length >= 3) out.add(hint);
  }
  return [...out].slice(0, 40);
}

/**
 * 6home 的档案 id（渲染层档案 + catalog 模型的 meta.archetypeId 共用这一份）。
 * 13 个模型**共用**一套档案：参考槽（30 图 / 10 音频）、@ 提及标签、参数键都一致，
 * 只有分辨率/比例/时长按模型收窄（见 src/config/modelArchetypes/sixhome.ts 的按模型特化）。
 */
export const SIXHOME_ARCHETYPE_ID = "sixhome-video";

/**
 * 6home 上的一个可选模型。能力矩阵逐项实测自线上创建页（逐个切换 #modelSelect 后读服务端下发的
 * 三组下拉），不是抄文档、不是猜的。
 */
export type SixhomeModel = {
  /** 提交时发的 modelKey（线上 #modelKey 的值）。 */
  modelKey: string;
  /** 线上显示名。 */
  name: string;
  /** 可选分辨率。 */
  qualities: string[];
  /** 可选宽高比。 */
  aspectRatios: string[];
  /** 可选时长（秒）。 */
  durations: number[];
  /**
   * 该模型的自定义音频段数上限（线上 fusionAudioCap 的口径）。
   * Seedance 2.0 = 3，Seedance 2.5 = 10，其余 = 10。
   * 注意：这是**提示**上限——线上槽位照样能加到 10 段，只是提示"请改用 2.5"（前端只提示不拦）。
   */
  audioCap: number;
  imageCap?: number;
};

const range = (from: number, to: number): number[] => {
  const out: number[] = [];
  for (let n = from; n <= to; n += 1) out.push(n);
  return out;
};

/** Seedance 2.x 的 6 档比例（线上 seedance-2.x 全部一致）。 */
const SEEDANCE_RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"];

export const SIXHOME_MODELS: SixhomeModel[] = [
  {
    modelKey: "v6",
    name: "PixVerse V6",
    qualities: ["360p", "540p", "720p", "1080p"],
    aspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16", "3:2", "2:3", "21:9"],
    durations: range(1, 15),
    audioCap: 10,
  },
  {
    modelKey: "pixverse-c1",
    name: "PixVerse C1",
    qualities: ["360p", "540p", "720p", "1080p"],
    aspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16", "3:2", "2:3"],
    durations: range(1, 15),
    audioCap: 10,
  },
  {
    modelKey: "seedance-2.5",
    name: "Seedance 2.5",
    qualities: ["480p", "720p"],
    aspectRatios: SEEDANCE_RATIOS,
    durations: range(4, 30),
    audioCap: 10,
  },
  {
    modelKey: "seedance-2.0-standard",
    name: "Seedance 2.0 Standard",
    qualities: ["480p", "720p", "1080p", "2160p"],
    aspectRatios: SEEDANCE_RATIOS,
    durations: range(4, 15),
    audioCap: 3,
  },
  {
    modelKey: "seedance-2.0-fast",
    name: "Seedance 2.0 Fast",
    qualities: ["480p", "720p"],
    aspectRatios: SEEDANCE_RATIOS,
    durations: range(4, 15),
    audioCap: 3,
  },
  {
    modelKey: "happyhorse-1.0",
    name: "Happy Horse 1.0",
    qualities: ["720p", "1080p"],
    aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"],
    durations: range(3, 15),
    audioCap: 10,
  },
  {
    modelKey: "kling-o3-pro",
    name: "Kling O3 Pro",
    qualities: ["720p"],
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: range(3, 15),
    audioCap: 10,
  },
  {
    modelKey: "kling-o3-standard",
    name: "Kling O3 Standard",
    qualities: ["720p"],
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: range(3, 15),
    audioCap: 10,
  },
  {
    modelKey: "kling-3.0-pro",
    name: "Kling 3.0 Pro",
    qualities: ["720p"],
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: range(3, 15),
    audioCap: 10,
  },
  {
    modelKey: "kling-3.0-standard",
    name: "Kling 3.0 Standard",
    qualities: ["720p"],
    aspectRatios: ["16:9", "9:16", "1:1"],
    durations: range(3, 15),
    audioCap: 10,
  },
  {
    modelKey: "grok-imagine",
    name: "Grok Imagine",
    qualities: ["480p", "720p"],
    aspectRatios: ["16:9", "4:3", "1:1", "9:16", "3:4", "3:2", "2:3"],
    durations: range(1, 15),
    audioCap: 10,
  },
  {
    modelKey: "veo-3.1-lite",
    name: "Veo 3.1 Lite",
    qualities: ["720p", "1080p"],
    aspectRatios: ["16:9", "9:16"],
    durations: [4, 6, 8],
    audioCap: 10,
  },
  {
    modelKey: "veo-3.1",
    name: "Veo 3.1",
    qualities: ["720p", "1080p"],
    aspectRatios: ["16:9", "9:16"],
    durations: [4, 6, 8],
    audioCap: 10,
  },
];

/** 按 modelKey 取模型；认不出时回落到线上默认档（seedance-2.0-standard）。 */
export function sixhomeModelByKey(modelKey: string | null | undefined): SixhomeModel {
  const key = String(modelKey || "").trim();
  const found = SIXHOME_MODELS.find((m) => m.modelKey === key);
  return found ?? SIXHOME_MODELS.find((m) => m.modelKey === "seedance-2.0-standard")!;
}

/** 线上默认档：创建页首次打开时 #modelKey 的值。 */
export const SIXHOME_DEFAULT_MODEL_KEY = "seedance-2.0-standard";

/** 提交构建的表单体（纯函数，可单测）。 */
export type SixhomeSubmitInput = {
  modelKey: string;
  quality: string;
  aspectRatio: string;
  duration: number;
  prompt: string;
  /** 参考图 fileId，按槽位顺序（槽 1 在前）。 */
  referenceFileIds: number[];
  /** 自定义音频 fileId，按槽位顺序（槽 1 在前）。 */
  audioFileIds: number[];
  /** 音频开关（线上 generateAudio）。 */
  generateAudio: boolean;
  /** 多镜头（线上 multiCamera）。 */
  multiCamera: boolean;
  /** 渲染数量 1-4。 */
  renderCount: number;
  /** 视频名称（可选）。 */
  title?: string;
  /** 角色音色映射（线上 voiceMapJson）。本通道当前不建音色表，传空数组。 */
  voiceMapJson?: unknown[];
};

/**
 * 生成提交构建的 urlencoded 表单体。
 * 字段与线上 #addform 完全一致：referenceImages 是**按槽位顺序的 fileId 数组 JSON**，
 * audio1/audio2/audio3 是前 3 段，audioExtra 是第 4 段起（线上 syncAudioExtra 的口径）。
 */
export function buildSixhomeSubmitForm(input: SixhomeSubmitInput, model = sixhomeModelByKey(input.modelKey)): Record<string, string> {
  const quality = model.qualities.includes(input.quality) ? input.quality : model.qualities[0];
  const aspectRatio = model.aspectRatios.includes(input.aspectRatio)
    ? input.aspectRatio
    : model.aspectRatios[0];
  const duration = model.durations.includes(input.duration)
    ? input.duration
    : model.durations[0];
  const renderCount = Math.min(4, Math.max(1, Math.round(input.renderCount) || 1));
  const audios = input.audioFileIds.filter((id) => Number.isFinite(id) && id > 0);
  const form: Record<string, string> = {
    [SIXHOME_FORM_FIELDS.prompt]: input.prompt,
    [SIXHOME_FORM_FIELDS.modelKey]: model.modelKey,
    [SIXHOME_FORM_FIELDS.quality]: quality,
    [SIXHOME_FORM_FIELDS.aspectRatio]: aspectRatio,
    [SIXHOME_FORM_FIELDS.duration]: String(duration),
    [SIXHOME_FORM_FIELDS.referenceImages]: JSON.stringify(
      input.referenceFileIds.filter((id) => Number.isFinite(id) && id > 0),
    ),
    [SIXHOME_FORM_FIELDS.generateAudio]: input.generateAudio ? "true" : "false",
    [SIXHOME_FORM_FIELDS.multiCamera]: input.multiCamera ? "true" : "false",
    [SIXHOME_FORM_FIELDS.renderCount]: String(renderCount),
    [SIXHOME_FORM_FIELDS.voiceMapJson]: JSON.stringify(input.voiceMapJson ?? []),
  };
  if (input.title) form[SIXHOME_FORM_FIELDS.title] = input.title;
  // 线上：audio1/audio2/audio3 是前 3 段的固定字段名，audioExtra 装第 4 段起（JSON 数组）。
  for (let i = 0; i < 3; i += 1) {
    const value = audios[i];
    if (value) form[`audio${i + 1}`] = String(value);
  }
  if (audios.length > 3) {
    form[SIXHOME_FORM_FIELDS.audioExtra] = JSON.stringify(audios.slice(3).map(String));
  }
  return form;
}

/** 解析参考图上传响应（线上：{ status: 0, data: { fileId, originalName, previewUrl } }）。 */
export function parseSixhomeImageUpload(payload: unknown): { fileId: number; originalName: string } {
  const record = (payload || {}) as { status?: unknown; message?: unknown; data?: { fileId?: unknown; originalName?: unknown } };
  if (record.status !== 0) {
    const message = typeof record.message === "string" && record.message ? record.message : "未知错误";
    throw new Error(`参考图上传失败：${message}`);
  }
  const fileId = Number(record.data?.fileId);
  if (!Number.isFinite(fileId) || fileId <= 0) throw new Error("参考图上传失败：服务未返回可用的文件编号。");
  return {
    fileId,
    originalName: typeof record.data?.originalName === "string" ? record.data.originalName : "",
  };
}

/** 解析自定义音频上传响应（线上：{ code: 200, fileId, originalName }）。 */
export function parseSixhomeAudioUpload(payload: unknown): { fileId: number; originalName: string } {
  const record = (payload || {}) as { code?: unknown; msg?: unknown; fileId?: unknown; originalName?: unknown };
  if (record.code !== 200) {
    const message = typeof record.msg === "string" && record.msg ? record.msg : "未知错误";
    throw new Error(`自定义音频上传失败：${message}`);
  }
  const fileId = Number(record.fileId);
  if (!Number.isFinite(fileId) || fileId <= 0) throw new Error("自定义音频上传失败：服务未返回可用的文件编号。");
  return {
    fileId,
    originalName: typeof record.originalName === "string" ? record.originalName : "",
  };
}

/** 解析登录响应（线上：{ status: '0' } 表示成功——注意是**字符串** '0'）。 */
export function parseSixhomeLogin(payload: unknown): boolean {
  const record = (payload || {}) as { status?: unknown; message?: unknown };
  const status = record.status;
  const ok = status === 0 || status === "0";
  if (!ok) {
    const message = typeof record.message === "string" && record.message ? record.message : "账号或密码不正确。";
    throw new Error(`6home 登录失败：${message}`);
  }
  return true;
}

/**
 * 从提交响应里提取新任务 ID（纯函数，可单测）。
 *
 * 线上提交是普通 form POST，响应形状不止一种：
 *   - 回 JSON：任务号可能在 `taskId` / `task_id` / `id` / `data.id`；
 *   - 302 跳详情/编辑页：任务号在 URL 的 `id=` / 路径段里。
 *
 * **不认列表页的 `data-task-id`**：那可能是旧任务（列表页排序/分页未知），必须由调用方拿
 * 「提交前的最大 ID」做比较来挑新卡（pickFreshSixhomeTask），不能在这里凭第一条卡片就认定是新建的。
 */
export function extractSixhomeTaskId(text: string): string {
  const body = String(text || "");
  if (!body) return "";
  // ① JSON 形状：逐个候选键找第一个正整数。
  try {
    const payload = JSON.parse(body) as Record<string, unknown>;
    const candidates: unknown[] = [
      payload.taskId,
      payload.task_id,
      payload.id,
      (payload.data as Record<string, unknown> | undefined)?.taskId,
      (payload.data as Record<string, unknown> | undefined)?.task_id,
      (payload.data as Record<string, unknown> | undefined)?.id,
    ];
    for (const candidate of candidates) {
      const id = Number(candidate);
      if (Number.isFinite(id) && id > 0) return String(id);
    }
  } catch {
    /* 不是 JSON（多半是 HTML 或空）→ 走下面的文本正则 */
  }
  // ② URL 形状：跳到详情/编辑页，任务号在链接里。
  const fromUrl = /[?&]id=(\d+)/.exec(body)?.[1] ?? /\/cretevideoTask\/(?:edit|view|detail)\/(\d+)/.exec(body)?.[1];
  return fromUrl ?? "";
}

/**
 * 线上创建页表单的一个字段（纯函数解析，可单测）。
 *
 * 为什么不能手抄字段名：线上的表单是**渲染出来的**——hidden 字段（CSRF 之类）、radio 的真实
 * name/取值口径、select 的选中项，都是服务端渲染时决定的。抄字段名抄不全（上次真机提交就是
 * 被一个对不上的字段挡在门外，服务器回了一个错误页）。所以：**以线上页面为准**，每次提交前
 * 读一次创建页，把真实字段抓下来再拼表单。
 */
export type SixhomeFormField = {
  name: string;
  /** input 的 type；select / textarea 分别记 "select" / "textarea"。 */
  type: string;
  /** 页面自带的取值（hidden 是服务端渲染值；radio/checkbox 取选中项）。 */
  value: string;
  /** 同一 name 的全部候选值（radio 组 / select 的选项）。 */
  options: string[];
};

/** 从一段 HTML 里取属性值（双引号 / 单引号 / 无引号都认）。 */
function attrOf(tag: string, name: string): string {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  if (!match) return "";
  return decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "");
}

function decodeHtmlEntities(text: string): string {
  return String(text || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * 解析线上创建页的表单 → 字段列表（纯函数）。
 *
 * 认得两种容器：带 id="addform" 的表单（线上真实 id），以及页面里的第一个 form。
 * 认不得就返回空数组——调用方据此回落到「按契约手写字段名」的老路。
 */
export function parseSixhomeCreateForm(html: string): SixhomeFormField[] {
  const source = String(html || "");
  if (!source) return [];
  const byId = /<form\b[^>]*id\s*=\s*["']addform["'][^>]*>([\s\S]*?)<\/form>/i.exec(source);
  const anyForm = /<form\b[^>]*>([\s\S]*?)<\/form>/i.exec(source);
  const body = byId?.[1] ?? anyForm?.[1];
  if (!body) return [];

  type Draft = { name: string; type: string; value: string; options: string[]; checked: boolean; order: number };
  const drafts: Draft[] = [];
  let order = 0;

  for (const match of body.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const name = attrOf(tag, "name");
    if (!name) continue;
    const type = (attrOf(tag, "type") || "text").toLowerCase();
    const checked = /\bchecked\b/i.test(tag);
    drafts.push({ name, type, value: attrOf(tag, "value"), options: [attrOf(tag, "value")], checked, order: order++ });
  }

  for (const match of body.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
    const name = attrOf(match[1], "name");
    if (!name) continue;
    const inner = match[2];
    const options: string[] = [];
    let selected = "";
    for (const opt of inner.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)) {
      const value = attrOf(opt[1], "value") || decodeHtmlEntities(opt[2].replace(/<[^>]+>/g, "").trim());
      options.push(value);
      if (!selected && (/\bselected\b/i.test(opt[1]) || options.length === 1)) selected = value;
    }
    drafts.push({ name, type: "select", value: selected, options, checked: true, order: order++ });
  }

  for (const match of body.matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
    const name = attrOf(match[1], "name");
    if (!name) continue;
    drafts.push({ name, type: "textarea", value: decodeHtmlEntities(match[2].trim()), options: [], checked: true, order: order++ });
  }

  // 同名合并：radio/checkbox 组取选中项的值为准，选项并集。
  const merged = new Map<string, SixhomeFormField>();
  for (const draft of drafts.sort((a, b) => a.order - b.order)) {
    const existing = merged.get(draft.name);
    if (!existing) {
      merged.set(draft.name, { name: draft.name, type: draft.type, value: draft.value, options: [...new Set(draft.options)] });
      continue;
    }
    existing.options = [...new Set([...existing.options, ...draft.options])];
    if (draft.type === "radio" || draft.type === "checkbox") {
      if (draft.checked) existing.value = draft.value;
      continue;
    }
    if (!existing.value && draft.value) existing.value = draft.value;
  }
  return [...merged.values()];
}

/**
 * 一个布尔开关在线上表单里的真实写法：radio 组（值 1/0 或 true/false）、checkbox、或 hidden。
 *
 * 返回**所有**匹配到的字段（线上可能同时渲染 radio 和 hidden 两套：radio 是 UI、hidden 是提交值），
 * 每个都按「开/关」语义填上。表单里没有这个开关则返回空数组。
 */
export function resolveSixhomeToggles(
  fields: SixhomeFormField[],
  candidates: string[],
  on: boolean,
): Array<{ name: string; value: string }> {
  const out: Array<{ name: string; value: string }> = [];
  for (const candidate of candidates) {
    const field = fields.find((item) => item.name === candidate);
    if (!field) continue;
    if (field.type === "radio" || field.type === "checkbox") {
      const onValue =
        field.options.find((option) => option === "1") ??
        field.options.find((option) => option.toLowerCase() === "true") ??
        field.options.find((option) => option.toLowerCase() === "yes") ??
        field.options.find((option) => option.toLowerCase() === "on") ??
        field.options[0] ??
        "1";
      const offValue =
        field.options.find((option) => option === "0") ??
        field.options.find((option) => option.toLowerCase() === "false") ??
        field.options.find((option) => option !== onValue) ??
        "0";
      out.push({ name: field.name, value: on ? onValue : offValue });
      continue;
    }
    // hidden / text：线上就是 'true' / 'false'。
    out.push({ name: field.name, value: on ? "true" : "false" });
  }
  return out;
}

/**
 * 我方语义 → 线上表单字段名的候选（按优先级）。字段名对不上时按候选名逐个找。
 *
 * 开关类给多个候选：线上既可能用 `generateAudio` 这个 hidden，也可能用 `audioRadio` 这个 radio，
 * 两个都带上，服务器读哪个都对。
 */
export const SIXHOME_SEMANTIC_FIELDS: Record<string, string[]> = {
  prompt: ["prompt"],
  modelKey: ["modelKey"],
  quality: ["quality"],
  aspectRatio: ["aspectRatio"],
  duration: ["duration"],
  renderCount: ["renderCount"],
  referenceImages: ["referenceImages"],
  voiceMapJson: ["voiceMapJson"],
  title: ["title"],
  audio1: ["audio1"],
  audio2: ["audio2"],
  audio3: ["audio3"],
  audioExtra: ["audioExtra"],
  generateAudio: ["generateAudio", "audioRadio"],
  multiCamera: ["multiCamera", "multiCameraRadio"],
};

/**
 * 用**线上真实字段** + 我方语义值拼出提交表单（纯函数，可单测）。
 *
 * 规则：
 *   ① 线上页面的字段全带上（hidden / CSRF / 服务端渲染的默认值都在这里——这是手抄表单抄不到的部分）；
 *   ② 我方的语义值覆盖上去（字段名对得上的直接覆盖，对不上的按候选名找；开关类所有匹配项都填）；
 *   ③ 我方字段里线上没声明的也照样带上（Spring 会忽略不认识的参数，少发一个才是致命的）。
 */
export function buildSixhomeSubmitFormFromPage(
  fields: SixhomeFormField[],
  canonical: Record<string, string>,
): Record<string, string> {
  const form: Record<string, string> = {};
  for (const field of fields) form[field.name] = field.value;
  for (const [semantic, value] of Object.entries(canonical)) {
    const candidates = SIXHOME_SEMANTIC_FIELDS[semantic] ?? [semantic];
    if (semantic === "generateAudio" || semantic === "multiCamera") {
      const toggles = resolveSixhomeToggles(fields, candidates, value === "true");
      for (const toggle of toggles) form[toggle.name] = toggle.value;
      // 线上没声明的候选名也补一份（服务器读哪个都对；不认识的参数会被忽略）。
      for (const candidate of candidates) if (!(candidate in form)) form[candidate] = value;
      continue;
    }
    for (const candidate of candidates) {
      if (fields.some((field) => field.name === candidate)) {
        form[candidate] = value;
        break;
      }
    }
    // 线上没声明这个字段 → 仍按我方名字发一份（服务器忽略不认的参数，但少发就致命）。
    if (!candidates.some((candidate) => candidate in form)) form[semantic] = value;
  }
  return form;
}

/** 线上错误页（Admui 模板）的特征：它会引 errors.css。 */
export function looksLikeSixhomeErrorPage(html: string): boolean {
  return /\/assets\/css\/errors\.css/i.test(String(html || ""));
}

/**
 * 6home 的**结果页**分类（纯函数，可单测）。
 *
 * 关键坑（2026-10-31 真机实测）：**成功页和失败页共用同一套 Admui 模板**——都引 `errors.css`、
 * 都带 `page-error` class。所以「引了 errors.css 就算失败」是错的（会把成功页当失败抛出去）。
 * 唯一可靠的区分是页面**文案**：
 *   - 成功页：`<h2 class="page-header">创建构建视频任务成功</h2>` + `<meta refresh url=/cretevideoTask/list>`；
 *   - 失败页：标题就是失败原因（如「提示词中的 @ 引用无效，请检查参考图」）。
 */
export function classifySixhomeResultPage(html: string): {
  outcome: "success" | "failure" | "unknown";
  message: string;
} {
  const source = String(html || "");
  const text = extractSixhomeVisibleText(source).replace(/\s+/g, " ").trim();
  const heading = /<h2[^>]*class="[^"]*page-header[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(source);
  const headline = heading ? extractSixhomeVisibleText(heading[1]).replace(/\s+/g, " ").trim() : "";
  // 有标题 → 标题就是成败的判据（成功页写「…成功」，失败页写失败原因）。
  if (headline) {
    return /成功/.test(headline)
      ? { outcome: "success", message: headline }
      : { outcome: "failure", message: headline };
  }
  // 没标题 → 看正文开头（成功页正文第一句就是「…成功」）。
  if (/成功/.test(text.slice(0, 40))) return { outcome: "success", message: text.slice(0, 200) };
  if (looksLikeSixhomeErrorPage(source) || /page-error/i.test(source)) {
    return { outcome: "failure", message: extractSixhomeErrorMessage(source) };
  }
  return { outcome: "unknown", message: text.slice(0, 200) };
}

/**
 * 从错误页里把「人话原因」抠出来（Admui 模板：错误信息在 `.page-error header` 的 h1/h3/p 里）。
 * 抠不到就退回整页正文的前 300 字。
 */
export function extractSixhomeErrorMessage(html: string): string {
  const source = String(html || "");
  const header = /<header[^>]*>([\s\S]*?)<\/header>/i.exec(source);
  const scoped = header?.[1] ?? source;
  const text = extractSixhomeVisibleText(scoped).replace(/\s+/g, " ").trim();
  return text.slice(0, 300);
}

/** 把一段 HTML 剥成肉眼能看的正文（去掉 script/style/注释/标签，压缩空白）。纯函数。 */
export function extractSixhomeVisibleText(html: string): string {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * 判断一次响应是不是"掉线"（被重定向到登录页）。
 * 线上未登录时任意路径都 302/303 到 /login；catch-all 会渲染 7,935 字节的登录页。
 */
export function looksLikeLoggedOut(status: number, finalUrl: string, bodyText: string): boolean {
  if (status === 401 || status === 403) return true;
  if (status >= 300 && status < 400) return true;
  return isSixhomeLoginPage(finalUrl, bodyText);
}

export function isSixhomeLoginPage(finalUrl: string, bodyText: string): boolean {
  if (/\/login\b/i.test(finalUrl.split(/[?#]/, 1)[0])) return true;
  if (!/\bpassword\b/i.test(bodyText)) return false;
  const inputs = bodyText.match(/<input\b[^>]*>/gi) ?? [];
  const names = inputs.map(tag => attrOf(tag, "name").toLowerCase());
  return names.includes("username") && names.includes("password");
}
