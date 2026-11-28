// Qoder 本机文本后端的 catalog 种子（默认关，由设置页那个开关「只翻 enabled」）。
//
// baseUrlHint 直接写死固定端口的地址：端口固定是这整个后端的前提（profile 的 base_url 会
// 落盘指向它，见 chatServer 头注释），所以种子期就能给出**正确**地址，不需要「先占位、
// 启动后再改写」——那正是会留下失效配置的写法。
import { QODER_AGENT_FIXED_PORT, QODER_AGENT_VENDOR_KEY } from "../ai/qoderAgent/chatServer";
import { QODER_AGENT_MODEL_KEY } from "../ai/qoderAgent/workerLaunch";

export const QODER_AGENT_BASE_URL = `http://127.0.0.1:${String(QODER_AGENT_FIXED_PORT)}/v1`;

export const QODER_AGENT_VENDOR_SEED = {
  key: QODER_AGENT_VENDOR_KEY,
  name: "Qoder 本机文本（登录额度）",
  baseUrl: QODER_AGENT_BASE_URL,
  // 必须是 bearer，不能是 none：authType:'none' 会让 requestPipeline 的 authHeaders() 直接
  // 返回 {}（electron/ai/requestPipeline.ts），本地 token 就永远发不出去，端点只能 401。
  // 「用户免 Key」不靠 authType 表达，而靠 service 在开启时自己把 token 写进 catalog。
  authType: "bearer" as const,
  authHeader: null,
  enabled: false, // 默认关：本机 CLI 登录态 + 用户在设置里显式开启，避免凭空抢默认文本 API
} as const;

/** 只有一个文本模型：无头 Qoder 用它自己的模型选择，oxlyc 侧不再造一层模型清单。 */
export const QODER_AGENT_CURATED_MODELS = [
  { modelKey: QODER_AGENT_MODEL_KEY, labelZh: "Qoder 文本（登录额度）", kind: "text" as const },
];
