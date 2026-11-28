export const ANTIGRAVITY_AGENT_VENDOR_KEY = 'antigravity-agent';
// 49152..49202 是 oxlyc MCP 的端口活动区，49253/49254/49255 已被 Qoder/WorkBuddy/Codex 占用。
export const ANTIGRAVITY_AGENT_FIXED_PORT = 49256;
export const ANTIGRAVITY_AGENT_BASE_URL = `http://127.0.0.1:${ANTIGRAVITY_AGENT_FIXED_PORT}/v1`;
export const ANTIGRAVITY_AGENT_VENDOR_SEED = {
  key: ANTIGRAVITY_AGENT_VENDOR_KEY, name: 'Antigravity（本机登录额度）',
  baseUrl: ANTIGRAVITY_AGENT_BASE_URL, authType: 'bearer' as const, authHeader: null, enabled: false,
};
export const ANTIGRAVITY_AGENT_CURATED_MODELS = [
  { modelKey: ANTIGRAVITY_AGENT_VENDOR_KEY, labelZh: 'Antigravity 文本（登录额度）', kind: 'text' as const },
];
