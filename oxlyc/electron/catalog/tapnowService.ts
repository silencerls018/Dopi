import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { sourceText } from "../i18n/uiText";
import type { TapnowStatus } from "./tapnowContract";
import { clearModelCatalogVendorApiKey, mutateCatalog, prepareCatalogApiKey, readCatalog } from "./catalogStore";
import { tapnowAccount, tapnowTools, withTapnowReader, tapnowStorageError } from "./tapnowAuth";
import { TAPNOW_MAPPINGS, TAPNOW_VENDOR } from "./tapnowCatalog";
import { modelSummary, parseTapnowDetail, tapnowModelKey, type TapnowModel } from "./tapnowSchema";
import { tapnowPayload, tapnowRecord } from "./tapnowProtocol";

type Directory = { models: TapnowModel[]; balance?: string; toolCount: number; skipped: number };
let refreshing: { identity: string; result: Promise<TapnowStatus> } | undefined;
let snapshot: { identity: string; status: Partial<TapnowStatus> } | undefined;

export async function tapnowStatus(): Promise<TapnowStatus> {
  const { site, connected, pending, identity } = await tapnowAccount();
  if (!connected) return { site, connected, pending, error: tapnowStorageError() || undefined };
  const current = snapshot?.identity === identity ? snapshot.status : undefined;
  const modelCount =
    current?.modelCount ??
    readCatalog().models.filter(
      (m) =>
        m.vendorKey === "tapnow" &&
        tapnowRecord(m.meta).tapnowScope === identity &&
        tapnowRecord(m.meta).tapnowAvailable === true,
    ).length;
  return { site, connected, pending, modelCount, syncing: refreshing?.identity === identity, ...current };
}

export function clearTapnowDirectory() {
  snapshot = undefined;
  const catalog = readCatalog();
  if (
    catalog.apiKeysByVendor.tapnow &&
    catalog.vendors.some((v) => v.key === "tapnow" && v.baseUrlHint === TAPNOW_VENDOR.baseUrl)
  )
    clearModelCatalogVendorApiKey("tapnow");
}

export function checkTapnowVendor() {
  const vendor = readCatalog().vendors.find((v) => v.key === "tapnow");
  if (vendor && vendor.baseUrlHint !== TAPNOW_VENDOR.baseUrl)
    throw new Error("已存在名为 tapnow 的自定义供应商，请先修改其标识再连接 TapNow。");
}

/** Reuse a single MCP session and bound detail concurrency, even for large catalogs. */
export async function loadTapnowDirectory(identity: string, tools: Tool[]): Promise<Directory> {
  const inventory = new Map(tools.map((tool) => [tool.name, tool]));
  if (!["get_production_result", "estimate_generation_cost", "list_models"].every((name) => inventory.has(name)))
    throw new Error("TapNow 未开放所需的模型、估价或结果查询工具，请检查站点和账号权限。");
  const images = inventory.has("upload_image") || inventory.has("upload_media");
  return withTapnowReader(identity, async (call) => {
    const [listing, balance] = await Promise.all([
      call("list_models", {}).then(tapnowPayload),
      inventory.has("get_tapies_balance")
        ? call("get_tapies_balance", {})
            .then(tapnowPayload)
            .then((data) =>
              typeof data.spendable_tapies === "number" ? String(data.spendable_tapies) + " Tapies" : undefined,
            )
            .catch(() => undefined)
        : undefined,
    ]);
    if (!Array.isArray(listing.models) || !listing.models.length || listing.models.length > 500)
      throw new Error("无可用模型目录");
    const rows = listing.models.map(modelSummary);
    const models = new Map<string, TapnowModel>();
    let cursor = 0;
    async function worker() {
      while (cursor < rows.length) {
        const summary = rows[cursor++];
        if (!summary) continue;
        const properties = inventory.get("create_" + summary.kind)?.inputSchema.properties;
        if (!properties) continue;
        const result = tapnowPayload(await call("list_models", { model: summary.name }));
        const detail =
          Array.isArray(result.models) &&
          result.models.find((entry) => entry?.name === summary.name && entry.kind === summary.kind);
        const parsed = parseTapnowDetail(detail, properties, images);
        if (parsed) models.set(tapnowModelKey(parsed), parsed);
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    const ordered = rows.flatMap((row) =>
      row && models.has(tapnowModelKey(row)) ? [models.get(tapnowModelKey(row))!] : [],
    );
    return { models: ordered, balance, toolCount: tools.length, skipped: rows.length - ordered.length };
  });
}

export async function installTapnowDirectory(identity: string, rows: TapnowModel[]) {
  if (!rows.length) throw new Error("TapNow 没有返回兼容的模型，请稍后刷新。");
  const preparedKey = await prepareCatalogApiKey("tapnow", { apiKey: "tapnow-session:" + identity, enabled: true });
  if (!identity || (await tapnowAccount()).identity !== identity) throw new Error("TapNow 账号已切换，请重新刷新。");
  checkTapnowVendor();
  const catalog = readCatalog();
  const previous = new Map(catalog.models.filter((m) => m.vendorKey === "tapnow").map((m) => [m.modelKey, m]));
  mutateCatalog((tx) => {
    tx.upsertVendor({ ...TAPNOW_VENDOR, baseUrlHint: TAPNOW_VENDOR.baseUrl });
    for (const mapping of TAPNOW_MAPPINGS) tx.upsertMapping(mapping);
    for (const model of rows) {
      const modelKey = tapnowModelKey(model);
      const old = previous.get(modelKey),
        meta = tapnowRecord(old?.meta);
      const enabled = meta.tapnowAvailable === false ? meta.tapnowUserEnabled !== false : old?.enabled !== false;
      tx.upsertModel({
        vendorKey: "tapnow",
        modelKey,
        kind: model.kind,
        enabled,
        labelZh: "TapNow · " + model.name,
        meta: { tapnowModel: model, tapnowScope: identity, tapnowAvailable: true, tapnowUserEnabled: enabled },
      });
      previous.delete(modelKey);
    }
    for (const old of previous.values()) {
      const meta = tapnowRecord(old.meta);
      if (!meta.tapnowModel || meta.tapnowAvailable === false) continue;
      tx.upsertModel({
        ...old,
        enabled: false,
        meta: { ...meta, tapnowUserEnabled: old.enabled, tapnowAvailable: false },
      });
    }
    // The catalog only stores a local session marker, never OAuth tokens.
    tx.upsertApiKey(preparedKey);
  });
}

export async function syncTapnow(): Promise<TapnowStatus> {
  const { identity } = await tapnowAccount();
  if (!identity) return tapnowStatus();
  if (refreshing?.identity === identity) return refreshing.result;
  const result = (async () => {
    const tools = await tapnowTools(true);
    const { models, balance, toolCount, skipped } = await loadTapnowDirectory(identity, tools);
    await installTapnowDirectory(identity, models);
    snapshot = {
      identity,
      status: {
        balance,
        modelCount: models.length,
        toolCount,
        message: skipped ? sourceText("tapnowHiddenModels", { count: skipped }) : undefined,
      },
    };
    return { ...(await tapnowStatus()), syncing: false };
  })().finally(() => {
    if (refreshing?.result === result) refreshing = undefined;
  });
  refreshing = { identity, result };
  return result;
}
