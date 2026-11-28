// 6home 任务链路：**纯 HTTP 模式**的提交 + 两套模式共用的列表页解析。
//
// 提交 = 线上 #addform 的同款 form POST：
//   1. 每张参考图 → POST /cretevideoTask/ossimg（multipart，字段名 imgfile）→ fileId
//   2. 每段自定义音频 → POST /cretevideoTask/upload（multipart，字段名 file）→ fileId
//   3. POST /cretevideoTask/insertOrupdate（urlencoded，字段名抄自线上 #addform）
// 轮询 = GET /cretevideoTask/list（服务端渲染），解析 .cv-task-card。
//
// 任务归属：**提交前先记下当前最大任务 ID**，提交后轮询等一个比它大的 ID 出现——
// 不依赖提交接口的响应形状（SSR + form POST，响应可能是 302 也可能是 JSON，两种都兜得住）。
// 但**只靠「id 更大」在并发提交时会领走别人的任务**（2026-11-01 真机事故：6 个节点绑错、
// 3 条任务的图没人看，每条 40 积分）→ 所以认领时先按**提示词**对账，对不上才回落最大 ID
// （见 sixhomeTaskIdentity.ts 的 claimFreshSixhomeCard）。

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { materializeAssetToPath } from "./dreaminaInputFiles";
import { buildMultipartBody, ensureSixhomeSession, sixhomeFetch } from "./sixhomeSession";
import { writeSixhomeDiagnostics } from "./sixhomeDiagnostics";
import {
  SIXHOME_ENDPOINTS,
  SIXHOME_FILE_MAX_BYTES,
  buildSixhomeSubmitForm,
  SIXHOME_BASE_URL,
  buildSixhomeSubmitFormFromPage,
  classifySixhomeResultPage,
  extractSixhomeSizeHints,
  extractSixhomeTaskId,
  extractSixhomeVisibleText,
  formatSixhomeFileSize,
  looksLikeLoggedOut,
  parseSixhomeAudioUpload,
  parseSixhomeCreateForm,
  parseSixhomeImageUpload,
  readSixhomeWireParam,
  sixhomeAudioContentType,
  type SixhomeFormField,
  type SixhomeSubmitInput,
  type SixhomeWireParam,
} from "./sixhomeContract";
import { prepareSixhomeImageFile, sixhomeFileSize } from "./sixhomeImagePrep";
import { normalizeSixhomeMentions } from "./sixhomeMentions";
import { claimFreshSixhomeCard, extractSixhomeCardPrompt } from "./sixhomeTaskIdentity";
import { resolveSixhomeNodeFileName, sixhomeNodeIdFromContext } from "./sixhomeNodeFileName";
import type { SixhomeClaimedCard } from "./sixhomeTaskIdentity";
import type { ProcessOperationInput } from "./processOperation";
import type { JsonRecord } from "../jsonUtils";

/** 线上列表页一张任务卡的解析结果。 */
export type SixhomeTaskCard = {
  id: string;
  /** 线上 data-task-status：0 排队 / 1 生成中 / 2 成功 / 3 失败 / 4 已取消。 */
  status: number;
  videoUrl: string;
  coverUrl: string;
  error: string;
  modelKey: string;
  quality: string;
  aspectRatio: string;
  duration: number;
  /**
   * 卡片上的提示词（= 我们提交的那句原文）——**认领任务身份的唯一凭证**。
   * 线上把全文放在 `<h5 class="cv-task-prompt" title="…">` 的 title 属性里（内层正文被 CSS 截断），
   * 见 parseSixhomeTaskList。
   */
  prompt: string;
};

const CARD_SPLIT = /<div class="panel panel-default cv-task-card"/g;

function attr(block: string, name: string): string {
  const match = new RegExp(`${name}="([^"]*)"`).exec(block);
  return match ? match[1] : "";
}

function metaTag(block: string, icon: string): string {
  const match = new RegExp(`<span class="fa ${icon}"></span>([^<]*)`).exec(block);
  return match ? match[1].trim() : "";
}

/**
 * 解析线上列表页 HTML → 任务卡数组。**纯函数**（可单测）。
 * 结构（实测线上）：卡片带 data-task-id / data-task-status，成片 URL 在 onclick="playVideo('<url>', this)"。
 *
 * 提示词从 `<h5 class="cv-task-prompt" title="…">` 的 **title 属性**取（线上全文都在那儿，
 * 内层正文被 CSS 截断）——它是并发提交时认领自己那条任务的唯一凭证。
 */
export function parseSixhomeTaskList(html: string): SixhomeTaskCard[] {
  const cards: SixhomeTaskCard[] = [];
  const blocks = html.split(CARD_SPLIT).slice(1);
  for (const block of blocks) {
    const id = attr(block, "data-task-id");
    const status = Number(attr(block, "data-task-status"));
    const play = /playVideo\('([^']+)'/.exec(block);
    const cover = /<img[^>]+src="([^"]+)"/.exec(block);
    const error = /cv-status-badge--fail[\s\S]*?<div class="font-size-10">([\s\S]*?)<\/div>/.exec(block);
    const durationText = metaTag(block, "fa-clock-o");
    cards.push({
      id,
      status: Number.isFinite(status) ? status : 0,
      videoUrl: play ? play[1] : "",
      coverUrl: cover ? cover[1] : "",
      error: error ? error[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "",
      modelKey: metaTag(block, "fa-cube"),
      quality: metaTag(block, "fa-film"),
      aspectRatio: metaTag(block, "fa-arrows-alt"),
      duration: Number.parseInt(durationText, 10) || 0,
      prompt: extractSixhomeCardPrompt(block, "h5", "cv-task-prompt"),
    });
  }
  return cards;
}

/** 线上状态码 → DOPI 的状态词（runtime 的 statusMapping 据此归一）。 */
export const SIXHOME_STATUS_BY_CODE: Record<number, string> = {
  0: "queued",
  1: "running",
  2: "succeeded",
  3: "failed",
  4: "cancelled",
};

/** 取列表页里最大的任务 ID（没有则 0）。 */
export function maxSixhomeTaskId(cards: SixhomeTaskCard[]): number {
  let max = 0;
  for (const card of cards) {
    const id = Number(card.id);
    if (Number.isFinite(id) && id > max) max = id;
  }
  return max;
}

/** 列表页一次抓取的完整快照（诊断用：status / 是否掉线 / 解析到几张卡 / HTML 长度与片段）。 */
export type SixhomeListSnapshot = {
  status: number;
  finalUrl: string;
  loggedOut: boolean;
  htmlLength: number;
  cardCount: number;
  maxId: number;
  /** 第几页（线上 20 张/页）。 */
  page: number;
  /** HTML 前 1200 字符——判定「列表页到底是 HTML / JSON / 登录页 / 404」全靠它。 */
  snippet: string;
};

/** 拉一次列表页并解析（带快照；诊断信息与「掉线」判据同源，不再各抓一次）。 */
export async function fetchSixhomeTaskListSnapshot(page = 1): Promise<{
  snapshot: SixhomeListSnapshot;
  cards: SixhomeTaskCard[];
}> {
  // 线上列表页分页是 ?page=N（第 1 页就是不带参数）。
  const pathname = page > 1 ? `${SIXHOME_ENDPOINTS.taskList}?page=${page}` : SIXHOME_ENDPOINTS.taskList;
  const res = await sixhomeFetch(pathname, { method: "GET" });
  const text = res.bytes.toString("utf8");
  const cards = parseSixhomeTaskList(text);
  return {
    cards,
    snapshot: {
      status: res.status,
      finalUrl: res.finalUrl,
      loggedOut: looksLikeLoggedOut(res.status, res.finalUrl, text),
      htmlLength: text.length,
      cardCount: cards.length,
      maxId: maxSixhomeTaskId(cards),
      page,
      snippet: text.slice(0, 1200),
    },
  };
}

/**
 * 在卡片里挑出「比 beforeMax 更新」的那张。纯函数，可单测。
 *
 * 为什么单独拎出来：提交后「找不到新任务」是这条链路上唯一会说谎的地方——列表页若没渲染出卡片，
 * 或者新任务排在别的分页上，靠"id 更大"这一条判据就会误判成"没提交成功"。
 *
 * **认领顺序**（2026-11-01 真机事故后改）：并发提交时，光靠「id 更大」会领走别人的任务
 * （6 个节点绑错、3 条任务的图没人看）。所以先按**提示词**认领，只有一张都对不上时才回落最大 ID。
 * 传 sentPrompt 即启用新口径；不传就退化成老行为（纯最大 ID）。
 */
export function pickFreshSixhomeTask(
  cards: SixhomeTaskCard[],
  beforeMax: number,
  sentPrompt?: string | null,
): SixhomeTaskCard | null {
  return claimFreshSixhomeTask(cards, beforeMax, sentPrompt)?.card ?? null;
}

/**
 * 同 {@link pickFreshSixhomeTask}，但**带认领策略**（诊断用）：
 * "prompt" = 靠提示词认出来的；"fallback-max-id" = 提示词没认上、只能回落最大 ID。
 */
export function claimFreshSixhomeTask(
  cards: SixhomeTaskCard[],
  beforeMax: number,
  sentPrompt?: string | null,
): SixhomeClaimedCard<SixhomeTaskCard> | null {
  return claimFreshSixhomeCard(cards, beforeMax, sentPrompt);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 提交后轮询列表页等新任务出现的最长时间（线上列表页可能滞后于提交落库）。 */
const SIXHOME_NEW_TASK_WAIT_MS = 30_000;
const SIXHOME_NEW_TASK_POLL_MS = 1_500;

// ── 上传 ────────────────────────────────────────────────────────────────────

async function uploadBytes(
  endpoint: string,
  field: string,
  fileName: string,
  contentType: string,
  bytes: Buffer,
): Promise<{ fileId: number; payload: unknown }> {
  const { body, contentType: multipartType } = buildMultipartBody({}, [
    { field, fileName, contentType, bytes },
  ]);
  const res = await sixhomeFetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": multipartType,
      Referer: new URL(SIXHOME_ENDPOINTS.createPage, SIXHOME_BASE_URL).toString(),
    },
    body,
  });
  const text = res.bytes.toString("utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error("6home 上传返回了无法解析的内容，请稍后重试。");
  }
  const fileId =
    field === "imgfile" ? parseSixhomeImageUpload(payload).fileId : parseSixhomeAudioUpload(payload).fileId;
  return { fileId, payload };
}

/**
 * 上传前的文件准备钩子：决定真正发出去的字节/文件名/类型。
 *
 * 只把**文件大小**交给钩子，不预先读全量——大图时原图根本不必进 JS 内存（见 sixhomeImagePrep）。
 * 抛错 = **提交前**就拦下——否则上游会先建任务、先扣积分、再失败（超限就是这么烧积分的）。
 */
type PrepareUploadFile = (
  filePath: string,
  size: number,
  fileName: string,
) => { bytes: Buffer; fileName: string; contentType: string; compressed?: boolean };

/** 一个上传文件的现场（诊断用：发出去多大、压没压、服务器回了什么）。 */
export type SixhomeUploadedFile = {
  index: number;
  fileName: string;
  originalBytes: number;
  sentBytes: number;
  compressed: boolean;
  fileId: number;
  payload: unknown;
};

/** 把资产 URL 列表上传成 6home 的 fileId 列表（顺序即槽位顺序）。 */
async function uploadAssets(
  urls: string[],
  endpoint: string,
  field: string,
  projectId: string,
  tmpDir: string,
  fallbackContentType: string,
  prepare?: PrepareUploadFile,
): Promise<{ ids: number[]; files: SixhomeUploadedFile[] }> {
  const ids: number[] = [];
  const files: SixhomeUploadedFile[] = [];
  for (const url of urls) {
    const { filePath, temp } = await materializeAssetToPath(url, projectId, tmpDir);
    if (!filePath) continue;
    try {
      const size = sixhomeFileSize(filePath);
      if (!size) continue;
      const fileName = path.basename(filePath) || `${field}.bin`;
      const prepared = prepare
        ? prepare(filePath, size, fileName)
        : { bytes: readFileSync(filePath), fileName, contentType: fallbackContentType };
      const uploaded = await uploadBytes(endpoint, field, prepared.fileName, prepared.contentType, prepared.bytes);
      ids.push(uploaded.fileId);
      files.push({
        index: files.length,
        fileName: prepared.fileName,
        originalBytes: size,
        sentBytes: prepared.bytes.byteLength,
        compressed: prepared.compressed ?? false,
        fileId: uploaded.fileId,
        payload: uploaded.payload,
      });
    } finally {
      if (temp) {
        try {
          rmSync(filePath, { force: true });
        } catch {
          /* best-effort */
        }
      }
    }
  }
  return { ids, files };
}

/**
 * 参考图的上传前准备：超 10MB 就先压（等价官网网页端的「压缩中…」）。
 *
 * 压不进去就在**提交前**报错——绝不把超大图发上去让上游建了任务再失败（那会白烧积分）。
 *
 * 压图策略：**贴着 10MB 闸门保真**（画质从 q100 往下找第一个能过的）——用户要的是「10MB 之内
 * 尽量不损失」，不是「压到最小」。压缩产物**不落盘**（用户确认过：只想知道画质够不够）。
 */
const prepareReferenceImage: PrepareUploadFile = (filePath, size, fileName) => {
  const prepared = prepareSixhomeImageFile(filePath, { size });
  if (!prepared.fits) {
    throw new Error(
      `6home 的参考图「${fileName}」有 ${formatSixhomeFileSize(size)}，` +
        `超过 ${formatSixhomeFileSize(SIXHOME_FILE_MAX_BYTES)} 上限，自动压缩后仍压不进去。` +
        "请先缩小尺寸或另存为 JPG 再提交。",
    );
  }
  return {
    bytes: prepared.bytes,
    fileName: prepared.fileName,
    contentType: prepared.contentType,
    compressed: prepared.compressed,
  };
};

/**
 * 自定义音频的上传前准备：音频没法在本机重编码（不引新依赖），所以只做**提交前预检**。
 * 超限同样会被上游在创建任务时拒（先扣积分再失败），必须提前拦。
 */
const prepareReferenceAudio: PrepareUploadFile = (filePath, size, fileName) => {
  if (size > SIXHOME_FILE_MAX_BYTES) {
    throw new Error(
      `6home 的自定义音频「${fileName}」有 ${formatSixhomeFileSize(size)}，` +
        `超过 ${formatSixhomeFileSize(SIXHOME_FILE_MAX_BYTES)} 上限。` +
        "请先压短/压缩音频再提交（超限会在建任务时被拒，白烧积分）。",
    );
  }
  return { bytes: readFileSync(filePath), fileName, contentType: sixhomeAudioContentType(fileName), compressed: false };
};

// ── 提交 ────────────────────────────────────────────────────────────────────

function readParams(input: ProcessOperationInput): {
  prompt: string;
  params: JsonRecord;
  modelKey: string;
} {
  const request = (input.context.request as JsonRecord | undefined) ?? {};
  const params = (request.params as JsonRecord | undefined) ?? {};
  const modelCtx = (input.context.model as JsonRecord | undefined) ?? {};
  const modelKey =
    String(params.model ?? modelCtx.modelKey ?? "").trim() || "seedance-2.0-standard";
  return { prompt: String(request.prompt ?? ""), params, modelKey };
}

/** 读 6home 的 wire 参数（wire 键优先，回落 canonical 键——见 SIXHOME_WIRE_PARAM_SOURCE）。 */
function wireString(params: JsonRecord, wire: SixhomeWireParam): string {
  const value = readSixhomeWireParam(params, wire);
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

/** 读 6home 的 wire 开关（wire 键优先，回落 canonical 键）。 */
function wireBool(params: JsonRecord, wire: SixhomeWireParam, fallback: boolean): boolean {
  const value = readSixhomeWireParam(params, wire);
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const text = String(value).toLowerCase();
  return text === "true" || text === "1" || text === "on" || text === "yes";
}

/**
 * 取线上创建页的**真实表单字段**（登录态下）。
 *
 * 为什么必须读页面而不是手抄字段名：线上表单是服务端渲染出来的——hidden 字段（CSRF 之类）、
 * radio 的真实 name 与取值口径、select 的选中项，都是页面说了算。2026-10-31 真机提交被一个
 * 对不上的字段挡在门外（服务器回了一个 errors.css 错误页，任务没建、也没扣积分）。
 * 所以每次提交前读一次创建页，把真实字段抓下来再拼表单。
 *
 * 路径候选：主路径取不到就依次试；每个候选都得真的解析出字段才算数（拿不到就回落契约手写字段名）。
 */
const SIXHOME_CREATE_PAGE_CANDIDATES = [
  SIXHOME_ENDPOINTS.createPage,
  "/cretevideoTask/add",
  "/cretevideoTask/create",
  "/cretevideoTask",
];

export async function fetchSixhomeCreateFormFields(): Promise<{
  fields: SixhomeFormField[];
  url: string;
  htmlLength: number;
  sizeHints: string[];
}> {
  for (const candidate of SIXHOME_CREATE_PAGE_CANDIDATES) {
    const res = await sixhomeFetch(candidate, { method: "GET" });
    const text = res.bytes.toString("utf8");
    if (looksLikeLoggedOut(res.status, res.finalUrl, text)) continue;
    const fields = parseSixhomeCreateForm(text);
    if (!fields.length) continue;
    return { fields, url: res.finalUrl, htmlLength: text.length, sizeHints: extractSixhomeSizeHints(text) };
  }
  return { fields: [], url: "", htmlLength: 0, sizeHints: [] };
}

/**
 * 提交构建（纯 HTTP）。返回新建任务的 ID。
 *
 * 找新任务的三级降级（2026-10-31 真机提交失败后重做）：
 *   ① 提交响应里直接带任务号（JSON 的 taskId/id、跳详情页的 id=…）；
 *   ② 提交响应体本身就是列表页（form POST 302 跳过去）→ 从里面挑新卡；
 *   ③ 轮询列表页最多 30 秒，等一个比提交前更大的 ID 出现（列表页可能滞后于落库）。
 *
 * 三级都落空 → 抛错，并把**提交响应体 + 前后两次列表页快照**写进
 * <settingsRoot>/sixhome/last-run.json：下次不用再猜是「上游拒了提交」还是「列表页没解析到」。
 */
export async function submitSixhomeTask(input: ProcessOperationInput): Promise<string> {
  await ensureSixhomeSession();
  const { prompt, params, modelKey } = readParams(input);
  const diag: Record<string, unknown> = {
    mode: "http",
    modelKey,
    promptChars: prompt.length,
    promptHead: prompt.slice(0, 400),
  };

  const before = await fetchSixhomeTaskListSnapshot();
  diag.listBefore = before.snapshot;
  const beforeMax = before.snapshot.maxId;

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "oxlyc-sixhome-"));
  try {
    const imageUrls = Array.isArray(params.reference_image_urls)
      ? (params.reference_image_urls as unknown[]).map(String)
      : [];
    const audioUrls = Array.isArray(params.reference_audio_urls)
      ? (params.reference_audio_urls as unknown[]).map(String)
      : [];
    const referenceUpload = await uploadAssets(
      imageUrls,
      SIXHOME_ENDPOINTS.uploadImage,
      "imgfile",
      input.projectId,
      tmpDir,
      "image/png",
      prepareReferenceImage,
    );
    const audioUpload = await uploadAssets(
      audioUrls,
      SIXHOME_ENDPOINTS.uploadAudio,
      "file",
      input.projectId,
      tmpDir,
      "audio/mpeg",
      prepareReferenceAudio,
    );
    diag.referenceFileIds = referenceUpload.ids;
    diag.audioFileIds = audioUpload.ids;
    // 上传现场：发出去多大、压没压、服务器回了什么（排查「图传上去了但任务失败」全靠它）。
    diag.uploads = { images: referenceUpload.files, audio: audioUpload.files };
    if (!referenceUpload.ids.length) {
      throw new Error("6home 至少需要 1 张参考图，请先添加参考图或把参考图连进节点。");
    }
    const submit: SixhomeSubmitInput = {
      modelKey,
      quality: wireString(params, "quality"),
      aspectRatio: wireString(params, "aspectRatio"),
      duration: Number.parseInt(wireString(params, "duration"), 10) || 0,
      prompt,
      referenceFileIds: referenceUpload.ids,
      audioFileIds: audioUpload.ids,
      generateAudio: wireBool(params, "generateAudio", true),
      multiCamera: wireBool(params, "multiCamera", true),
      renderCount: Number.parseInt(wireString(params, "renderCount"), 10) || 1,
    };
    // 提交前把 @ 引用补齐 + 规范化（官网前端会自动插 chip；DOPI 侧偶尔会漏，漏了上游直接拒）。
    const rawPrompt = submit.prompt;
    const mentions = normalizeSixhomeMentions(rawPrompt, {
      images: referenceUpload.ids.length,
      audios: audioUpload.ids.length,
    });
    submit.prompt = mentions.prompt;
    diag.mentions = {
      existing: mentions.existing,
      added: mentions.added,
      promptBefore: rawPrompt.slice(0, 600),
      promptAfter: mentions.prompt.slice(0, 600),
    };
    diag.submitInput = { ...submit, prompt: submit.prompt.slice(0, 400) };
    const canonical = buildSixhomeSubmitForm(submit);
    // 表单以**线上创建页**为准（hidden / radio 的真实口径都在里面）；读不到页面才回落到契约手写字段名。
    const pageForm = await fetchSixhomeCreateFormFields();
    diag.createPage = {
      url: pageForm.url,
      htmlLength: pageForm.htmlLength,
      fieldCount: pageForm.fields.length,
      fields: pageForm.fields,
      // 线上原文的尺寸提示（参考图/音频各写多少 MB）：拿它跟生成侧的 10MB 闸对账。
      sizeHints: pageForm.sizeHints,
    };
    const form = pageForm.fields.length
      ? buildSixhomeSubmitFormFromPage(pageForm.fields, canonical)
      : canonical;
    diag.form = { ...form, prompt: (form.prompt ?? "").slice(0, 400) };
    // **真正发出去的那句提示词**——并发提交时认领自己那条任务的唯一凭证。
    // 取表单里的实际值（而不是 submit.prompt），因为表单字段名以线上页面为准，可能被改名。
    const sentPrompt = String(form.prompt ?? submit.prompt ?? "");
    const res = await sixhomeFetch(SIXHOME_ENDPOINTS.submit, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: new URL(SIXHOME_ENDPOINTS.createPage, SIXHOME_BASE_URL).toString(),
      },
      body: new URLSearchParams(form).toString(),
    });
    const text = res.bytes.toString("utf8");
    const resultPage = classifySixhomeResultPage(text);
    diag.submit = {
      status: res.status,
      finalUrl: res.finalUrl,
      contentType: res.contentType,
      bodyLength: text.length,
      outcome: resultPage.outcome,
      message: resultPage.message,
      body: text.slice(0, 60_000),
      visibleText: extractSixhomeVisibleText(text).slice(0, 3000),
    };
    if (res.status >= 400) {
      throw new Error(`6home 提交构建失败（HTTP ${res.status}）：${text.slice(0, 200)}`);
    }
    if (resultPage.outcome === "failure") {
      // 失败页：把上游的人话原因说出来（别再只报「没找到新任务」）。
      throw new Error(`6home 拒绝了这次提交：${resultPage.message || "（返回错误页，未带原因）"}`);
    }
    // ① 响应里直接带任务号。
    const idFromResponse = extractSixhomeTaskId(text);
    if (idFromResponse) {
      diag.taskId = idFromResponse;
      diag.taskIdSource = "submit-response";
      writeSixhomeDiagnostics(diag);
      return idFromResponse;
    }
    // ② 响应体本身就是列表页（form POST 302 跳过去）。
    const inline = claimFreshSixhomeTask(parseSixhomeTaskList(text), beforeMax, sentPrompt);
    if (inline) {
      diag.taskId = inline.card.id;
      diag.taskIdSource = "submit-response-list";
      diag.taskIdStrategy = inline.strategy;
      writeSixhomeDiagnostics(diag);
      return inline.card.id;
    }
    // ③ 轮询列表页等新任务出现。
    const deadline = Date.now() + SIXHOME_NEW_TASK_WAIT_MS;
    let last = before.snapshot;
    for (;;) {
      await sleep(SIXHOME_NEW_TASK_POLL_MS);
      const now = await fetchSixhomeTaskListSnapshot();
      last = now.snapshot;
      diag.listAfter = last;
      if (last.loggedOut) {
        throw new Error("6home 会话已失效，请重新登录 6home 账号后再提交。");
      }
      const fresh = claimFreshSixhomeTask(now.cards, beforeMax, sentPrompt);
      if (fresh) {
        diag.taskId = fresh.card.id;
        diag.taskIdSource = "task-list-poll";
        diag.taskIdStrategy = fresh.strategy;
        writeSixhomeDiagnostics(diag);
        return fresh.card.id;
      }
      if (Date.now() >= deadline) break;
    }
    throw new Error(
      `6home 提交后没有找到新任务（任务列表解析到 ${last.cardCount} 张卡，最大 ID ${last.maxId}）。` +
        "请到官网任务列表核对；若官网也没有，多半是上游拒了这次提交。",
    );
  } catch (error) {
    writeSixhomeDiagnostics({ ...diag, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** 找任务卡的结论。 */
export type SixhomeTaskLookup =
  /** 找到了：这张卡就是我们的任务。 */
  | { kind: "found"; card: SixhomeTaskCard; page: number }
  /** 会话正常，但翻遍了也没这张卡（列表页滞后 / 任务不在最近几页）。 */
  | { kind: "missing"; pagesScanned: number }
  /** 会话失效：拿到的是登录页，不是任务列表。 */
  | { kind: "logged-out" };

/** 线上列表页一页 20 张卡——任务多了老任务会滚到后面的页。 */
const SIXHOME_TASK_LIST_MAX_PAGES = 5;

/** 从第 page 页往后翻，找到目标任务卡就停。 */
async function scanSixhomePages(
  taskId: string,
  cards: SixhomeTaskCard[],
  page: number,
): Promise<SixhomeTaskLookup> {
  const hit = cards.find((card) => card.id === taskId);
  if (hit) return { kind: "found", card: hit, page };
  for (let next = page + 1; next <= SIXHOME_TASK_LIST_MAX_PAGES; next += 1) {
    const snapshot = await fetchSixhomeTaskListSnapshot(next);
    if (snapshot.snapshot.loggedOut) return { kind: "logged-out" };
    if (!snapshot.cards.length) break; // 没有更多页了
    const found = snapshot.cards.find((card) => card.id === taskId);
    if (found) return { kind: "found", card: found, page: next };
  }
  return { kind: "missing", pagesScanned: SIXHOME_TASK_LIST_MAX_PAGES };
}

/**
 * 在任务列表里找一张任务卡（轮询 / 重新拉取共用）。
 *
 * 两件以前没做、导致「片子出了却取不回来」的事：
 *
 * ① **会话自愈**。6home 的登录态是**会话 cookie**——cookie 库不落盘，App 一重启就没了。
 *    提交链路有 `ensureSixhomeSession()`（用本机存的账号密码自动续登），查询链路以前没有：
 *    重启后拉列表页拿到的是 7,935 字节的**登录页**，解析出 0 张卡 → 「找不到这张卡」。
 *    而「找不到」以前被直接说成 `running`（还在生成）→ 节点永远卡在「仍在生成 · 已超常规时长」，
 *    已经出了的片子永远取不回来（用户实测：关掉画布再打开就取不回，本地成片在，重新拉取也拉不回）。
 *    现在：拿到登录页 → 自动续登 → 重拉；续不上就**如实报「会话已失效」**，不再谎报还在生成。
 *
 * ② **翻页**。线上 20 张/页，任务多了老任务会滚到第 2 页；只查第 1 页会把「已经出片」误判成「还在生成」。
 */
export async function findSixhomeTaskCard(taskId: string): Promise<SixhomeTaskLookup> {
  const first = await fetchSixhomeTaskListSnapshot(1);
  if (first.snapshot.loggedOut) {
    // 续登（与提交链路同一套）：存了账号密码就自动登回来；没存 → 抛「会话已失效，请重新登录」。
    await ensureSixhomeSession();
    const retry = await fetchSixhomeTaskListSnapshot(1);
    if (retry.snapshot.loggedOut) return { kind: "logged-out" };
    return scanSixhomePages(taskId, retry.cards, 1);
  }
  return scanSixhomePages(taskId, first.cards, 1);
}

/** 轮询任务状态 → 归一成 runtime 认识的形状。 */
export async function querySixhomeTask(taskId: string): Promise<{
  submit_id: string;
  gen_status: string;
  fail_reason: string;
  queue_info: unknown;
  video_url: string[];
}> {
  const lookup = await findSixhomeTaskCard(taskId);
  if (lookup.kind === "logged-out") {
    throw new Error("6home 会话已失效，请重新登录 6home 账号后再拉取结果。");
  }
  const card = lookup.kind === "found" ? lookup.card : null;
  if (!card) {
    // 会话正常、翻了几页确实没有这张卡 → 如实说「还在生成」（不谎报失败，更不重发付费任务）。
    return {
      submit_id: taskId,
      gen_status: "running",
      fail_reason: "",
      queue_info: null,
      video_url: [],
    };
  }
  return {
    submit_id: taskId,
    gen_status: SIXHOME_STATUS_BY_CODE[card.status] ?? "running",
    fail_reason: card.error,
    queue_info: { status: card.status },
    video_url: card.videoUrl ? [card.videoUrl] : [],
  };
}

/** process transport 的 create 入口（走 processOperation 的 sixhome parser 分派）。 */
export async function startSixhomeOperation(input: ProcessOperationInput): Promise<{
  response: unknown;
  request: unknown;
}> {
  const taskId = await submitSixhomeTask(input);
  return {
    response: {
      submit_id: taskId,
      gen_status: "queued",
      fail_reason: "",
      queue_info: null,
      video_url: [],
    },
    request: { transport: "sixhome-http", task_id: taskId },
  };
}

/** process transport 的 query 入口。 */
export async function querySixhomeOperation(input: ProcessOperationInput): Promise<{
  response: unknown;
  request: unknown;
}> {
  const providerMeta = (input.context.providerMeta as JsonRecord | undefined) ?? {};
  const taskId = String(providerMeta.task_id ?? "");
  const response = await querySixhomeTask(taskId);
  // 落盘文件名 = 节点的文件名（查不到就不给 → 沿用厂商 URL 自带的名字）。
  const assetName = resolveSixhomeNodeFileName(input.projectId, sixhomeNodeIdFromContext(input.context), "video");
  return {
    response: { ...response, ...(assetName ? { asset_name: assetName } : {}) },
    request: { transport: "sixhome-http", task_id: taskId },
  };
}
