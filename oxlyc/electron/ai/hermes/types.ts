export type HermesHealth = {
  status: string;
  platform: string;
  version?: string;
};

export type HermesCapabilities = {
  object: string;
  platform: string;
  model?: string;
  auth: {
    type?: string;
    required?: boolean;
  };
  runtime: {
    mode?: string;
    tool_execution?: string;
    split_runtime?: boolean;
  };
  features: Record<string, unknown>;
  endpoints: Record<string, { method?: string; path?: string }>;
};

export type HermesCompatibility = {
  compatible: boolean;
  issues: string[];
};

export type HermesProbeResult = {
  health: HermesHealth;
  capabilities: HermesCapabilities;
  toolsets: HermesToolset[];
  compatibility: HermesCompatibility;
};

export type HermesToolset = {
  name: string;
  enabled: boolean;
  tools: string[];
};

export type HermesRunToolMode = "disabled" | "native" | "oxlyc";

export type HermesUserContent = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

export type HermesRunRequest = {
  input: string | Array<{ role: 'user'; content: HermesUserContent[] }>;
  instructions?: string;
  sessionId: string;
  sessionKey: string;
  model?: string;
  provider?: string;
  apiType?: 'openai-responses';
  reasoningEffort?: string;
  baseUrl?: string;
  apiKey?: string;
  /** oxlyc project context; folded into standard instructions by the caller, never sent as a private Hermes field. */
  workingDirectory?: string;
  /** oxlyc-side project metadata retained for routing and compatibility with existing callers. */
  kanbanBoard?: string;
  kanbanBoardName?: string;
  projectId?: string;
  /** App-authored immutable input; persisted locally, never sent as a private Runs field. */
  crewInput?: { requestId: string; label: string; text: string; scope: 'page' | 'script' };
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  /**
   * oxlyc 的界面路由意图。不会作为私有字段发给 Hermes；实际工具权限完全由
   * 官方 Profile 的 platform_toolsets 与 MCP 配置决定。
   */
  toolMode?: HermesRunToolMode;
};

export type HermesRunStart = {
  runId: string;
  status: string;
};

export type HermesFeatureSupport = {
  sessionContinuity: boolean;
  runSteer: boolean;
  toolProgressEvents: boolean;
  sessionChat: boolean;
  browserControl: boolean;
};

export type HermesRunSteer = {
  runId: string;
  accepted: boolean;
};

export type HermesRunState =
  | "queued"
  | "running"
  | "waiting_for_approval"
  | "stopping"
  | "completed"
  | "failed"
  | "cancelled"
  | string;

export type HermesRunStatus = {
  object: string;
  runId: string;
  status: HermesRunState;
  sessionId?: string;
  model?: string;
  output?: string;
  error?: string;
  usage?: Record<string, unknown>;
  lastEvent?: string;
  pendingSteer?: string;
  createdAt?: number;
  updatedAt?: number;
};

export type HermesRunEvent =
  | { type: "content"; runId: string; delta: string }
  | { type: "reasoning"; runId: string; text: string }
  | { type: "tool-started"; runId: string; tool?: string; preview?: string }
  | { type: "tool-completed"; runId: string; tool?: string; duration?: number; error: boolean }
  | { type: "approval-request"; runId: string; request: Record<string, unknown> }
  | { type: "approval-responded"; runId: string; choice?: string; resolved?: number }
  | { type: "completed"; runId: string; output: string; usage?: Record<string, unknown>; pendingSteer?: string }
  | { type: "failed"; runId: string; error: string; pendingSteer?: string }
  | { type: "cancelled"; runId: string; pendingSteer?: string }
  | { type: "subagent"; runId: string; phase: "start" | "complete"; detail: Record<string, unknown> }
  | { type: "unknown"; runId?: string; event: string; detail: Record<string, unknown> };

export type HermesClientErrorCode =
  | "invalid-config"
  | "network"
  | "timeout"
  | "unauthorized"
  | "http"
  | "invalid-response"
  | "incompatible";

export class HermesClientError extends Error {
  readonly code: HermesClientErrorCode;
  readonly status?: number;

  constructor(code: HermesClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = "HermesClientError";
    this.code = code;
    this.status = status;
  }
}
