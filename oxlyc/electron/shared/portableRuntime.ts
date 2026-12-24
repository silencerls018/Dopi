export type PortableRuntimeSource = 'github' | 'cnb';
export const DEFAULT_PORTABLE_RUNTIME_SOURCE: PortableRuntimeSource = 'cnb';
/** Baselines for repair. The current stable release comes from the verified source manifest. */
export const PORTABLE_RUNTIME_VERSIONS = { cnb: '1.0.8', github: '0.23.1' } as const;

export type PortableSourceFailure = {
  source: PortableRuntimeSource;
  resource: 'manifest' | 'archive';
  httpStatus: 403 | 404 | 410;
};

export type PortableRuntimeStatus = {
  enabled: boolean;
  bundled?: boolean;
  source?: PortableRuntimeSource;
  sourceFailure?: PortableSourceFailure;
  distribution?: 'portable' | 'official';
  phase: 'missing' | 'checking' | 'downloading' | 'verifying' | 'starting' | 'ready' | 'error';
  releaseId?: string;
  version?: string;
  bytes?: number;
  total?: number;
  percent?: number;
  error?: string;
  message?: string;
  details?: string;
  failedPhase?: string;
  occurredAt?: string;
};

export type PortableRuntimeBridge = {
  status(): Promise<PortableRuntimeStatus>;
  setSource(source: PortableRuntimeSource): Promise<PortableRuntimeStatus>;
  prepare(): Promise<{ ok: boolean; error?: string; details?: string }>;
  repair(): Promise<{ ok: boolean; error?: string; details?: string }>;
  onStatus(listener: (status: PortableRuntimeStatus) => void): () => void;
};
