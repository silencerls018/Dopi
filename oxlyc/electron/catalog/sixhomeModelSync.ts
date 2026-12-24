import { mutateCatalog, readCatalog } from "./catalogStore";
import { SIXHOME_ARCHETYPE_ID } from "./sixhomeContract";
import { SIXHOME_IMAGE_ARCHETYPE_ID } from "./sixhomeImageContract";
import { readSixhomeModelControls } from "./sixhomeModelPage";
import { builtinSixhomeModel, normalizeSixhomeModel, syncedSixhomeModel, type SixhomeCatalogModel, type SixhomeKind } from "./sixhomeModels";
import { ensureSixhomeSession, sixhomeAccountRevision } from "./sixhomeSession";
import { sixhomeImageMappings, sixhomeVideoMapping, SIXHOME_VENDOR_SEED } from "./sixhomeVendor";

const kinds = ["video", "image"] as const;
const vendorKey = SIXHOME_VENDOR_SEED.key;

export function collectSixhomeModels(kind: SixhomeKind, rows: unknown[]) {
  const models = new Map<string, SixhomeCatalogModel>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const model = normalizeSixhomeModel(kind, row);
    if (!model || duplicates.has(model.modelKey)) continue;
    // 重复的隐藏键可能是页面尚未完成联动，不能把最后读到的参数套给另一个模型。
    if (models.has(model.modelKey)) {
      duplicates.add(model.modelKey);
      models.delete(model.modelKey);
    } else models.set(model.modelKey, model);
  }
  return { kind, models, skipped: rows.length - models.size };
}

async function refresh() {
  await ensureSixhomeSession();
  const revision = sixhomeAccountRevision();
  const pages = await Promise.all(kinds.map(async kind => {
    try {
      return collectSixhomeModels(kind, await readSixhomeModelControls(kind));
    } catch {
      return collectSixhomeModels(kind, []);
    }
  }));
  if (sixhomeAccountRevision() !== revision) throw new Error("6home 账号已更改，请重新同步。");
  if (pages.every(page => !page.models.size)) throw new Error("无法读取 6home 官网模型，已保留原列表。请检查登录状态和网络后重试。");
  const state = readCatalog();
  const existing = new Map(state.models.filter(row => row.vendorKey === vendorKey).map(row => [row.modelKey, row]));
  const result = { image: 0, video: 0, added: [] as string[], failed: [] as SixhomeKind[], skipped: 0 };

  mutateCatalog(tx => {
    for (const { kind, models, skipped } of pages) {
      if (!models.size) {
        result.failed.push(kind);
        continue;
      }
      result.skipped += skipped;
      let complete = !skipped;
      for (const model of [...models.values()].reverse()) {
        const { modelKey, name } = model;
        const previous = existing.get(modelKey);
        if ((previous && previous.kind !== kind) || pages.some(page => page.kind !== kind && page.models.has(modelKey))) {
          result.skipped++;
          complete = false;
          continue;
        }
        const meta = (previous?.meta ?? {}) as Record<string, unknown>;
        const oldName = syncedSixhomeModel(modelKey, meta)?.name ?? builtinSixhomeModel(kind, modelKey)?.name;
        const labelZh = previous?.labelZh && previous.labelZh !== oldName ? previous.labelZh : name;
        const enabled = meta.sixhomeAvailable === false ? meta.sixhomeUserEnabled !== false : previous?.enabled ?? true;
        tx.upsertModel({
          vendorKey, modelKey, labelZh, kind, enabled,
          meta: {
            ...meta, archetypeId: kind === "image" ? SIXHOME_IMAGE_ARCHETYPE_ID : SIXHOME_ARCHETYPE_ID,
            canonicalModelId: "sixhome/" + modelKey, sixhomeModel: model, sixhomeAvailable: true, sixhomeUserEnabled: enabled,
          },
        });
        const mappings = model.kind === "image" ? sixhomeImageMappings(model) : [sixhomeVideoMapping(model)];
        for (const entry of mappings) {
          if (!state.mappings.some(item => item.id === entry.id ||
            (item.vendorKey === vendorKey && item.modelKey === modelKey && item.taskKind === entry.taskKind))) tx.upsertMapping(entry);
        }
        if (!previous || meta.sixhomeAvailable === false) result.added.unshift(name);
        result[kind]++;
      }

      // 仅完整读取到该类别时隐藏已下架项。保留原行、用户开关以及任何手工添加的模型。
      if (!complete) continue;
      for (const [key, old] of existing) {
        if (old.kind !== kind || models.has(key)) continue;
        const meta = (old.meta ?? {}) as Record<string, unknown>;
        if (meta.sixhomeAvailable === false || (!meta.sixhomeModel && !builtinSixhomeModel(kind, key))) continue;
        tx.upsertModel({ vendorKey, modelKey: key, enabled: false,
          meta: { ...meta, sixhomeAvailable: false, sixhomeUserEnabled: old.enabled } });
      }
    }
    if (!result.image && !result.video) throw new Error("6home 模型标识冲突，已保留原列表。");
  });
  return result;
}

let pending: { revision: number; result: ReturnType<typeof refresh> } | undefined;
export function syncSixhomeModels() {
  const revision = sixhomeAccountRevision();
  if (pending?.revision === revision) return pending.result;
  const result = refresh().finally(() => {
    if (pending?.result === result) pending = undefined;
  });
  pending = { revision, result };
  return result;
}
