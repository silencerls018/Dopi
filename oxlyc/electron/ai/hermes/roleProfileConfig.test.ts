import path from "node:path";
import { parse } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  disableProfilePlugin,
  ensureA2aBlockWithServed,
  ensureApiServerMemoryToolset,
  ensureConfigA2aAgents,
  ensurePersistentMemoryEnabled,
  ensureProfilePluginEnabled,
  ensureRoleApiServerDisabled,
  ensureRoleApiServerSkillsToolset,
  migrateLegacySkillAutoLoad,
  sanitizeKanbanOnlyConfig,
  sanitizeStandaloneStoryboardConfig,
  stripTopLevelYamlBlock,
} from "./roleProfileConfig";

// 断言基于「解析后的结构」而非文本长相：文本格式属于实现细节，
// 唯一的硬约束是 Hermes 能把它当 YAML 读回来。
const read = (text: string): Record<string, unknown> => parse(text) as Record<string, unknown>;
const reparseable = (text: string): void => expect(read(text)).toBeDefined();

afterEach(() => vi.restoreAllMocks());

describe('migrateLegacySkillAutoLoad', () => {
  it('moves the legacy skill list to the native key and preserves other settings', () => {
    const before = 'model:\n  default: kept\nskills:\n  always_load: [film-directing, user-skill]\n  external_dirs: [/user/skills]\n';
    const after = migrateLegacySkillAutoLoad(before);
    expect(read(after)).toEqual({ model: { default: 'kept' }, skills: { auto_load: ['film-directing', 'user-skill'], external_dirs: ['/user/skills'] } });
    expect(migrateLegacySkillAutoLoad(after)).toBe(after);
  });

  it('preserves an explicit native list, including a user opt-out', () => {
    for (const autoLoad of [[], ['my-native-skill']]) {
      const after = migrateLegacySkillAutoLoad(`skills:\n  always_load: [film-directing]\n  auto_load: ${JSON.stringify(autoLoad)}\n`);
      expect(read(after)).toEqual({ skills: { auto_load: autoLoad } });
    }
  });

  it('leaves malformed loading settings unchanged', () => {
    for (const before of ['skills: [film-directing]\n', 'skills:\n  always_load: {bad: shape}\n', 'skills:\n  always_load: [film-directing]\n  auto_load: bad\n']) {
      expect(migrateLegacySkillAutoLoad(before)).toBe(before);
    }
  });
});

describe('disableProfilePlugin', () => {
  it('removes only the app workflow plugin and preserves user settings', () => {
    const initial = 'model:\n  default: user-model\nplugins:\n  enabled: [native-plugin, oxlyc-project-board]\n  entries:\n    native-plugin:\n      settings:\n        custom: keep\n    oxlyc-project-board:\n      enabled: true\n';
    const next = disableProfilePlugin(initial, 'oxlyc-project-board');
    expect(read(next)).toEqual({ model: { default: 'user-model' }, plugins: { enabled: ['native-plugin'], entries: { 'native-plugin': { settings: { custom: 'keep' } } } } });
    expect(disableProfilePlugin(next, 'oxlyc-project-board')).toBe(next);
  });
});

describe("ensureRoleApiServerDisabled", () => {
  it("creates the platforms block and stays byte-identical on rerun", () => {
    const first = ensureRoleApiServerDisabled('model:\n  default: "x"\n');
    expect(read(first).platforms).toEqual({ api_server: { enabled: false } });
    expect(ensureRoleApiServerDisabled(first)).toBe(first);
  });

  it("leaves an explicit enabled: false untouched and flips true", () => {
    const off = ensureRoleApiServerDisabled("platforms:\n  api_server:\n    enabled: false\n  a2a:\n    enabled: true\n");
    expect(off).toBe("platforms:\n  api_server:\n    enabled: false\n  a2a:\n    enabled: true\n");
    // a2a 平台的关闭由 sanitizeKanbanOnlyConfig 组合完成，本函数只管 api_server。
    expect(read(ensureRoleApiServerDisabled("platforms:\n  a2a:\n    enabled: true\n  api_server:\n    enabled: true\n")).platforms).toMatchObject({
      a2a: { enabled: true },
      api_server: { enabled: false },
    });
  });
});

describe("ensureProfilePluginEnabled", () => {
  it("creates, appends and normalizes the enabled list", () => {
    const created = ensureProfilePluginEnabled("memory:\n  memory_enabled: true\n", "oxlyc-role-wiki");
    expect(read(created).plugins).toEqual({ enabled: ["oxlyc-role-wiki"] });
    const appended = ensureProfilePluginEnabled("plugins:\n  enabled:\n    - oxlyc-project-board\n", "oxlyc-role-wiki");
    expect(read(appended).plugins).toEqual({ enabled: ["oxlyc-project-board", "oxlyc-role-wiki"] });
    const scalar = ensureProfilePluginEnabled("plugins:\n  enabled: oxlyc-project-board\n", "oxlyc-role-wiki");
    expect(read(scalar).plugins).toEqual({ enabled: ["oxlyc-project-board", "oxlyc-role-wiki"] });
    expect(() => ensureProfilePluginEnabled("model:\n  default: \"\"\n", "bad id!")).toThrow();
  });
});

describe("ensureApiServerMemoryToolset and ensurePersistentMemoryEnabled", () => {
  it("appends memory once and preserves sibling toolsets", () => {
    const once = ensureApiServerMemoryToolset("platform_toolsets:\n  api_server:\n    - kanban\n");
    expect(read(once).platform_toolsets).toEqual({ api_server: ["kanban", "memory"] });
    expect(ensureApiServerMemoryToolset(once)).toBe(once);
  });

  it.each([
    "model: original\n",
    "platform_toolsets:\n  api_server: []\n",
    "platform_toolsets:\n  api_server: '[\"file\"]'\n",
    "platform_toolsets:\n  api_server: [file]\nmemory:\n  memory_enabled: false\n",
    "platform_toolsets:\n  api_server: [file]\nagent:\n  disabled_toolsets: [memory]\n",
    "platform_toolsets:\n  api_server: [file]\nagent:\n  disabled_toolsets: '[\"memory\"]'\n",
  ])("keeps native toolset defaults and opt-outs (%#)", text => {
    expect(ensureApiServerMemoryToolset(text)).toBe(text);
  });

  it.each([
    "memory:\n  memory_enabled: false\n  retention_days: 30\n",
    "memory:\n  user_profile_enabled: false\n  write_approval: true\n",
    "memory: null\n",
    "memory: false\n",
  ])("leaves native memory settings and omitted fields untouched (%#)", text => {
    expect(ensurePersistentMemoryEnabled(text)).toBe(text);
  });
});

describe("ensureRoleApiServerSkillsToolset", () => {
  it("replaces a2a with the required toolsets and adopts the scoped mcp name", () => {
    const source = "platform_toolsets:\n  api_server:\n    - kanban\n    - a2a\nmcp_servers:\n  oxlyc_186e327d6820ff99:\n    url: http://127.0.0.1:9\n";
    const next = ensureRoleApiServerSkillsToolset(source);
    expect(read(next).platform_toolsets).toEqual({ api_server: ["kanban", "skills", "wiki", "oxlyc_186e327d6820ff99"] });
    expect(ensureRoleApiServerSkillsToolset(next)).toBe(next);
  });

  it("adds session_search only when enabled and strips it when disabled", () => {
    const enabled = ensureRoleApiServerSkillsToolset("platform_toolsets:\n  api_server:\n    - kanban\n", true);
    expect(read(enabled).platform_toolsets).toEqual({ api_server: ["kanban", "skills", "wiki", "oxlyc", "session_search"] });
    const disabled = ensureRoleApiServerSkillsToolset(enabled);
    expect(read(disabled).platform_toolsets).toEqual({ api_server: ["kanban", "skills", "wiki", "oxlyc"] });
  });
});

describe("stripTopLevelYamlBlock", () => {
  it("deletes an existing block and no-ops when absent", () => {
    const source = "a2a_agents:\n  film-director:\n    url: http://127.0.0.1:9900/film-director\nmodel:\n  default: \"x\"\n";
    expect(read(stripTopLevelYamlBlock(source, "a2a_agents"))).toEqual({ model: { default: "x" } });
    expect(stripTopLevelYamlBlock(source, "toolsets")).toBe(source);
  });
});

describe("sanitizeKanbanOnlyConfig", () => {
  const realWorld = [
    "toolsets:",
    "  - kanban",
    "  - file",
    "a2a_agents:",
    "  film-director:",
    '    url: "http://127.0.0.1:9900/film-director"',
    "platform_toolsets:",
    "  api_server:",
    "    - kanban",
    "    - a2a",
    "    - oxlyc_186e327d6820ff99",
    "platforms:",
    "  a2a:",
    "    enabled: true",
    "  api_server:",
    "    enabled: false",
    "memory:",
    "  memory_enabled: true",
    "  user_profile_enabled: true",
    "mcp_servers:",
    "  oxlyc_186e327d6820ff99:",
    "    url: http://127.0.0.1:9/v1",
    "skills:",
    "  external_dirs:",
    `    - ${path.join("Z:", "gone", "skills")}`,
  ].join("\n");

  it("strips a2a while preserving memory flags and user native skill paths", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const next = sanitizeKanbanOnlyConfig(realWorld);
    const config = read(next);
    expect(config.a2a_agents).toBeUndefined();
    expect(config.platforms).toMatchObject({ a2a: { enabled: false }, api_server: { enabled: false } });
    expect(config.platform_toolsets).toEqual({ api_server: ["kanban", "oxlyc_186e327d6820ff99", "skills", "wiki", "memory"] });
    expect(config.memory).toEqual({ memory_enabled: true, user_profile_enabled: true });
    expect(config.mcp_servers).toBeDefined();
    expect(config.skills).toEqual({ external_dirs: [path.join('Z:', 'gone', 'skills')] });
    expect(warn).not.toHaveBeenCalled();
    reparseable(next);
  });

  it("tolerates duplicate keys left by the legacy line merger (real bot-profile corruption)", () => {
    const corrupted = [
      "model:",
      '  default: ""',
      "",
      '  provider: "custom"',
      '  default: "deepseek-v4-flash"',
      '  base_url: "https://api.deepseek.com/v1"',
      "memory:",
      "  memory_enabled: false",
    ].join("\n");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const next = sanitizeKanbanOnlyConfig(corrupted);
    const config = read(next) as { model: Record<string, string>; memory: Record<string, unknown> };
    expect(config.model.default).toBe("deepseek-v4-flash");
    expect(config.model.provider).toBe("custom");
    expect(config.model.base_url).toBe("https://api.deepseek.com/v1");
    expect(config.memory.memory_enabled).toBe(false);
    reparseable(next);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("解析失败"));
  });
});

describe("sanitizeStandaloneStoryboardConfig", () => {
  it("replaces top-level toolsets with skills/vision/mcp and cleans platform lists", () => {
    const source = [
      "toolsets:",
      "  - kanban",
      "platform_toolsets:",
      "  api_server:",
      "    - kanban",
      "    - session_search",
      "mcp_servers:",
      "  oxlyc_186e327d6820ff99:",
      "    url: http://127.0.0.1:9/v1",
    ].join("\n");
    const next = sanitizeStandaloneStoryboardConfig(source);
    const config = read(next);
    expect(config.toolsets).toEqual(["skills", "vision", "oxlyc_186e327d6820ff99"]);
    expect(config.platform_toolsets).toEqual({ api_server: ["vision", "skills", "wiki", "oxlyc_186e327d6820ff99", "memory"] });
    expect(sanitizeStandaloneStoryboardConfig(next)).toBe(next);
  });
});

describe("native skill configuration ownership", () => {
  it.each([sanitizeKanbanOnlyConfig, sanitizeStandaloneStoryboardConfig])("preserves skill names that also appear in legacy toolsets", sanitize => {
    const skills = {
      auto_load: ["a2a", "kanban", "session_search", "my-creative-skill"],
      disabled: ["a2a", "session_search"],
      external_dirs: ["Z:/user-managed-skills"],
      project_discovery: true,
    };
    const source = `toolsets: [a2a, kanban, session_search]\nskills: ${JSON.stringify(skills)}\n`;
    expect(read(sanitize(source)).skills).toEqual(skills);
  });
});

describe("ensureConfigA2aAgents", () => {
  const lines = [
    "a2a_agents:",
    "  film-director:",
    '    url: "http://127.0.0.1:9900/film-director"',
    '    auth: { type: bearer, token: "" }',
    "    timeout: 300",
  ];

  it("appends the outbound list only when absent", () => {
    const next = ensureConfigA2aAgents('model:\n  default: "x"\n', lines);
    const config = read(next) as { a2a_agents: Record<string, { url: string }> };
    expect(config.a2a_agents["film-director"].url).toBe("http://127.0.0.1:9900/film-director");
    expect(ensureConfigA2aAgents(next, lines)).toBe(next);
    expect(ensureConfigA2aAgents('model:\n  default: "x"\n', [])).toBe('model:\n  default: "x"\n');
  });
});

describe("ensureA2aBlockWithServed", () => {
  const served = (slug: string, name: string): string[] => [
    `        ${slug}:`,
    `          profile: "${slug}"`,
    `          name: "${name}"`,
    `          description: "${name}"`,
  ];

  it("creates the platform block and merges served agents by slug", () => {
    const first = ensureA2aBlockWithServed('memory:\n  memory_enabled: true\n', served("film-director", "导演"));
    const platform = read(first).platforms as Record<string, unknown>;
    expect(platform).toMatchObject({ a2a: { enabled: true, extra: { port: 9900 } } });
    expect((platform.a2a as { extra: { agents: Record<string, unknown> } }).extra.agents["film-director"]).toMatchObject({ profile: "film-director" });

    const merged = ensureA2aBlockWithServed(first, [...served("film-director", "导演"), ...served("cinematographer", "摄影师")]);
    const agents = (read(merged).platforms as { a2a: { extra: { agents: Record<string, unknown> } } }).a2a.extra.agents;
    expect(Object.keys(agents)).toEqual(["film-director", "cinematographer"]);
    expect(ensureA2aBlockWithServed(merged, served("cinematographer", "摄影师"))).toBe(merged);
  });
});


describe('legacy duplicate-key repair', () => {
  it.each(['null', '~', '""'])('persists a scalar repair even if the requested mutation is a no-op (%s)', empty => {
    const before = ['# user comment', 'model:', '  default: user-model', '  default: ' + empty,
      'platforms:', '  api_server:', '    enabled: false', 'custom: keep', ''].join('\n');
    const after = ensureRoleApiServerDisabled(before);
    expect(read(after)).toEqual({ model: { default: 'user-model' }, platforms: { api_server: { enabled: false } }, custom: 'keep' });
    expect(after).toContain('# user comment');
    expect(ensureRoleApiServerDisabled(after)).toBe(after);
  });

  it('retains the last null when every duplicate value is empty', () => {
    expect(read(stripTopLevelYamlBlock('model:\n  default: null\n  default: null\n', 'absent'))).toEqual({ model: { default: null } });
  });

  it.each(['model: {default: one}\nmodel: {default: two}\n', 'model: [broken\n'])('preserves ambiguous or malformed input without partial repairs', before => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(ensureRoleApiServerDisabled(before)).toBe(before);
  });
});
