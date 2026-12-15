import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function configureWindowsConsoleEncoding() {
  if (process.platform !== "win32" || process.env.OXLYC_SKIP_UTF8_CONSOLE === "1") return;
  const command = process.env.ComSpec || "cmd.exe";
  spawnSync(command, ["/d", "/s", "/c", "chcp 65001 >nul"], {
    stdio: "ignore",
    env: process.env,
  });
}

// Explicit environment settings take precedence over the optional local key.
export function loadOnboardingAgentEnv(repoRoot, { env = process.env, logger } = {}) {
  let key = env.OXLYC_ONBOARDING_AGENT_KEY;
  if (!key) {
    try {
      key = fs.readFileSync(path.join(repoRoot, ".secrets", "agent.key"), "utf8").trim();
    } catch { /* A local key is optional. */ }
  }
  if (!key) {
    logger?.warn("⚠  No onboarding agent key (.secrets/agent.key missing and OXLYC_ONBOARDING_AGENT_KEY unset). Model onboarding will be disabled.");
    return {};
  }

  const baseUrl = env.OXLYC_ONBOARDING_AGENT_BASE_URL || "https://dm-fox.rjj.cc/codex/v1";
  const model = env.OXLYC_ONBOARDING_AGENT_MODEL || "gpt-5.5";
  logger?.log(`▶  Onboarding agent: ${model} via ${baseUrl}`);
  return {
    OXLYC_ONBOARDING_AGENT_KEY: key,
    OXLYC_ONBOARDING_AGENT_BASE_URL: baseUrl,
    OXLYC_ONBOARDING_AGENT_MODEL: model,
    OXLYC_ONBOARDING_AGENT_PROVIDER: env.OXLYC_ONBOARDING_AGENT_PROVIDER || "openai-compatible",
  };
}
