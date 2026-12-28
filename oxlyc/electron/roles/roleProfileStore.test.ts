import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testSafeStorage } from '../testSupport/testSafeStorage';
import { writeNativeTextCompatibility } from '../settings/nativeTextCompatibility';
import {
  deleteCustomRole,
  deleteProjectStyleProfile,
  listProjectRoleProfiles,
  readProjectStyleForPrompt,
  readRoleSoul,
  readRoleWikiPolicyPrompt,
  readRoleWorkspaceSettings,
  roleWikiHasContent,
  resolveRoleApiRuntime,
  saveCustomRole,
  saveProjectStyleSelection,
  saveRoleWorkspaceSettings,
  setRoleProfileDirResolverForTests,
} from "./roleProfileStore";
import { profileNameForRole, roleProfileHome, roleWikiHome } from "../ai/hermes/roleProfileSync";

vi.mock('electron', async () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
}));

describe("project role Soul storage", () => {
  let root = "";
  let hermesHome = "";

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-role-profile-"));
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'));
    hermesHome = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-hermes-home-"));
    process.env.HERMES_HOME = hermesHome;
    setRoleProfileDirResolverForTests(() => root);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    delete process.env.HERMES_HOME;
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(hermesHome, { recursive: true, force: true });
  });

  it('retains the ciphertext if the keyring is locked and allows an explicit clear once readable', async () => {
    await saveRoleWorkspaceSettings('p', 'director', { apiMode: 'custom', customApiKey: 'initial-key' });
    const file = path.join(root, '.oxlyc', 'roles', 'director', 'settings.json');
    const before = fs.readFileSync(file, 'utf8');
    expect(before).not.toContain('initial-key');
    expect(JSON.parse(before).customApiKeyRecord.enc).toBe('safeStorage');
    const decrypt = vi.spyOn(testSafeStorage, 'decryptStringAsync').mockRejectedValue(new Error('locked'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const settings = await readRoleWorkspaceSettings('p', 'director');
    expect(settings.customApiKey).toBe('');
    await saveRoleWorkspaceSettings('p', 'director', { ...settings, wikiReadEnabled: true });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).customApiKeyRecord).toEqual(JSON.parse(before).customApiKeyRecord);
    decrypt.mockRestore();
    // The full settings form can still carry a blank input after OS unlock.
    await saveRoleWorkspaceSettings('p', 'director', { ...settings, wikiReadEnabled: true });
    expect(await readRoleWorkspaceSettings('p', 'director')).toMatchObject({ customApiKey: 'initial-key', wikiReadEnabled: true });
    await saveRoleWorkspaceSettings('p', 'director', { customApiKey: '' });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).customApiKeyRecord).toBeUndefined();
  });

  it('does not change any persona, skill or settings when key encryption fails', async () => {
    await saveRoleWorkspaceSettings('p', 'director', { soul: 'original', customApiKey: 'existing-key' });
    const saved = await readRoleWorkspaceSettings('p', 'director');
    const encrypt = vi.spyOn(testSafeStorage, 'encryptStringAsync').mockRejectedValue(new Error('locked'));
    await expect(saveRoleWorkspaceSettings('p', 'director', {
      customApiKey: 'new-key', soul: 'changed', skills: [{ name: 'new.md', content: 'new skill' }],
    })).rejects.toThrow('locked');
    expect(await readRoleWorkspaceSettings('p', 'director')).toEqual(saved);
    encrypt.mockRestore();
    vi.spyOn(testSafeStorage, 'isAsyncEncryptionAvailable').mockResolvedValue(false);
    await expect(saveRoleWorkspaceSettings('p', 'director', { customApiKey: 'new-key' })).rejects.toThrow();
    expect(await readRoleWorkspaceSettings('p', 'director')).toEqual(saved);
    await expect(saveRoleWorkspaceSettings('p', 'gaffer', { soul: 'no key needed' })).resolves.toMatchObject({ soul: 'no key needed' });
  });

  it('does not overwrite another editor while waiting for the keyring', async () => {
    await saveRoleWorkspaceSettings('p', 'director', { customApiKey: 'existing-key' });
    vi.spyOn(testSafeStorage, 'encryptStringAsync').mockImplementationOnce(async value => {
      await saveRoleWorkspaceSettings('p', 'director', { wikiReadEnabled: true });
      return Buffer.from(value);
    });
    await expect(saveRoleWorkspaceSettings('p', 'director', { customApiKey: 'new-key' })).rejects.toThrow('角色配置已更新');
    expect(await readRoleWorkspaceSettings('p', 'director')).toMatchObject({ customApiKey: 'existing-key', wikiReadEnabled: true });
  });

  it('upgrades legacy plaintext and skips inactive credentials during profile initialization', async () => {
    const file = path.join(root, '.oxlyc', 'roles', 'director', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ customApiKeyRecord: { apiKey: 'legacy-key' } }));
    await saveRoleWorkspaceSettings('p', 'director', { wikiReadEnabled: true });
    expect(fs.readFileSync(file, 'utf8')).not.toContain('legacy-key');
    const decrypt = vi.spyOn(testSafeStorage, 'decryptStringAsync');
    await readRoleWorkspaceSettings('p', 'director', false);
    readRoleWikiPolicyPrompt('p', 'director');
    expect(decrypt).not.toHaveBeenCalled();
    expect((await readRoleWorkspaceSettings('p', 'director')).customApiKey).toBe('legacy-key');
  });

  it('keeps a saved BOT model through persona edits but lets an explicit role API change supersede it', async () => {
    await saveRoleWorkspaceSettings('project-1', 'director', { apiMode: 'custom', customApiModel: 'before', customApiBaseUrl: 'https://test.example/v1', customApiKey: 'fixture-key' });
    const marker = path.join(roleProfileHome('director'), '.oxlyc-bot-model-selection.json');
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ version: 1, vendorKey: 'a', modelKey: 'before' }));
    await saveRoleWorkspaceSettings('project-1', 'director', { soul: 'updated persona' });
    expect(fs.existsSync(marker)).toBe(true);
    await saveRoleWorkspaceSettings('project-1', 'director', { customApiModel: 'after' });
    expect(fs.existsSync(marker)).toBe(false);
    expect((await readRoleWorkspaceSettings('project-1', 'director')).customApiModel).toBe('after');
  });

  it('uses the Codex login without an API key and preserves explicit Responses selection', async () => {
    writeNativeTextCompatibility(true);
    await saveRoleWorkspaceSettings('project-1', 'director', { apiMode: 'custom', customApiType: 'codex-login', customApiModel: 'gpt-6-astra', customApiKey: '', customApiBaseUrl: '' });
    expect(await resolveRoleApiRuntime('project-1', 'director')).toEqual({ provider: 'openai-codex', model: 'gpt-6-astra', apiKey: '', baseUrl: '' });
    await saveRoleWorkspaceSettings('project-1', 'director', { customApiType: 'openai-responses', customApiModel: 'another-model', customApiKey: 'test-key', customApiBaseUrl: 'https://relay.example/v1' });
    expect(await resolveRoleApiRuntime('project-1', 'director')).toMatchObject({ provider: 'custom', apiType: 'openai-responses', model: 'another-model' });
  });

  it('keeps a dormant Codex role unchanged and requires the compatibility switch for execution', async () => {
    await saveRoleWorkspaceSettings('project-1', 'director', { apiMode: 'custom', customApiType: 'codex-login', customApiModel: 'retained-account-model' });
    const before = await readRoleWorkspaceSettings('project-1', 'director');
    await expect(resolveRoleApiRuntime('project-1', 'director')).rejects.toThrow('兼容接入未开启');
    expect(await readRoleWorkspaceSettings('project-1', 'director')).toEqual(before);
    writeNativeTextCompatibility(true);
    expect(await resolveRoleApiRuntime('project-1', 'director')).toMatchObject({ provider: 'openai-codex', model: 'retained-account-model' });
    writeNativeTextCompatibility(false);
    await expect(resolveRoleApiRuntime('project-1', 'director')).rejects.toThrow('兼容接入未开启');
    expect(await readRoleWorkspaceSettings('project-1', 'director')).toEqual(before);
  });

  // Hermes 为角色唯一真身：SOUL/skill 落在 ~/.hermes/profiles/<role>/。
  const profileSoulPath = (roleId: string) =>
    path.join(hermesHome, "profiles", profileNameForRole(roleId), "SOUL.md");

  it("materializes all built-in roles as Soul files including screenwriter and art-director", () => {
    const roles = listProjectRoleProfiles("project-1");
    expect(roles.map((role) => role.id)).toEqual([
      "director",
      "screenwriter",
      "cinematographer",
      "gaffer",
      "art-director",
      "storyboard-artist",
    ]);
    const soul = readRoleSoul("screenwriter");
    expect(soul).toContain("完整创作成果与深入分析按任务需要展开")
    expect(soul).toContain("以实际收到或读取的资料为依据")
    expect(fs.existsSync(profileSoulPath("screenwriter"))).toBe(true);
    const artSoul = readRoleSoul("art-director");
    expect(artSoul).toContain("美术");
    expect(fs.existsSync(profileSoulPath("art-director"))).toBe(true);
  });

  it("persists custom role metadata and Soul with default skill and knowledge", async () => {
    const role = saveCustomRole("project-1", {
      name: "美术指导",
      department: "美术组",
      description: "空间与视觉体系",
      expertise: "根据剧本判断场景、陈设、材质与年代连续性。",
    });
    expect(role.id).toMatch(/^role-[a-f0-9]{6}$/);
    expect(readRoleSoul(role.id)).toContain("材质与年代连续性");
    expect(fs.existsSync(profileSoulPath(role.id))).toBe(true);
    // 新角色必须同时具备人格文件、岗位 Skill 和专属知识库（Hermes 后台可读）。
    const settings = await readRoleWorkspaceSettings("project-1", role.id);
    expect(settings.skills.length).toBeGreaterThan(0);
    expect(settings.skills.some((skill) => skill.name.includes("岗位基础"))).toBe(true);
    // oxlyc 项目目录不再持久化角色 skill 本体。
    expect(fs.existsSync(path.join(root, ".oxlyc", "roles", role.id, "skills"))).toBe(false);
  });

  it("deletes a custom role and its knowledge but refuses to delete any built-in role", () => {
    const role = saveCustomRole("project-1", { name: "美术指导", department: "美术组", description: "空间", expertise: "场景设计" });
    expect(listProjectRoleProfiles("project-1").some((item) => item.id === role.id)).toBe(true);
    deleteCustomRole("project-1", role.id);
    expect(listProjectRoleProfiles("project-1").some((item) => item.id === role.id)).toBe(false);
    expect(fs.existsSync(profileSoulPath(role.id))).toBe(false);
    for (const builtin of ["director", "screenwriter", "cinematographer", "gaffer", "art-director"]) {
      expect(() => deleteCustomRole("project-1", builtin)).toThrow("Built-in roles cannot be deleted");
    }
  });

  it("keeps all five default crew roles undeletable", () => {
    const before = listProjectRoleProfiles("project-1").map((role) => role.id);
    expect(before).toEqual(["director", "screenwriter", "cinematographer", "gaffer", "art-director", "storyboard-artist"]);
    for (const builtin of ["director", "screenwriter", "cinematographer", "gaffer", "art-director"]) {
      expect(() => deleteCustomRole("project-1", builtin)).toThrow("Built-in roles cannot be deleted");
    }
    const after = listProjectRoleProfiles("project-1").map((role) => role.id);
    expect(after).toEqual(["director", "screenwriter", "cinematographer", "gaffer", "art-director", "storyboard-artist"]);
    expect(fs.existsSync(profileSoulPath("director"))).toBe(true);
    expect(fs.existsSync(profileSoulPath("screenwriter"))).toBe(true);
    expect(fs.existsSync(profileSoulPath("art-director"))).toBe(true);
  });

  it("persists and formats the shared project style baseline", () => {
    saveProjectStyleSelection("project-1", {
      director: {
        kind: "director",
        name: "叙事写实",
        summary: "自然表演",
        biography: "",
        narrative: ["人物驱动"],
        camera: ["克制机位"],
        performance: [],
        colorAndLight: [],
        editingAndSound: [],
        productionRules: [],
      },
      customText: "冬季清晨的低饱和质感",
    });
    const prompt = readProjectStyleForPrompt("project-1");
    expect(prompt).toContain("叙事写实");
    expect(prompt).toContain("低饱和质感");
  });

  it("stores creator modes as role skills and injects only the active role mode", async () => {
    const base = {
      summary: "高反差黑白层次",
      biography: "公开资料摘要",
      narrative: ["人物视点"],
      camera: ["长焦压缩"],
      performance: [],
      colorAndLight: [],
      editingAndSound: [],
      productionRules: [],
    };
    saveProjectStyleSelection("project-1", {
      activeRoleProfiles: {
        cinematographer: { ...base, kind: "cinematographer", name: "示例摄影师", identityLabel: "中国摄影师", selfAddress: "摄影老师" },
      },
      roleLibraries: {
        cinematographer: [{ ...base, kind: "cinematographer", name: "示例摄影师", identityLabel: "中国摄影师", selfAddress: "摄影老师" }],
      },
    });
    const settings = await readRoleWorkspaceSettings("project-1", "cinematographer");
    expect(settings.skills.some((skill) => skill.name.startsWith("style-") && skill.content.includes("摄影老师"))).toBe(true);
    expect(readProjectStyleForPrompt("project-1", "cinematographer")).toContain("长焦压缩");
    expect(readProjectStyleForPrompt("project-1", "director")).not.toContain("长焦压缩");
  });

  it("deletes a creator mode, its skill, and clears the active selection", async () => {
    const profile = {
      kind: "screenwriter" as const, name: "示例编剧", summary: "结构优先", biography: "",
      narrative: [], camera: [], performance: [], colorAndLight: [], editingAndSound: [], productionRules: [],
    };
    saveProjectStyleSelection("project-1", {
      activeRoleProfiles: { screenwriter: profile },
      roleLibraries: { screenwriter: [profile] },
    });
    const selection = deleteProjectStyleProfile("project-1", "screenwriter", profile.name);
    expect(selection.roleLibraries?.screenwriter).toEqual([]);
    expect(selection.activeRoleProfiles?.screenwriter).toBeNull();
    expect((await readRoleWorkspaceSettings("project-1", "screenwriter")).skills.some((skill) => skill.name.startsWith("style-"))).toBe(false);
  });

  it("allows selecting the generic role without falling back to a legacy director mode", () => {
    const profile = {
      kind: "director" as const,
      name: "已有导演",
      summary: "已有方法",
      biography: "",
      narrative: [], camera: [], performance: [], colorAndLight: [], editingAndSound: [], productionRules: [],
    };
    saveProjectStyleSelection("project-1", { director: profile, directorLibrary: [profile] });
    saveProjectStyleSelection("project-1", { director: null, activeRoleProfiles: { director: null } });
    expect(readProjectStyleForPrompt("project-1", "director")).not.toContain("已有方法");
  });

  it("persists editable Soul and skills without legacy knowledge paths", async () => {
    await saveRoleWorkspaceSettings("project-1", "director", {
      soul: "自定义导演 Soul",
      skills: [{ name: "人物调度.md", content: "先判断人物动机。" }],
    });
    expect(await readRoleWorkspaceSettings("project-1", "director")).toMatchObject({
      soul: expect.stringContaining("自定义导演 Soul"),
      skills: [{ name: "人物调度.md", content: "先判断人物动机。" }],
    });
  });

  it("keeps Hermes role Wiki reading off by default and persists the opt-in", async () => {
    expect((await readRoleWorkspaceSettings("project-1", "director")).wikiReadEnabled).toBe(false);
    await saveRoleWorkspaceSettings("project-1", "director", { wikiReadEnabled: true });
    expect((await readRoleWorkspaceSettings("project-1", "director")).wikiReadEnabled).toBe(true);
  });

  it("skips an enabled empty Wiki and allows on-demand reads after a content page exists", async () => {
    const wiki = path.join(hermesHome, "wiki", "roles", profileNameForRole("director"));
    fs.mkdirSync(path.join(wiki, "concepts"), { recursive: true });
    fs.writeFileSync(path.join(wiki, "SCHEMA.md"), "# Schema\n", "utf8");
    fs.writeFileSync(path.join(wiki, "index.md"), "# Index\n\nTotal pages: 0\n", "utf8");
    fs.writeFileSync(path.join(wiki, "log.md"), "# Log\n", "utf8");
    await saveRoleWorkspaceSettings("project-1", "director", { wikiReadEnabled: true });

    expect(roleWikiHasContent("director")).toBe(false);
    expect(readRoleWikiPolicyPrompt("project-1", "director")).toContain('available="false"');
    expect(readRoleWikiPolicyPrompt("project-1", "director")).toContain("本轮跳过 Wiki");

    fs.writeFileSync(path.join(wiki, "concepts", "blocking.md"), "# 已确认的调度约束\n", "utf8");
    expect(roleWikiHasContent("director")).toBe(true);
    const policy = readRoleWikiPolicyPrompt("project-1", "director");
    expect(policy).toContain('available="true"');
    expect(policy).toContain("仅当当前任务需要");
    expect(policy).toContain("wiki_index");
    expect(policy).toContain("tool_search");
    expect(policy).toContain("这不代表 Wiki 不可用");
    expect(policy).toContain(roleWikiHome("director", hermesHome));
    expect(policy).not.toContain("每次");
  });

  it("uses the shared internal API by default and a complete custom API only when selected", async () => {
    process.env.OXLYC_ONBOARDING_AGENT_KEY = "shared-key"
    process.env.OXLYC_ONBOARDING_AGENT_BASE_URL = "https://shared.example/v1"
    process.env.OXLYC_ONBOARDING_AGENT_MODEL = "shared-model"
    expect(await resolveRoleApiRuntime("project-1", "director")).toMatchObject({ apiKey: "shared-key", model: "shared-model", provider: "custom" })
    await saveRoleWorkspaceSettings("project-1", "director", {
      apiMode: "custom",
      customApiType: "openai-compatible",
      customApiBaseUrl: "https://role.example/v1",
      customApiKey: "role-key",
      customApiModel: "role-model",
    })
    expect(await resolveRoleApiRuntime("project-1", "director")).toEqual({
      apiKey: "role-key",
      baseUrl: "https://role.example/v1",
      model: "role-model",
      provider: "custom",
    })
  })
});
