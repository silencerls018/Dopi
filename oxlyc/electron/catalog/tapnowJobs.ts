import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { dialog } from "electron";
import { desktopT } from "../i18n";
import { getSettingsRoot } from "../settings/settingsRoot";
import { writeJsonFileAtomic } from "../jsonFile";
import { hardenedFetch } from "../hardenedFetch";
import { extensionFromMime } from "../assets/assetPaths";
import { sniffMediaContentType } from "../assets/sniffMediaContentType";
import type { ProcessOperationInput } from "./processOperation";
import { tapnowAccount, tapnowCall, tapnowTools } from "./tapnowAuth";
import { tapnowArguments } from "./tapnowArguments";
import { takeTapnowPrice } from "./tapnowPricePreview";
import {
  tapnowRecord,
  tapnowPayload,
  readTapnowTicket,
  readTapnowProgress,
  readTapnowQuote,
  type TapnowTicket,
} from "./tapnowProtocol";
import { selectedTapnowModel, type TapnowModel } from "./tapnowSchema";
import { uploadTapnowReferences } from "./tapnowUpload";

type Job = {
  id: string;
  projectId: string;
  scope: string;
  modelKey: string;
  kind: TapnowModel["kind"];
  ticket?: TapnowTicket;
  status: "submitting" | "queued" | "running" | "succeeded" | "failed";
  outputs: string[];
  imported: Record<string, string>;
  error: string;
};
function jobPath(id: string) {
  if (!/^tapnow-[a-f0-9-]{36}$/.test(id)) throw new Error("TapNow 本地任务编号无效。");
  return path.join(getSettingsRoot(), "tapnow-jobs", id + ".json");
}
const save = (job: Job) => writeJsonFileAtomic(jobPath(job.id), job);
const response = (job: Job) => ({
  response: { submit_id: job.id, gen_status: job.status, outputs: job.outputs, fail_reason: job.error },
  request: { model: job.modelKey },
});
async function assertAccount(scope: string) {
  if (!scope || (await tapnowAccount()).identity !== scope) throw new Error("TapNow 连接已变更，请检查原账号的官方画布。");
}

async function confirm(message: string, detail: string, button: string) {
  const answer = await dialog.showMessageBox({
    title: "TapNow",
    type: "question",
    message,
    detail,
    buttons: [desktopT("common.cancel"), button],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (answer.response !== 1) throw new Error("已取消，未提交 TapNow 生成。");
}

async function create(input: ProcessOperationInput) {
  const { projectId, context } = input;
  const model = tapnowRecord(context.model),
    meta = tapnowRecord(model.meta),
    request = tapnowRecord(context.request);
  const modelKey = String(model.modelKey || "");
  const selected = selectedTapnowModel(modelKey, meta);
  const { identity } = await tapnowAccount();
  if (
    !identity ||
    !selected ||
    model.vendorKey !== "tapnow" ||
    selected.kind !== model.kind ||
    identity !== meta.tapnowScope ||
    !meta.tapnowAvailable
  )
    throw new Error("当前账号与 TapNow 模型不匹配，请重新连接并刷新模型。");
  const generation = tapnowArguments(selected, String(request.prompt || ""), tapnowRecord(request.params));
  const { tool, args, refs } = generation;
  const extras = tapnowRecord(request.extras);
  const reviewed = takeTapnowPrice(
    String(extras.grantId || ""), identity, projectId, String(extras.sceneCanvasId || ""), String(extras.nodeId || ""), generation,
  );
  const tools = await tapnowTools();
  if (![tool, "estimate_generation_cost", "get_production_result"].every((name) => tools.some((t) => t.name === name)))
    throw new Error("TapNow 当前连接缺少生成或估价工具，请刷新模型。");
  await assertAccount(identity);
  if (reviewed?.uploaded) {
    Object.assign(args, reviewed.uploaded);
  } else if (refs.image.length) {
    await confirm(
      desktopT("tapnow.upload", { count: refs.image.length }),
      desktopT("tapnow.uploadDetail"),
      desktopT("tapnow.uploadRun"),
    );
    const uploaded = await uploadTapnowReferences({ projectId, identity, tools, refs });
    args.image_ids = uploaded.image_ids;
    if (uploaded.project_id) args.project_id = uploaded.project_id;
  }
  const estimate = tapnowPayload(await tapnowCall("estimate_generation_cost", { tool, arguments: args }, { identity }));
  const price = readTapnowQuote(estimate);
  await assertAccount(identity);
  if (reviewed) {
    if (price > reviewed.amount)
      throw new Error(`TapNow 报价已升至 ${price} Tapies，本次未提交，请重新估价。`);
  } else {
    // Assistant, batch and recovery actions do not have a visible generate button.
    const summary = ["mode", "count", "duration", "resolution", "aspect_ratio", "quality"]
      .flatMap((k) =>
        args[k] === undefined ? [] : [k === "duration" ? args[k] + "s" : k === "count" ? "×" + args[k] : String(args[k])],
      )
      .join(" · ");
    await confirm(
      desktopT("tapnow.confirm", { model: selected.name, amount: price }),
      [summary, String(args.prompt).slice(0, 200), desktopT("tapnow.detail")].filter(Boolean).join("\n\n"),
      desktopT("tapnow.run"),
    );
  }
  await assertAccount(identity);
  const job: Job = {
    id: "tapnow-" + randomUUID(),
    projectId,
    scope: identity,
    modelKey,
    kind: selected.kind,
    status: "submitting",
    outputs: [],
    imported: {},
    error: "",
  };
  save(job);
  // Only this call can spend Tapies. A dropped response must never replay the submission.
  try {
    const created = tapnowPayload(await tapnowCall(tool, args, { identity }));
    job.ticket = readTapnowTicket(created);
    job.status = "queued";
  } catch (e) {
    job.status = "failed";
    job.error = (e instanceof Error ? e.message : "TapNow 提交结果未知。") + " 请先在 TapNow 画布核对，避免重复生成。";
  }
  save(job);
  return response(job);
}

function resultMime(bytes: Buffer, kind: string) {
  const head = bytes.subarray(0, 128);
  if (kind === "audio") {
    if (head.toString("ascii", 0, 3) === "ID3" || (head[0] === 255 && (head[1] & 224) === 224)) return "audio/mpeg";
    if (head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
    if (head.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
    if (head.toString("ascii", 0, 4) === "fLaC") return "audio/flac";
    if (head.toString("ascii", 4, 8) === "ftyp") return "audio/mp4";
  }
  const mime = sniffMediaContentType(head);
  if (!mime?.startsWith(kind + "/") || mime === "image/svg+xml")
    throw new Error("TapNow 返回的文件类型不符，未写入项目。");
  return mime;
}

async function poll(job: Job, input: ProcessOperationInput) {
  if (job.status === "succeeded" || job.status === "failed") return response(job);
  if (!job.ticket) throw new Error("提交状态未知，请检查 TapNow 画布，不要重复生成。");
  const ticket = readTapnowTicket(job.ticket);
  const data = tapnowPayload(
    await tapnowCall("get_production_result", { ...ticket, wait_seconds: 5 }, { identity: job.scope }),
  );
  const { pending, outputs, errors } = readTapnowProgress(data, ticket, job.kind);
  await assertAccount(job.scope);
  if (pending) {
    job.status = "running";
    return response(job);
  }
  for (const [i, url] of outputs.entries()) {
    // The outputs are ordered by ticket, then by candidate. Signed URLs can rotate on retry.
    const key = String(i);
    if (job.imported[key]) continue;
    let bytes: Buffer;
    try {
      const fetched = await hardenedFetch(url, {
        timeoutMs: 180000,
        maxBytes: 512 * 1024 * 1024,
        allowContentTypes: [job.kind + "/", "application/octet-stream"],
      });
      bytes = fetched.bytes;
    } catch {
      throw new Error("TapNow 成品下载失败。请重新查询原任务或打开 TapNow 画布，无需再次生成。");
    }
    const mime = resultMime(bytes, job.kind);
    const ext = extensionFromMime(mime, job.kind === "image" ? "png" : job.kind === "video" ? "mp4" : "mp3");
    await assertAccount(job.scope);
    const asset = input.writeAsset(job.projectId, bytes, job.id + "-" + i + "." + ext, mime, {
      kind: "generated",
      provider: "tapnow",
      tapnowProjectId: ticket.project_id,
      tapnowNodeIds: ticket.node_ids,
    }) as { data?: { url?: string } };
    if (!asset?.data?.url) throw new Error("TapNow 成品未能保存到当前项目，请检查项目位置后重新查询。");
    job.imported[key] = asset.data.url;
    job.outputs.push(asset.data.url);
    save(job);
  }
  job.status = job.outputs.length ? "succeeded" : "failed";
  job.error = errors[0] || (job.outputs.length ? "" : "TapNow 没有返回可导入的成品。");
  save(job);
  return response(job);
}

const queries = new Map<string, Promise<ReturnType<typeof response>>>();
export async function executeTapnowOperation(input: ProcessOperationInput) {
  if (!input.projectId) throw new Error("请先打开 DOPI 项目再使用 TapNow。");
  if (input.process.args[0] === "create") return create(input);
  if (input.process.args[0] !== "query") throw new Error("TapNow 操作类型无效。");
  const id = String(tapnowRecord(input.context.providerMeta).task_id || "");
  const job = JSON.parse(fs.readFileSync(jobPath(id), "utf8")) as Job;
  if (job.id !== id || job.projectId !== input.projectId) throw new Error("TapNow 任务不属于当前项目。");
  await assertAccount(job.scope);
  if (!queries.has(id))
    queries.set(
      id,
      poll(job, input).finally(() => queries.delete(id)),
    );
  return queries.get(id)!;
}
