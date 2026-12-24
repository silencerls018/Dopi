/** Only public connection status crosses the renderer boundary. */
export type ElevenConnectionMode = "api" | "cli";
export type ElevenConnectionAction = ElevenConnectionMode | "status" | "login" | "cancel" | "refresh" | "disconnect";

export type ElevenConnectionView = {
  mode: ElevenConnectionMode;
  hasApiKey: boolean;
  installed: boolean;
  /** Whether a CLI account is linked, independently of the selected mode. */
  connected: boolean;
  account?: string;
  message?: string;
  enabled: boolean;
};

export type ElevenConnectionBridge = (action: ElevenConnectionAction) => Promise<ElevenConnectionView>;
