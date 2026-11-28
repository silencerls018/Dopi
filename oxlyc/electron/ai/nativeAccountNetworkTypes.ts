export type NativeNetworkProvider = 'qoder' | 'workbuddy' | 'codex' | 'antigravity' | 'trae' | 'minimax' | 'doubaocli';
export type NativeAccountNetworkState = { followGlobalProxy: boolean };
export type NativeAccountNetworkBridge = {
  get: (provider: NativeNetworkProvider) => Promise<NativeAccountNetworkState>;
  set: (provider: NativeNetworkProvider, followGlobalProxy: boolean) => Promise<NativeAccountNetworkState>;
};
