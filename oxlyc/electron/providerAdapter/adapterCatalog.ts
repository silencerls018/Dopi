// Catalog storage boundary for adapter candidates and their last working revisions.
import {
  extractVendorExtraHeaders,
  mutateCatalog,
  prepareCatalogApiKey,
  normalizeProviderKind,
  readCatalog,
} from "../catalog/catalogStore";
import { decryptApiKeyRecord } from "../catalog/secrets";
import type { AiSdkProviderKind, BillingModelKind, Model, ProfileKind, Vendor } from "../catalog/types";
import { humanizeModelKey } from "../catalog/modelLabel";
import { adapterModelMetadataForPromotion } from "./modelMetadata";
import { cachedModelMetadata } from "./modelListMetadata";
import type { AdapterAuthType, ProviderAdapterDraft, ProviderAdapterRevision, ProviderAdapterRun } from "./types";

export type ProviderAdapterStartInput = {
  verifyGeneration?: boolean;
  vendorKey?: string;
  vendorName: string;
  baseUrl: string;
  apiKey: string;
  authType: AdapterAuthType;
  providerKind?: AiSdkProviderKind;
  authHeader?: string;
  authQueryParam?: string;
  headers?: Record<string, string>;
  models: Array<{ modelKey: string; labelZh?: string; kind: BillingModelKind }>;
};

export type LoadedConnection = {
  vendor: Vendor;
  models: Model[];
  apiKey: string;
  headers?: Record<string, string>;
};

export type ProviderAdapterCatalogPort = {
  stage(input: ProviderAdapterStartInput & { vendorKey: string; runId: string }): { vendor: Vendor; models: Model[] } | Promise<{ vendor: Vendor; models: Model[] }>;
  load(vendorKey: string, selectedModelKeys: readonly string[]): LoadedConnection | null;
  promote(input: {
    run: ProviderAdapterRun;
    draft: ProviderAdapterDraft;
    revision: ProviderAdapterRevision;
    verifiedModes: Array<{ modelKey: string; taskKind: ProfileKind }>;
    configuredModes?: Array<{ modelKey: string; taskKind: ProfileKind }>;
  }): void;
  fail(run: ProviderAdapterRun): void;
};

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export const defaultCatalog: ProviderAdapterCatalogPort = {
  async stage(input) {
    const prepared = await prepareCatalogApiKey(input.vendorKey, { apiKey: input.apiKey, enabled: true });
    const before = readCatalog();
    const existingVendor = before.vendors.find((vendor) => vendor.key === input.vendorKey);
    const cleanHeaders = Object.fromEntries(
      Object.entries(input.headers || {}).filter(([key, value]) => key.trim() && value.trim()),
    );
    return mutateCatalog((tx) => {
      const vendor = tx.upsertVendor({
        key: input.vendorKey,
        name: input.vendorName || existingVendor?.name || input.vendorKey,
        enabled: existingVendor?.enabled ?? false,
        baseUrlHint: input.baseUrl,
        authType: input.authType,
        authHeader: input.authHeader || null,
        authQueryParam: input.authQueryParam || null,
        providerKind: normalizeProviderKind(input.providerKind),
        meta: {
          ...asRecord(existingVendor?.meta),
          ...(Object.keys(cleanHeaders).length ? { extraHeaders: cleanHeaders } : {}),
        },
      });
      tx.upsertApiKey(prepared);
      const models = input.models.map((selected) => {
        const existing = before.models.find(
          (model) => model.vendorKey === input.vendorKey && model.modelKey === selected.modelKey,
        );
        return tx.upsertModel({
          vendorKey: input.vendorKey,
          modelKey: selected.modelKey,
          modelAlias: existing?.modelAlias || selected.modelKey,
          labelZh: selected.labelZh || existing?.labelZh || humanizeModelKey(selected.modelKey),
          kind: selected.kind,
          // Last-known-good remains executable; a brand-new candidate stays disabled until one mode passes.
          enabled: existing?.enabled ?? false,
          meta: {
            ...asRecord(existing?.meta),
            ...(cachedModelMetadata(input.baseUrl).find(item => item.id === selected.modelKey)
              ? { modelListMetadata: cachedModelMetadata(input.baseUrl).find(item => item.id === selected.modelKey) } : {}),
            adapter: {
              state: "testing",
              runId: input.runId,
              activeRevision: asRecord(asRecord(existing?.meta).adapter).activeRevision,
              configuredRevision: asRecord(asRecord(existing?.meta).adapter).configuredRevision,
              modes: [],
              updatedAt: new Date().toISOString(),
            },
          },
        });
      });
      return { vendor, models };
    });
  },

  load(vendorKey, selectedModelKeys) {
    const state = readCatalog();
    const vendor = state.vendors.find((item) => item.key === vendorKey);
    if (!vendor) return null;
    const apiKey = decryptApiKeyRecord(state.apiKeysByVendor[vendorKey]);
    if (vendor.authType !== "none" && !apiKey) return null;
    const selected = new Set(selectedModelKeys);
    const models = state.models.filter((model) => model.vendorKey === vendorKey && selected.has(model.modelKey));
    if (models.length !== selected.size) return null;
    return { vendor, models, apiKey, headers: extractVendorExtraHeaders(vendor) };
  },

  promote(input) {
    const before = readCatalog();
    const readyModes = [...input.verifiedModes, ...(input.configuredModes || [])];
    const verified = new Set(readyModes.map((item) => `${item.modelKey}\0${item.taskKind}`));
    mutateCatalog((tx) => {
      const existingVendor = before.vendors.find((vendor) => vendor.key === input.run.vendorKey);
      if (!existingVendor) throw new Error(`Provider disappeared before adapter promotion: ${input.run.vendorKey}`);
      tx.upsertVendor({ ...existingVendor, enabled: readyModes.length > 0 || existingVendor.enabled });
      for (const candidate of input.draft.models) {
        const existing = before.models.find(
          (model) => model.vendorKey === input.run.vendorKey && model.modelKey === candidate.modelKey,
        );
        if (!existing) continue;
        const modeResults = input.run.models.find((model) => model.modelKey === candidate.modelKey)?.modes || [];
        const verifiedForModel = modeResults.filter((mode) => mode.state === "verified" || mode.state === "configured");
        const oldMeta = asRecord(existing.meta);
        tx.upsertModel({
          ...existing,
          enabled: existing.enabled || verifiedForModel.length > 0,
          meta: adapterModelMetadataForPromotion({
            oldMeta,
            candidate,
            modeResults,
            runId: input.run.id,
            revisionId: input.revision.id,
            updatedAt: input.run.updatedAt,
          }),
        });
        for (const mode of candidate.modes) {
          if (!verified.has(`${candidate.modelKey}\0${mode.taskKind}`)) continue;
          // Text stays on the existing AI SDK path so streaming remains intact; providerKind is part of the staged vendor.
          if (candidate.kind === "text") continue;
          tx.upsertMapping({
            vendorKey: input.run.vendorKey,
            modelKey: candidate.modelKey,
            taskKind: mode.taskKind,
            name: `${candidate.labelZh} · ${mode.taskKind}`,
            enabled: true,
            create: mode.create,
            ...(mode.query ? { query: mode.query } : {}),
            ...(mode.statusMapping ? { statusMapping: mode.statusMapping } : {}),
          });
        }
      }
      const compiledModels = new Set(input.draft.models.map((model) => model.modelKey));
      for (const resultModel of input.run.models) {
        if (compiledModels.has(resultModel.modelKey)) continue;
        const existing = before.models.find(
          (model) => model.vendorKey === input.run.vendorKey && model.modelKey === resultModel.modelKey,
        );
        if (!existing) continue;
        const oldMeta = asRecord(existing.meta);
        tx.upsertModel({
          ...existing,
          meta: {
            ...oldMeta,
            adapter: {
              ...asRecord(oldMeta.adapter),
              state: "failed",
              runId: input.run.id,
              activeRevision: asRecord(oldMeta.adapter).activeRevision,
              modes: resultModel.modes,
              updatedAt: input.run.updatedAt,
            },
          },
        });
      }
    });
  },

  fail(run) {
    const before = readCatalog();
    mutateCatalog((tx) => {
      for (const resultModel of run.models) {
        const existing = before.models.find(
          (model) => model.vendorKey === run.vendorKey && model.modelKey === resultModel.modelKey,
        );
        if (!existing) continue;
        const oldMeta = asRecord(existing.meta);
        const oldAdapter = asRecord(oldMeta.adapter);
        tx.upsertModel({
          ...existing,
          meta: {
            ...oldMeta,
            adapter: {
              ...oldAdapter,
              state: "failed",
              runId: run.id,
              ...(typeof oldAdapter.activeRevision === "string"
                ? { activeRevision: oldAdapter.activeRevision }
                : {}),
              modes: resultModel.modes,
              updatedAt: run.updatedAt,
            },
          },
        });
      }
    });
  },
};
