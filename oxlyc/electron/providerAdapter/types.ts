import type {
  AiSdkProviderKind,
  BillingModelKind,
  HttpOperation,
  ProfileKind,
} from "../catalog/types";

export type AdapterAuthType = "none" | "bearer" | "x-api-key" | "query";

export type AdapterSourceEvidence = {
  url: string;
  title?: string;
  evidence: string;
};

export type AdapterModeDraft = {
  taskKind: ProfileKind;
  create: HttpOperation;
  query?: HttpOperation;
  statusMapping?: Record<string, string[]>;
  /** request.params key that receives the local reference fixture during verification. */
  referenceParam?: string;
  referenceShape?: "single" | "array";
  testParams?: Record<string, unknown>;
  sourceUrls: string[];
};

export type AdapterModelDraft = {
  modelKey: string;
  labelZh: string;
  kind: BillingModelKind;
  /** Fixed images returned by one task; never a request count or repeated job count. */
  fixedOutputCount?: number;
  parameters?: Array<{
    key: string;
    label: string;
    type: "select" | "number" | "text" | "boolean";
    options?: Array<{ value: string; label: string }>;
    default?: string | number | boolean;
    min?: number;
    max?: number;
    step?: number;
    optional?: boolean;
    placeholder?: string;
    description?: string;
    allowCustom?: boolean;
    /** Omission is documented to let the provider choose a seed. */
    randomMode?: "omit";
  }>;
  modes: AdapterModeDraft[];
};

export type ProviderAdapterDraft = {
  provider: {
    baseUrl: string;
    authType: AdapterAuthType;
    authHeader?: string;
    authQueryParam?: string;
    providerKind?: AiSdkProviderKind;
  };
  sources: AdapterSourceEvidence[];
  models: AdapterModelDraft[];
};

export type ProviderAdapterCompileFailure = {
  modelKey: string;
  error: string;
};

export type ProviderAdapterCompilation = {
  draft: ProviderAdapterDraft;
  failures: ProviderAdapterCompileFailure[];
};

export type AdapterRunStage =
  | "queued"
  | "discovering_docs"
  | "compiling"
  | "testing"
  | "repairing"
  | "completed"
  | "partial"
  | "failed"
  | "needs_ai"
  | "stale";

export type AdapterModeState = "queued" | "testing" | "repairing" | "configured" | "verified" | "failed";

export type AdapterModeResult = {
  taskKind: ProfileKind;
  state: AdapterModeState;
  attempts: number;
  stage?: "docs" | "compile" | "localize_reference" | "create" | "poll" | "verify_asset" | "promote";
  error?: string;
  verifiedAt?: string;
  providerTaskId?: string;
  assetUrls?: string[];
};

export type AdapterModelResult = {
  modelKey: string;
  labelZh: string;
  kind: BillingModelKind;
  modes: AdapterModeResult[];
};

export type ProviderAdapterRun = {
  id: string;
  vendorKey: string;
  vendorName: string;
  connectionFingerprint: string;
  selectedModelKeys: string[];
  stage: AdapterRunStage;
  /** Paid compiler/generation calls require explicit opt-in. Absence never authorizes spend. */
  verifyGeneration?: boolean;
  currentModelKey?: string;
  repairAttempt: number;
  models: AdapterModelResult[];
  sourceUrls: string[];
  activeRevision?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export type ProviderAdapterRevision = {
  id: string;
  vendorKey: string;
  digest: string;
  draft: ProviderAdapterDraft;
  verifiedModes: Array<{ modelKey: string; taskKind: ProfileKind }>;
  configuredModes?: Array<{ modelKey: string; taskKind: ProfileKind }>;
  createdAt: string;
};

export type ProviderAdapterStoreState = {
  version: 1;
  runs: ProviderAdapterRun[];
  revisions: ProviderAdapterRevision[];
};

export type AdapterModelMeta = {
  state: "testing" | "configured" | "verified" | "partial" | "failed";
  runId: string;
  activeRevision?: string;
  configuredRevision?: string;
  modes: AdapterModeResult[];
  updatedAt: string;
};
