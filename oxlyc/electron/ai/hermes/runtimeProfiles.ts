import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { hermesProfileHome } from './hermesHome';
import { profileNameForRole } from './roleProfileSync';
import type { Environment, RuntimeManagerOptions } from './runtimeLaunch';
import type { HermesToolset } from './types';

export function safeRoleId(roleId: string): string {
  const slug = roleId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, 40) || "oxlyc";
}

export function resolveRoleApiKey(
  options: RuntimeManagerOptions,
  env: Environment,
  roleId: string,
  fallback: string,
): string {
  if (options.roleApiKeyResolver) {
    try {
      const key = options.roleApiKeyResolver(roleId).trim();
      if (key.length >= 16) return key;
    } catch {
      // fall through
    }
  }
  // 兜底：读角色 Profile 的 .env（multiplex 下每个 named profile 独立 API_SERVER_KEY）。
  try {
    const profile = profileNameForRole(safeRoleId(roleId));
    const envFile = path.join(hermesProfileHome(profile, options.homeDir || homedir(), env), ".env");
    if (options.exists ? options.exists(envFile) : existsSync(envFile)) {
      const text = readFileSafe(envFile);
      const match = text.split("\n").find((line) => line.startsWith("API_SERVER_KEY="));
      if (match) {
        const key = match.slice("API_SERVER_KEY=".length).trim();
        if (key.length >= 16) return key;
      }
    }
  } catch {
    // fall through to main key
  }
  return fallback;
}

export function declaredRoleToolsets(options: RuntimeManagerOptions, env: Environment, profile: string): HermesToolset[] {
  try {
    const configPath = path.join(hermesProfileHome(profile, options.homeDir || homedir(), env), "config.yaml");
    if (!(options.exists ? options.exists(configPath) : existsSync(configPath))) return [];
    const config = readFileSafe(configPath);
    const declared: HermesToolset[] = [];
    if (/^\s+-\s+kanban\s*$/mu.test(config)) {
      declared.push({
        name: "kanban",
        enabled: true,
        tools: ["kanban_create", "kanban_show", "kanban_list", "kanban_complete"],
      });
    }
    const mcpEntry = /^ {2}(oxlyc(?:_[a-f0-9]{16})?):\s*\n((?: {4}[^\n]*\n)*)/mu.exec(config);
    if (mcpEntry && !/^\s+enabled:\s*false\s*$/mu.test(mcpEntry[2])) {
      declared.push({ name: `mcp-${mcpEntry[1]}`, enabled: true, tools: [] });
    }
    return declared;
  } catch {
    return [];
  }
}

function readFileSafe(target: string): string {
  try {
    return readFileSync(target, "utf8");
  } catch {
    return "";
  }
}
