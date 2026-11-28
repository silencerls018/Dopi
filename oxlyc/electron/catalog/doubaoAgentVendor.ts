export const DOUBAO_AGENT_VENDOR_KEY = 'doubao-agent';
export const DOUBAO_AGENT_FIXED_PORT = 49257;
export const DOUBAO_AGENT_VENDOR_SEED = { key: DOUBAO_AGENT_VENDOR_KEY, name: '豆包（客户端登录）',
  baseUrl: `http://127.0.0.1:${DOUBAO_AGENT_FIXED_PORT}/v1`, authType: 'bearer' as const, authHeader: null, enabled: false };
export const DOUBAO_AGENT_CURATED_MODELS = [{ modelKey: DOUBAO_AGENT_VENDOR_KEY, labelZh: '豆包文本（账号默认）', kind: 'text' as const }];
