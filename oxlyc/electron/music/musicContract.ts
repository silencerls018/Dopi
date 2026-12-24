import type { NativeCanvasAgent } from '../shared/nativeCanvas';
export type MusicExecution = { mode: 'hermes' } | { mode: 'native'; agent: NativeCanvasAgent; model?: string; reasoningEffort?: string };
export type MusicSettings = {
  analysisExecution?: MusicExecution;
  analysisApiMode: "general" | "catalog" | "custom";
  analysisSource?: { vendorKey: string; modelKey: string; nativeModel?: string };
  analysisApiType: "openai-compatible" | "anthropic" | "openai-responses";
  analysisBaseUrl: string;
  analysisModel: string;
  musicModel: string;
};
/** Omit a secret to retain it; an explicit empty string removes it. Never echoed back. */
export type MusicSettingsUpdate = MusicSettings & {
  analysisApiKey?: string;
  elevenLabsApiKey?: string;
  freesoundApiKey?: string;
};
export type MusicTarget = { projectId: string; canvasId: string; canvasName: string; categoryId: string; colorScheme?: "light" | "dark" };
export type MusicImport = {
  id: string;
  filePath: string;
  title: string;
  license?: string;
  sourceUrl?: string;
  target?: MusicTarget;
};
export type MusicDelivery = {
  id: string;
  target: MusicTarget;
  asset: { id: string; name: string; data: { url: string; relativePath: string } };
  license?: string;
  sourceUrl?: string;
};
export type MusicSettingsView = {
  settings: MusicSettings;
  generalApi: { model: string; baseUrl: string } | null;
  hasAnalysisApiKey: boolean;
  hasElevenLabsApiKey: boolean;
  hasFreesoundApiKey: boolean;
  legacyExternalCredentials: boolean;
  musicModels?: { value: string; label: string }[];
  catalogConnected?: boolean;
  musicConnection?: "api" | "cli";
  catalogMessage?: string;
  analysisSources?: MusicAnalysisSource[];
  analysisLabel?: string;
  analysisStatus?: string;
};
export type MusicAnalysisSource = {
  id: string; label: string; kind: 'client' | 'api'; available: boolean; message: string;
  models: { value: string; label: string }[];
  modelKey?: string; currentModel?: string;
};
