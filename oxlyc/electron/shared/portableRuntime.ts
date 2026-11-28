export type PortableRuntimeSource = 'github' | 'cnb';

export type PortableRuntimeStatus = {
  enabled: boolean;
  source?: PortableRuntimeSource;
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
