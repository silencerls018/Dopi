import { createHash, randomUUID } from "node:crypto";
import type { TaskRequest } from "../runtime";
import type { GenerationCost } from "../shared/generationCost";
import { tapnowAccount, tapnowCall, tapnowTools } from "./tapnowAuth";
import { selectedTapnowModel } from "./tapnowSchema";
import { tapnowArguments } from "./tapnowArguments";
import { tapnowPayload, tapnowRecord, readTapnowQuote } from "./tapnowProtocol";
import { uploadTapnowReferences } from "./tapnowUpload";
import { findExecutableModel } from "./executableModel";
import { billingKindForTaskKind } from "./types";
import { templateContext } from "./profileHttpRequest";

type Input = ReturnType<typeof tapnowArguments>;
type Quote = {
  digest: string;
  nodeId: string;
  expires: number;
  uses: number;
  amount: number;
  uploaded?: { image_ids: string[]; project_id?: string };
};
const quotes = new Map<string, Quote>();
const grants = new Map<string, Quote>();
const maxAge = 120_000;
const expired = "TapNow 报价已过期或设置已变化，请重新估价。";
function prune() {
  const now = Date.now();
  for (const cache of [quotes, grants]) {
    for (const [key, value] of cache) if (value.expires < now) cache.delete(key);
    while (cache.size >= 256) cache.delete(cache.keys().next().value!);
  }
}

// Only a hash of the model, prompt, ordered references and owner stays in memory.
// The raw inputs and uploaded media IDs never enter a spend grant, project or trace.
function digest(identity: string, project: string, scene: string, node: string, input: Input) {
  return createHash("sha256")
    .update(JSON.stringify([identity, project, scene, node, input]))
    .digest("hex");
}

export async function tapnowPricePreview(
  request: TaskRequest,
  variants: number,
  sendInputs: boolean,
): Promise<GenerationCost> {
  const { identity } = await tapnowAccount();
  if (!identity) throw new Error("请先连接 TapNow。");
  const extra = tapnowRecord(request.extras);
  const modelKey = String(extra.modelKey || ""),
    nodeId = String(extra.nodeId || ""),
    projectId = String(extra.projectId || "");
  if (!projectId || !nodeId) throw new Error("请先打开项目。");
  const { model, vendor } = findExecutableModel("tapnow", modelKey, billingKindForTaskKind(request.kind));
  const meta = tapnowRecord(model.meta);
  const selected = selectedTapnowModel(modelKey, meta);
  if (
    vendor.baseUrlHint !== "local://tapnow" ||
    model.customCall?.script ||
    !selected ||
    model.kind !== selected.kind ||
    meta.tapnowScope !== identity ||
    !meta.tapnowAvailable
  )
    throw new Error("请刷新 TapNow 模型。");
  const params = tapnowRecord(tapnowRecord(templateContext(request, model, "").request).params);
  const input = tapnowArguments(selected, request.prompt, params);
  const count = input.refs.image.length;
  // Never send a draft, lyrics, or a reference on hover. Text length can affect audio pricing.
  const needsInputs = count > 0 || selected.kind === "audio";
  if (!sendInputs && needsInputs) return { state: "inputs", images: count };
  const tools = await tapnowTools();
  if (
    ![input.tool, "estimate_generation_cost", "get_production_result"].every((name) =>
      tools.some((t) => t.name === name),
    )
  )
    throw new Error("TapNow 暂不支持此模型估价。");
  const args = { ...input.args };
  if (!needsInputs) {
    args.prompt = "Preview";
    delete args.lyrics;
  }
  let uploaded: Quote["uploaded"];
  if (count) {
    const { image_ids, project_id } = await uploadTapnowReferences({ projectId, identity, tools, refs: input.refs });
    uploaded = { image_ids, ...(project_id && { project_id }) };
    Object.assign(args, uploaded);
  }
  // A single-call balance check cannot determine whether all requested runs fit.
  // If the optional balance query is absent, each submission is still checked separately.
  const [cost, balance] = await Promise.all([
    tapnowCall(
      "estimate_generation_cost",
      { tool: input.tool, arguments: args },
      { identity, signal: AbortSignal.timeout(15_000) },
    ).then(tapnowPayload),
    variants > 1 && tools.some((t) => t.name === "get_tapies_balance")
      ? tapnowCall("get_tapies_balance", {}, { identity, signal: AbortSignal.timeout(4000) })
          .then(tapnowPayload)
          .then((data) => data.spendable_tapies)
          .catch(() => undefined)
      : undefined,
  ]);
  if ((await tapnowAccount()).identity !== identity) throw new Error("TapNow 账号已切换，请重新估价。");
  const amount = cost.balance_covers === false ? cost.estimated_tapies : readTapnowQuote(cost);
  if (typeof amount !== "number" || !Number.isFinite(amount * variants) || amount < 0)
    throw new Error("TapNow 未提供有效报价。");
  const display = { state: "price" as const, amount: amount * variants, unit: "Tapies", variants };
  if (cost.balance_covers === false || (typeof balance === "number" && balance < display.amount))
    return { ...display, insufficient: true };
  prune();
  const ticket = randomUUID();
  quotes.set(ticket, {
    nodeId,
    digest: digest(identity, projectId, String(extra.sceneCanvasId || ""), nodeId, input),
    uploaded,
    amount,
    uses: variants,
    expires: Date.now() + maxAge,
  });
  return { ...display, ticket };
}

// Bound only at the existing spend-grant IPC. A draft or agent cannot pass a
// "confirmed" flag in request extras. Every variant consumes a separate grant.
export function bindTapnowPrice(ticket: string, grantId: string, nodes: string[]) {
  const quote = quotes.get(ticket);
  if (!quote || quote.expires <= Date.now() || nodes.length !== 1 || nodes[0] !== quote.nodeId || quote.uses <= 0)
    throw new Error(expired);
  if (!--quote.uses) quotes.delete(ticket);
  // Serial variants may wait behind a long video. Recheck the exact price on every submission.
  quote.expires = Date.now() + 30 * 60_000;
  grants.set(grantId, { ...quote });
}

export function takeTapnowPrice(
  grantId: string,
  identity: string,
  project: string,
  scene: string,
  nodeId: string,
  input: Input,
) {
  const quote = grants.get(grantId);
  if (!quote) return undefined;
  grants.delete(grantId);
  if (quote.expires <= Date.now() || quote.digest !== digest(identity, project, scene, nodeId, input))
    throw new Error(expired);
  return quote;
}
