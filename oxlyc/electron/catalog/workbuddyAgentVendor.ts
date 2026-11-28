export const WORKBUDDY_AGENT_FIXED_PORT = 49254;
export const WORKBUDDY_AGENT_VENDOR_KEY = 'workbuddy-agent';
export const WORKBUDDY_AGENT_BASE_URL = `http://127.0.0.1:${WORKBUDDY_AGENT_FIXED_PORT}/v1`;
export const WORKBUDDY_AGENT_VENDOR_SEED = {
  key: WORKBUDDY_AGENT_VENDOR_KEY, name: 'WorkBuddy（本机登录额度）',
  baseUrl: WORKBUDDY_AGENT_BASE_URL, authType: 'bearer' as const, authHeader: null, enabled: false,
};
export const WORKBUDDY_AGENT_CURATED_MODELS = [
  { modelKey: WORKBUDDY_AGENT_VENDOR_KEY, labelZh: 'WorkBuddy 文本（登录额度）', kind: 'text' as const },
];
