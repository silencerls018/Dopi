import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { loadOnboardingAgentEnv } from "./electron-launch-env.mjs";

test("both launchers can run without a key and respect explicit settings over the local key", () => {
  const root = mkdtempSync(path.join(tmpdir(), "dopi-launch-"));
  try {
    expect(loadOnboardingAgentEnv(root, { env: {} })).toEqual({});
    mkdirSync(path.join(root, ".secrets"));
    writeFileSync(path.join(root, ".secrets", "agent.key"), "  test-local-key\n");
    expect(loadOnboardingAgentEnv(root, { env: {} }).OXLYC_ONBOARDING_AGENT_KEY).toBe("test-local-key");
    const env = {
      OXLYC_ONBOARDING_AGENT_KEY: "test-env-key",
      OXLYC_ONBOARDING_AGENT_BASE_URL: "https://example.invalid",
      OXLYC_ONBOARDING_AGENT_MODEL: "test-model",
      OXLYC_ONBOARDING_AGENT_PROVIDER: "test-provider",
    };
    expect(loadOnboardingAgentEnv(root, { env })).toEqual(env);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
