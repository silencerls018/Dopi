import { HermesClientError, type HermesClientErrorCode } from "./types";

export type HermesConnectionConfig = {
  baseUrl: string;
  apiKey: string;
};

type Environment = Record<string, string | undefined>;

function configError(message: string, code: HermesClientErrorCode = "invalid-config"): never {
  throw new HermesClientError(code, message);
}

/**
 * Connection seam for an externally managed Hermes gateway.
 * The token remains in the Electron main process and is never returned over IPC.
 * Managed-sidecar builds use runtimeManager's in-memory configuration instead.
 */
export function readHermesConnectionConfig(env: Environment = process.env): HermesConnectionConfig {
  const host = (env.API_SERVER_HOST || "127.0.0.1").trim();
  if (host !== "127.0.0.1") {
    configError("Hermes API_SERVER_HOST must be 127.0.0.1");
  }

  const rawPort = (env.API_SERVER_PORT || "8642").trim();
  if (!/^\d+$/.test(rawPort)) configError("Hermes API_SERVER_PORT must be an integer");
  const port = Number(rawPort);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    configError("Hermes API_SERVER_PORT must be between 1 and 65535");
  }

  const apiKey = (env.API_SERVER_KEY || "").trim();
  if (!apiKey) configError("Hermes API_SERVER_KEY is required");
  if (!/^[\x21-\x7e]+$/.test(apiKey)) {
    configError("Hermes API_SERVER_KEY must contain visible ASCII characters only");
  }

  const profile = (env.OXLYC_HERMES_PROFILE || "oxlyc").trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) {
    configError("OXLYC_HERMES_PROFILE must be a safe profile name");
  }

  return { baseUrl: `http://${host}:${port}/p/${profile}`, apiKey };
}
