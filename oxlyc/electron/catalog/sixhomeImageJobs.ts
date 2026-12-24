// 6home **生图**任务链路：纯 HTTP 模式的上传 + 提交 + 列表页解析。
//
// 与视频链路（sixhomeJobs.ts）同款结构、不同端点：
//   1. 每张参考图 → POST /createimageTask/upload（multipart，**字段名 file**）→ fileId
//   2. POST /createimageTask/save（urlencoded，字段名抄自线上 #ciForm）
//   3. 轮询 GET /createimageTask/list，解析 .cv-card ci-card
//
// 提交成功是 **303 跳回列表页**（响应体为空），所以「刚建的那张任务」只能靠
// **提交前的最大任务号**做比较来认（响应体本身就是列表页 → 直接挑新卡；挑不到再轮询）。
//
// 失败语义与视频侧一致：**先建任务、先扣积分、再失败**是上游行为，我们只保证
// 「超限/压不进去」这类必然失败的请求在**提交前**就被拦下（上传前压图 + 预检）。

import { mkdtempSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { materializeAssetToPath } from "./dreaminaInputFiles";
import { resolveFfmpegPath } from "../export/ffmpegPath";
import { syncedSixhomeModel } from "./sixhomeModels";
import { ensureSixhomeSession, sixhomeFetch } from "./sixhomeSession";
import { uploadSixhomeFile, type SixhomeUploadAttempt } from "./sixhomeUpload";
import {
  SIXHOME_IMAGE_ENDPOINTS,
  SIXHOME_IMAGE_FILE_MAX_BYTES,
  SIXHOME_IMAGE_FORM_FIELDS,
  SIXHOME_IMAGE_REFERENCE_MAX,
  buildSixhomeImageSubmitForm,
  claimFreshSixhomeImageTask,
  maxSixhomeImageTaskId,
  parseSixhomeImageTaskList,
  readSixhomeImageWireParam,
  sixhomeImageSubmissionModel,
  type SixhomeImageModel,
  type SixhomeImageSubmitInput,
  type SixhomeImageTaskCard,
} from "./sixhomeImageContract";
import {
  SIXHOME_BASE_URL,
  buildSixhomeSubmitFormFromPage,
  extractSixhomeVisibleText,
  formatSixhomeFileSize,
  looksLikeLoggedOut,
  parseSixhomeCreateForm,
} from "./sixhomeContract";
import { prepareSixhomeImageFile, sixhomeFileSize } from "./sixhomeImagePrep";
import { resolveSixhomeNodeFileName, sixhomeNodeIdFromContext } from "./sixhomeNodeFileName";
import type { ProcessOperationInput } from "./processOperation";
import type { JsonRecord } from "../jsonUtils";
import { writeSixhomeImageDiagnostics } from "./sixhomeImageDiagnostics";

/** 列表页一次抓取的完整快照（诊断用）。 */
export type SixhomeImageListSnapshot = {
  status: number;
  finalUrl: string;
  loggedOut: boolean;
  htmlLength: number;
  cardCount: number;
  maxId: number;
  page: number;
  snippet: string;
};

/** 拉一次生图列表页并解析。 */
export async function fetchSixhomeImageListSnapshot(page = 1): Promise<{
  snapshot: SixhomeImageListSnapshot;
  cards: SixhomeImageTaskCard[];
}> {
  const pathname = page > 1 ? `${SIXHOME_IMAGE_ENDPOINTS.taskList}?page=${page}` : SIXHOME_IMAGE_ENDPOINTS.taskList;
  const res = await sixhomeFetch(pathname, { method: "GET" });
  const text = res.bytes.toString("utf8");
  const cards = parseSixhomeImageTaskList(text);
  return {
    cards,
    snapshot: {
      status: res.status,
      finalUrl: res.finalUrl,
      loggedOut: looksLikeLoggedOut(res.status, res.finalUrl, text),
      htmlLength: text.length,
      cardCount: cards.length,
      maxId: maxSixhomeImageTaskId(cards),
      page,
      snippet: text.slice(0, 1200),
    },
  };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 提交后等新任务出现的最长时间（线上列表页可能滞后于落库）。 */
const SIXHOME_IMAGE_NEW_TASK_WAIT_MS = 30_000;
const SIXHOME_IMAGE_NEW_TASK_POLL_MS = 1_500;

// ── 上传 ────────────────────────────────────────────────────────────────────

/**
 * 上传前的参考图准备：**只压到 20MB 闸门内**，不无条件降质。
 *
 * 与视频侧的区别：视频那道 10MB 闸在**建任务时**（超限 = 先扣积分再失败，必须提前压）；
 * 生图的上传是独立一步，传不上去就压根没有任务、不会扣积分，所以贴着闸门压即可。
 * 线上客户端那条「>1.5MB 压成 jpeg(2048px)」的规则是**上传提速**用的降质，我们不照抄。
 */
const prepareReferenceImage = (
  filePath: string,
  size: number,
  fileName: string,
): { bytes: Buffer; fileName: string; contentType: string; compressed?: boolean } => {
  const prepared = prepareSixhomeImageFile(filePath, { size, maxBytes: SIXHOME_IMAGE_FILE_MAX_BYTES });
  if (!prepared.fits) {
    throw new Error(
      `6home 的参考图「${fileName}」有 ${formatSixhomeFileSize(size)}，` +
        `超过 ${formatSixhomeFileSize(SIXHOME_IMAGE_FILE_MAX_BYTES)} 上限，自动压缩后仍压不进去。` +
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

async function whiteBlockingReference(source: string, tmpDir: string): Promise<string> {
  const binary = resolveFfmpegPath();
  if (!binary) throw new Error("找不到 FFmpeg，无法为前镜站位底图合成白底。");
  const output = path.join(mkdtempSync(path.join(tmpDir, "blocking-")), "white-base.png");
  // Composite straight alpha in RGB space. Hidden RGB under transparent pixels must not reach the edit service.
  const filter = "[0:v]split[foreground][background];[background]format=rgb24,lutrgb=r=255:g=255:b=255[white];" +
    "[white][foreground]overlay=format=rgb:alpha=straight,format=rgb24[out]";
  try {
    await promisify(execFile)(binary, ["-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
      "-f", "image2", "-pattern_type", "none", "-i", source, "-filter_complex", filter,
      "-map", "[out]", "-frames:v", "1", "-c:v", "png", output], { windowsHide: true, timeout: 60000 });
    return output;
  } catch {
    throw new Error("无法解码并合成前镜站位图的白底，请检查参考图后重试。");
  }
}

/** 把资产 URL 列表上传成 6home 的 fileId 列表（顺序即槽位顺序）。 */
async function uploadReferenceImages(
  urls: string[],
  projectId: string,
  tmpDir: string,
  whiteBase: boolean,
  attempts: SixhomeUploadAttempt[],
): Promise<{ ids: number[]; files: Array<{ fileName: string; originalBytes: number; sentBytes: number; compressed: boolean; fileId: number }> }> {
  const ids: number[] = [];
  const files: Array<{ fileName: string; originalBytes: number; sentBytes: number; compressed: boolean; fileId: number }> = [];
  for (const [index, url] of urls.entries()) {
    const { filePath, temp } = await materializeAssetToPath(url, projectId, tmpDir);
    if (!filePath) throw new Error("6home 无法读取参考图，请重新关联有效图片后再生成。");
    try {
      const size = sixhomeFileSize(filePath);
      if (!size) throw new Error("6home 参考图文件为空或不可读，请重新关联有效图片后再生成。");
      const fileName = path.basename(filePath) || "image.bin";
      const source = whiteBase ? await whiteBlockingReference(filePath, tmpDir) : filePath;
      const prepared = prepareReferenceImage(source, whiteBase ? sixhomeFileSize(source) : size, fileName);
      const uploaded = await uploadSixhomeFile("imageReference", index + 1, prepared, attempts);
      ids.push(uploaded.fileId);
      files.push({
        fileName: prepared.fileName,
        originalBytes: size,
        sentBytes: prepared.bytes.byteLength,
        compressed: prepared.compressed ?? false,
        fileId: uploaded.fileId,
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

// ── 提交 ────────────────────────────────────────────────────────────────────

function readParams(input: ProcessOperationInput): {
  prompt: string;
  params: JsonRecord;
  model: SixhomeImageModel;
} {
  const request = (input.context.request as JsonRecord | undefined) ?? {};
  const params = (request.params as JsonRecord | undefined) ?? {};
  const modelCtx = (input.context.model as JsonRecord | undefined) ?? {};
  const synced = syncedSixhomeModel(modelCtx.modelKey, modelCtx.meta);
  const model = sixhomeImageSubmissionModel(modelCtx.modelKey, params.model, synced?.kind === "image" ? synced : undefined);
  return { prompt: String(request.prompt ?? ""), params, model };
}

/** 读生图的 wire 参数（wire 键优先，回落 canonical 键）。 */
function wireString(params: JsonRecord, wire: "quality" | "aspectRatio" | "detailLevel" | "imageCount"): string {
  const value = readSixhomeImageWireParam(params, wire);
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

/**
 * 取线上创建页的**真实表单字段**（登录态下）。
 *
 * 与视频侧同一口径：线上表单是服务端渲染的，字段名以页面为准；读不到才回落到契约手写字段名。
 */
export async function fetchSixhomeImageCreateFormFields(): Promise<{
  fields: Array<{ name: string; type: string; value: string; options: string[] }>;
  url: string;
  htmlLength: number;
}> {
  const res = await sixhomeFetch(SIXHOME_IMAGE_ENDPOINTS.createPage, { method: "GET" });
  const text = res.bytes.toString("utf8");
  if (looksLikeLoggedOut(res.status, res.finalUrl, text)) return { fields: [], url: "", htmlLength: 0 };
  const fields = parseSixhomeCreateForm(text);
  return { fields, url: res.finalUrl, htmlLength: text.length };
}

/**
 * 提交生图任务（纯 HTTP）。返回新建任务的 ID。
 *
 * 找新任务的两级降级：
 *   ① 提交响应体本身就是列表页（303 跳过去的）→ 直接从里面挑新卡；
 *   ② 轮询列表页最多 30 秒，等一个比提交前更大的 ID 出现。
 *
 * 两级都落空 → 抛错，并把提交响应体 + 前后两次列表页快照写进诊断文件。
 */
export async function submitSixhomeImageTask(input: ProcessOperationInput): Promise<string> {
  const { prompt, params, model } = readParams(input);
  const request = input.context.request as JsonRecord | undefined;
  const edit = request?.kind === "image_edit";
  const referenceUrls = params.reference_image_urls ?? (edit ? params.reference_images : undefined);
  if (referenceUrls !== undefined && (!Array.isArray(referenceUrls) || referenceUrls.length > SIXHOME_IMAGE_REFERENCE_MAX ||
      !referenceUrls.every(url => typeof url === "string" && url.trim())))
    throw new Error("6home 每次最多接受 4 张有效参考图，请检查图片槽。");
  const imageUrls = (referenceUrls ?? []) as string[];
  if (edit && !imageUrls.length) throw new Error("6home 图生图缺少底图，尚未提交生成。");
  await ensureSixhomeSession();
  const uploadAttempts: SixhomeUploadAttempt[] = [];
  const diag: Record<string, unknown> = {
    mode: "http",
    kind: "image",
    uploadAttempts,
    modelKey: model.modelKey,
    promptChars: prompt.length,
    promptHead: prompt.slice(0, 400),
  };

  const before = await fetchSixhomeImageListSnapshot();
  diag.listBefore = before.snapshot;
  const beforeMax = before.snapshot.maxId;

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "oxlyc-sixhome-img-"));
  try {
    const whiteBase = edit && imageUrls.length === 1 && (request?.extras as JsonRecord | undefined)?.shotBlockingWhiteBase === true;
    const upload = await uploadReferenceImages(imageUrls, input.projectId, tmpDir, whiteBase, uploadAttempts);
    diag.referenceFileIds = upload.ids;
    diag.uploads = upload.files;

    const submit: SixhomeImageSubmitInput = {
      modelKey: model.modelKey,
      quality: wireString(params, "quality"),
      aspectRatio: wireString(params, "aspectRatio"),
      detailLevel: wireString(params, "detailLevel"),
      imageCount: Number.parseInt(wireString(params, "imageCount"), 10) || 1,
      prompt,
      referenceFileIds: upload.ids,
    };
    diag.submitInput = { ...submit, prompt: submit.prompt.slice(0, 400) };

    const canonical = buildSixhomeImageSubmitForm(submit, model);
    // 表单以**线上创建页**为准（服务端渲染的真实字段名）；读不到才回落契约手写字段名。
    const pageForm = await fetchSixhomeImageCreateFormFields();
    diag.createPage = { url: pageForm.url, htmlLength: pageForm.htmlLength, fieldCount: pageForm.fields.length };
    const form = pageForm.fields.length
      ? buildSixhomeSubmitFormFromPage(pageForm.fields, canonical)
      : canonical;
    if (form[SIXHOME_IMAGE_FORM_FIELDS.modelKey] !== model.modelKey)
      throw new Error(`6home 表单与所选生图模型「${model.modelKey}」不一致，请核对创建页后再提交。`);
    if (imageUrls.length && form[SIXHOME_IMAGE_FORM_FIELDS.referenceImages] !== JSON.stringify(upload.ids))
      throw new Error("6home 表单未保留已上传的参考图，尚未提交生成。");
    // 线上对**不支持细节等级**的模型会把那个下拉整个清空 → 提交时就不带这个字段。
    if (!model.detailLevels.length) delete form[SIXHOME_IMAGE_FORM_FIELDS.detailLevel];
    diag.form = { ...form, prompt: (form.prompt ?? "").slice(0, 400) };

    const res = await sixhomeFetch(SIXHOME_IMAGE_ENDPOINTS.submit, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: new URL(SIXHOME_IMAGE_ENDPOINTS.createPage, SIXHOME_BASE_URL).toString(),
      },
      body: new URLSearchParams(form).toString(),
    });
    const text = res.bytes.toString("utf8");
    diag.submit = {
      status: res.status,
      finalUrl: res.finalUrl,
      contentType: res.contentType,
      bodyLength: text.length,
      body: text.slice(0, 60_000),
      visibleText: extractSixhomeVisibleText(text).slice(0, 3000),
    };
    if (res.status >= 400) {
      throw new Error(`6home 提交生图失败（HTTP ${res.status}）：${text.slice(0, 200)}`);
    }
    // **真正发出去的那句提示词**——并发提交时认领自己那条任务的唯一凭证。
    const sentPrompt = String(form.prompt ?? submit.prompt ?? "");
    // ① 响应体本身就是列表页（303 跳过去）→ 直接挑新卡。
    const inline = claimFreshSixhomeImageTask(parseSixhomeImageTaskList(text), beforeMax, sentPrompt);
    if (inline) {
      diag.taskId = inline.card.id;
      diag.taskIdSource = "submit-response-list";
      diag.taskIdStrategy = inline.strategy;
      writeSixhomeImageDiagnostics(diag);
      return inline.card.id;
    }
    // ② 轮询列表页等新任务出现。
    const deadline = Date.now() + SIXHOME_IMAGE_NEW_TASK_WAIT_MS;
    let last = before.snapshot;
    for (;;) {
      await sleep(SIXHOME_IMAGE_NEW_TASK_POLL_MS);
      const now = await fetchSixhomeImageListSnapshot();
      last = now.snapshot;
      diag.listAfter = last;
      if (last.loggedOut) {
        throw new Error("6home 会话已失效，请重新登录 6home 账号后再提交。");
      }
      const fresh = claimFreshSixhomeImageTask(now.cards, beforeMax, sentPrompt);
      if (fresh) {
        diag.taskId = fresh.card.id;
        diag.taskIdSource = "task-list-poll";
        diag.taskIdStrategy = fresh.strategy;
        writeSixhomeImageDiagnostics(diag);
        return fresh.card.id;
      }
      if (Date.now() >= deadline) break;
    }
    throw new Error(
      `6home 提交生图后没有找到新任务（任务列表解析到 ${last.cardCount} 张卡，最大 ID ${last.maxId}）。` +
        "尚未确认本次任务编号，请先核对官网生图任务列表，以免重复提交。",
    );
  } catch (error) {
    writeSixhomeImageDiagnostics({ ...diag, error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** 找任务卡的结论。 */
export type SixhomeImageTaskLookup =
  | { kind: "found"; card: SixhomeImageTaskCard; page: number }
  | { kind: "missing"; pagesScanned: number }
  | { kind: "logged-out" };

/** 线上列表页一页 20 张卡——任务多了老任务会滚到后面的页。 */
const SIXHOME_IMAGE_TASK_LIST_MAX_PAGES = 5;

async function scanSixhomeImagePages(
  taskId: string,
  cards: SixhomeImageTaskCard[],
  page: number,
): Promise<SixhomeImageTaskLookup> {
  const hit = cards.find((card) => card.id === taskId);
  if (hit) return { kind: "found", card: hit, page };
  for (let next = page + 1; next <= SIXHOME_IMAGE_TASK_LIST_MAX_PAGES; next += 1) {
    const snapshot = await fetchSixhomeImageListSnapshot(next);
    if (snapshot.snapshot.loggedOut) return { kind: "logged-out" };
    if (!snapshot.cards.length) break;
    const found = snapshot.cards.find((card) => card.id === taskId);
    if (found) return { kind: "found", card: found, page: next };
  }
  return { kind: "missing", pagesScanned: SIXHOME_IMAGE_TASK_LIST_MAX_PAGES };
}

/** 在生图任务列表里找一张任务卡（轮询 / 重新拉取共用）。 */
export async function findSixhomeImageTaskCard(taskId: string): Promise<SixhomeImageTaskLookup> {
  const first = await fetchSixhomeImageListSnapshot(1);
  if (first.snapshot.loggedOut) {
    // 续登：cookie 是会话 cookie，App 重启就没了 → 用本机存的账号密码自动登回来。
    await ensureSixhomeSession();
    const retry = await fetchSixhomeImageListSnapshot(1);
    if (retry.snapshot.loggedOut) return { kind: "logged-out" };
    return scanSixhomeImagePages(taskId, retry.cards, 1);
  }
  return scanSixhomeImagePages(taskId, first.cards, 1);
}

/** 轮询生图任务状态 → 归一成 runtime 认识的形状。 */
export async function querySixhomeImageTask(taskId: string): Promise<{
  submit_id: string;
  gen_status: string;
  fail_reason: string;
  queue_info: unknown;
  image_url: string[];
}> {
  const lookup = await findSixhomeImageTaskCard(taskId);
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
      image_url: [],
    };
  }
  return {
    submit_id: taskId,
    gen_status: card.status,
    fail_reason: card.error,
    queue_info: { status: card.status, statusLabel: card.statusLabel, credits: card.credits },
    image_url: card.imageUrls,
  };
}

/** process transport 的 create 入口（走 processOperation 的 sixhome-image parser 分派）。 */
export async function startSixhomeImageOperation(input: ProcessOperationInput): Promise<{
  response: unknown;
  request: unknown;
}> {
  const taskId = await submitSixhomeImageTask(input);
  return {
    response: {
      submit_id: taskId,
      gen_status: "queued",
      fail_reason: "",
      queue_info: null,
      image_url: [],
    },
    request: { transport: "sixhome-http-image", task_id: taskId },
  };
}

/** process transport 的 query 入口。 */
export async function querySixhomeImageOperation(input: ProcessOperationInput): Promise<{
  response: unknown;
  request: unknown;
}> {
  const providerMeta = (input.context.providerMeta as JsonRecord | undefined) ?? {};
  const taskId = String(providerMeta.task_id ?? "");
  const response = await querySixhomeImageTask(taskId);
  // 落盘文件名 = 节点的文件名（查不到就不给 → 沿用厂商 URL 自带的名字）。
  const assetName = resolveSixhomeNodeFileName(input.projectId, sixhomeNodeIdFromContext(input.context), "image");
  return {
    response: { ...response, ...(assetName ? { asset_name: assetName } : {}) },
    request: { transport: "sixhome-http-image", task_id: taskId },
  };
}
