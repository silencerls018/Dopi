export const CODEX_AGENT_VENDOR_KEY = 'codex-agent';
export const CODEX_AGENT_FIXED_PORT = 49255;
export const CODEX_AGENT_VENDOR_SEED = {
  key: CODEX_AGENT_VENDOR_KEY, name: 'Codex（ChatGPT 登录额度）',
  baseUrl: `http://127.0.0.1:${CODEX_AGENT_FIXED_PORT}/v1`, authType: 'bearer' as const, authHeader: null, enabled: false,
};
export const CODEX_AGENT_CURATED_MODELS = [
  { modelKey: CODEX_AGENT_VENDOR_KEY, labelZh: 'Codex 文本（ChatGPT 登录额度）', kind: 'text' as const },
];
