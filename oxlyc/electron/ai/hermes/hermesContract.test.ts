import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hermesRoot } from './hermesHome';
import { ensureRoleProfile } from './roleProfileSync';
import { sanitizeKanbanOnlyConfig } from './roleProfileConfig';
import { inheritGroupTools } from '../../bots/projectBotGroupTools';
import { hermesTestRuntime } from '../../../tests/helpers/hermesRuntime.mjs';

// 审计 R5（docs/archive/plan/2026-10-05-hermes-connection-audit.md）：Oxlyc 依赖两类 Hermes
// 内部细节——路径解析规则与 fork 协议钩子。升级内置 Hermes 时必须在这里「对答案」：
// 上游改了行为，测试红在升级现场，而不是炸在用户会话里。

const runtime = hermesTestRuntime();
const repoRoot = runtime.bundleRoot;
const hermesConstantsPath = path.join(runtime.sourceRoot, 'hermes_constants.py');

describe('Hermes 根目录解析对答案（镜像 hermes_constants.get_default_hermes_root）', () => {
  const python = runtime.python;

  const resolveViaHermes = (overrides: NodeJS.ProcessEnv): string => {
    const env: NodeJS.ProcessEnv = { ...runtime.env, ...overrides };
    for (const key of Object.keys(overrides)) if (env[key] === undefined) delete env[key];
    return execFileSync(python!, ['-c', 'from hermes_constants import get_default_hermes_root; print(get_default_hermes_root())'],
      { env, windowsHide: true, timeout: 30000 }).toString().trim();
  };

  it('HERMES_HOME 指向自定义根目录时两边一致', () => {
    const customRoot = path.join(repoRoot, '.tmp', 'hermes-contract-root');
    const viaHermes = resolveViaHermes({ HERMES_HOME: customRoot });
    const previous = process.env.HERMES_HOME;
    process.env.HERMES_HOME = customRoot;
    try {
      expect(path.resolve(hermesRoot())).toBe(path.resolve(viaHermes));
    } finally {
      if (previous === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = previous;
    }
  });

  it('HERMES_HOME 未设时两边都落到平台原生目录', () => {
    const viaHermes = resolveViaHermes({ HERMES_HOME: undefined });
    const previous = process.env.HERMES_HOME;
    delete process.env.HERMES_HOME;
    try {
      expect(path.resolve(hermesRoot())).toBe(path.resolve(viaHermes));
    } finally {
      if (previous === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = previous;
    }
  });

  it('HERMES_HOME 指向 profiles 子目录时两边都回溯到祖父目录', () => {
    const profileHome = path.join(repoRoot, '.tmp', 'hermes-contract-root', 'profiles', 'coder');
    const viaHermes = resolveViaHermes({ HERMES_HOME: profileHome });
    const previous = process.env.HERMES_HOME;
    process.env.HERMES_HOME = profileHome;
    try {
      expect(path.resolve(hermesRoot())).toBe(path.resolve(viaHermes));
    } finally {
      if (previous === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = previous;
    }
  });
});

describe('selected Hermes runtime protocol contract', () => {
  it('registers the official session, profile, group and MCP methods used by Desktop', () => {
    // The app now uses official Desktop RPC instead of the retired fork hooks.
    const methods = JSON.parse(execFileSync(runtime.python, ['-B', '-c',
      'import json; from tui_gateway.contracts import METHODS; print(json.dumps(sorted(METHODS)))'],
    { env: runtime.env, encoding: 'utf8', windowsHide: true, timeout: 30000 }));
    for (const method of ['profiles.list', 'session.list', 'session.create', 'groups.list', 'mcp.servers.list']) expect(methods).toContain(method);
  });

  it('uses constants from the selected source tree', () => {
    expect(existsSync(hermesConstantsPath)).toBe(true);
  });

  it('keeps native BOT recall, group capabilities and profile opt-outs', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-contract-recall-'));
    try {
      writeFileSync(path.join(home, 'config.yaml'), 'model: fixture\n');
      const group = {
        platform_toolsets: { api_server: ['kanban', 'skills', 'wiki', 'oxlyc_fixture', 'memory'] },
        mcp_servers: { oxlyc_fixture: { url: 'http://127.0.0.1:1/mcp' } },
      };
      inheritGroupTools(group, undefined);
      const bundled = {
        platform_toolsets: { api_server: ['terminal', 'file', 'skills', 'memory', 'oxlyc', 'kanban', 'wiki'] },
        mcp_servers: { ...group.mcp_servers,
          drama_fixture: { url: 'http://127.0.0.1:1/mcp/project-drama' }, user_tool: { url: 'http://127.0.0.1:1/user' } },
      };
      inheritGroupTools(bundled, undefined);
      const result = JSON.parse(execFileSync(runtime.python, ['-B', '-c', [
        'import json, sys',
        'from hermes_cli.config import load_config',
        'from tools.toolsets import _get_platform_tools',
        'from gateway.hosted_room_execution_policy import execution_policy_mapping',
        'cfg = load_config()',
        'custom = {**cfg, "agent": {"disabled_toolsets": json.dumps(["memory"])}}',
        'result = {"memory": cfg["memory"]}',
        'for platform in ("cli", "api_server"):',
        '    custom["platform_toolsets"] = {platform: json.dumps(["memory", "file"])}',
        '    result[platform] = sorted(_get_platform_tools(cfg, platform))',
        '    result[platform + "_custom"] = sorted(_get_platform_tools(custom, platform))',
        'group = json.loads(sys.argv[1])',
        'def room(config): return execution_policy_mapping(target_profile="fixture", config=config)["enabled_toolsets"]',
        'result["group"] = room(group)',
        'result["bundled"] = room(json.loads(sys.argv[2]))',
        'result["restricted"] = room({**group, "agent": {"disabled_toolsets": ["terminal", "memory"]}})',
        'print(json.dumps(result))',
      ].join('\n'), JSON.stringify(group), JSON.stringify(bundled)], { env: { ...runtime.env, HERMES_HOME: home, HERMES_PROFILE: undefined },
        encoding: 'utf8', windowsHide: true, timeout: 30000 }));
      expect(result.memory).toMatchObject({ memory_enabled: true, user_profile_enabled: true });
      expect(result.group).toEqual(expect.arrayContaining([
        'bot_room', 'file', 'terminal', 'delegation', 'memory', 'session_search', 'skills', 'kanban', 'wiki', 'oxlyc_fixture',
      ]));
      expect(result.restricted).not.toContain('terminal');
      expect(result.restricted).not.toContain('memory');
      expect(result.bundled).toEqual(expect.arrayContaining([...result.group, 'drama_fixture', 'user_tool']));
      expect(result.bundled).not.toContain('oxlyc');
      for (const platform of ['cli', 'api_server']) {
        expect(result[platform]).toEqual(expect.arrayContaining(['memory', 'session_search']));
        expect(result[platform + '_custom']).toContain('file');
        expect(result[platform + '_custom']).not.toContain('memory');
        expect(result[platform + '_custom']).not.toContain('session_search');
      }
    } finally { rmSync(home, { recursive: true, force: true }); }
  }, 35000);
});

// R4 事故的永久门岗：Oxlyc 配置引擎写出的 config.yaml，必须能被 Hermes 自己的
// 加载器（hermes_cli.config.load_config，PyYAML）原样读回——JS 侧 parse 回环通过
// 不代表 Hermes 侧能吃下（R4 的教训：改凭据通道前先验证消费方的真实解析路径）。
vi.mock('../capabilityCore/lockfile', () => ({
  readMcpPort: () => 49152,
  writeMcpPort: () => undefined,
  readLiveInstance: () => null,
  writeInstanceAdvertisement: () => undefined,
  clearInstanceAdvertisement: () => undefined,
  readInstanceAdvertisement: () => null,
}));
vi.mock('../capabilityCore/security', () => ({
  readToken: () => 'contract-test-token',
  ensureToken: () => 'contract-test-token',
  capabilityCoreDir: () => '/tmp/oxlyc-capability-core',
}));

describe('配置引擎产物端到端：Hermes load_config 必须能读回（R4 事故门岗）', () => {
  const python = runtime.python;
  const loadViaHermes = (configDir: string): string => {
    assert(python);
    return execFileSync(python, ['-c', [
      'import json',
      'from hermes_cli.config import load_config',
      'cfg = load_config()',
      'print(json.dumps({',
      "  'model': cfg.get('model') or {},",
      "  'memory': cfg.get('memory') or {},",
      "  'platforms': cfg.get('platforms') or {},",
      "  'toolsets': cfg.get('toolsets') or [],",
      '}, ensure_ascii=False))',
    ].join('\n')], {
      env: { ...runtime.env, HERMES_HOME: configDir },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60000,
    }).trim();
  };

  it('ensureRoleProfile 管道产物被 Hermes 原样加载，重复键被去重', async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-contract-config-'));
    const previousHome = process.env.HERMES_HOME;
    const previousSettings = process.env.OXLYC_SETTINGS_DIR;
    const previousSource = process.env.OXLYC_HERMES_SOURCE_DIR;
    process.env.HERMES_HOME = home;
    process.env.OXLYC_SETTINGS_DIR = path.join(home, 'settings');
    process.env.OXLYC_HERMES_SOURCE_DIR = runtime.sourceRoot;
    try {
      const projectId = 'contract-yaml';
      const projectDir = path.join(process.env.OXLYC_SETTINGS_DIR, 'projects', projectId);
      mkdirSync(projectDir, { recursive: true });
      const role = { id: 'director', name: '导演', department: '导演组', description: '契约验证', avatarText: '导', builtIn: true };
      expect(await ensureRoleProfile(projectId, role, { homeDir: home })).not.toBeNull();

      const mainConfig = path.join(home, 'profiles', 'oxlyc', 'config.yaml');
      const roleConfig = path.join(home, 'profiles', 'film-director', 'config.yaml');
      expect(existsSync(mainConfig)).toBe(true);
      expect(existsSync(roleConfig)).toBe(true);

      // 混入旧文本合并器的重复键形态（与真实 bot Profile 病例一致）：引擎必须去重成
      // Hermes 可读的合法 YAML。显式前置 model 块——测试环境无共享 runtime，管道不写 model。
      const corrupted = [
        'model:',
        '  default: ""',
        '',
        '  provider: "custom"',
        '  default: "contract-repaired"',
        '  base_url: "https://api.example.com/v1"',
      ].join('\n') + '\n' + readFileSync(roleConfig, 'utf8');
      writeFileSync(roleConfig, sanitizeKanbanOnlyConfig(corrupted));

      for (const [label, configDir] of [
        ['主 Profile', path.join(home, 'profiles', 'oxlyc')],
        ['角色 Profile（含重复键修复）', path.join(home, 'profiles', 'film-director')],
      ] as const) {
        const loaded = JSON.parse(loadViaHermes(configDir));
        expect(loaded.memory).toMatchObject({ memory_enabled: true, user_profile_enabled: true });
        if (label.startsWith('角色')) {
          // 主 Profile 是网关本体（api_server 由它绑定），禁用只发生在角色 Profile。
          expect((loaded.platforms as Record<string, unknown>).api_server).toMatchObject({ enabled: false });
          expect((loaded.model as Record<string, unknown>).default).toBe('contract-repaired');
          expect((loaded.model as Record<string, unknown>).provider).toBe('custom');
        }
        void configDir;
      }
    } finally {
      if (previousHome === undefined) delete process.env.HERMES_HOME; else process.env.HERMES_HOME = previousHome;
      if (previousSettings === undefined) delete process.env.OXLYC_SETTINGS_DIR; else process.env.OXLYC_SETTINGS_DIR = previousSettings;
      if (previousSource === undefined) delete process.env.OXLYC_HERMES_SOURCE_DIR; else process.env.OXLYC_HERMES_SOURCE_DIR = previousSource;
      rmSync(home, { recursive: true, force: true });
    }
  });
});

