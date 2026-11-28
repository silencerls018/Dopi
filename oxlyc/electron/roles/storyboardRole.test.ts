import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { provisionStoryboardRole, STORYBOARD_ROLE_ID, STORYBOARD_SKILL_NAME } from "./storyboardRole";
import { sanitizeStandaloneStoryboardConfig } from "../ai/hermes/roleProfileConfig";
import { ensureRoleProfile, configureA2aForRoleProfiles } from "../ai/hermes/roleProfileSync";
import { listProjectRoleProfiles, readRoleWorkspaceSettings, setRoleProfileDirResolverForTests } from "./roleProfileStore";
import { CREW_DEPARTMENTS, VIDEO_FINAL_HANDOFF_DEPARTMENTS } from "../kanban/crewContractTypes";

describe("bundled independent storyboard artist", () => {
  let root: string;
  let previous: string | undefined;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-storyboard-"));
    previous = process.env.HERMES_HOME;
    process.env.HERMES_HOME = path.join(root, "新电脑 空格", "hermes");
    setRoleProfileDirResolverForTests(() => root);
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(path.join(dir, entry.name)).map((file) => path.join(entry.name, file)) : [entry.name]);

  it("installs every original file byte-for-byte on a fresh computer, without credentials or project data", () => {
    provisionStoryboardRole();
    const home = path.join(process.env.HERMES_HOME!, "profiles", STORYBOARD_ROLE_ID);
    const source = path.resolve("resources/standalone-storyboard/skills", STORYBOARD_SKILL_NAME);
    const target = path.join(home, "skills", STORYBOARD_SKILL_NAME);
    expect(files(target).sort()).toEqual(files(source).sort());
    for (const file of files(source)) expect(fs.readFileSync(path.join(target, file)).equals(fs.readFileSync(path.join(source, file)))).toBe(true);
    expect(fs.existsSync(path.join(home, ".env"))).toBe(false);
    const stamp = fs.statSync(path.join(target, "SKILL.md")).mtimeMs;
    provisionStoryboardRole();
    expect(fs.statSync(path.join(target, "SKILL.md")).mtimeMs).toBe(stamp);
  });

  it("keeps an edited storyboard persona while removing the old workflow injection", () => {
    provisionStoryboardRole();
    const soul = path.join(process.env.HERMES_HOME!, "profiles", STORYBOARD_ROLE_ID, "SOUL.md");
    const customized = '# 我的分镜师\n\n保留自己的表达方式。\n\n<!-- oxlyc-ai-crew-rules:start -->\n旧流程\n<!-- oxlyc-ai-crew-rules:end -->\n';
    fs.writeFileSync(soul, customized, 'utf8');
    provisionStoryboardRole();
    expect(fs.readFileSync(soul, 'utf8')).toBe('# 我的分镜师\n\n保留自己的表达方式。\n');
  });

  it('preserves user changes to the native storyboard skill during normal provisioning', () => {
    provisionStoryboardRole();
    const skill = path.join(process.env.HERMES_HOME!, 'profiles', STORYBOARD_ROLE_ID, 'skills', STORYBOARD_SKILL_NAME, 'SKILL.md');
    fs.writeFileSync(skill, '# My storyboard method\n');
    provisionStoryboardRole();
    expect(fs.readFileSync(skill, 'utf8')).toBe('# My storyboard method\n');
  });

  it("survives normal profile synchronization and remains outside the crew contract", () => {
    const role = listProjectRoleProfiles("new-project").find((item) => item.id === STORYBOARD_ROLE_ID)!;
    expect(role.name).toBe("分镜师");
    expect(ensureRoleProfile("new-project", role)).not.toBeNull();
    configureA2aForRoleProfiles("new-project");
    const settings = readRoleWorkspaceSettings("new-project", STORYBOARD_ROLE_ID);
    expect(settings.skills.filter((skill) => skill.name === `${STORYBOARD_SKILL_NAME}.md`)).toHaveLength(1);
    expect(Object.keys(settings.skills.find((skill) => skill.name === `${STORYBOARD_SKILL_NAME}.md`)!.references!)).toHaveLength(4);
    const config = fs.readFileSync(path.join(process.env.HERMES_HOME!, "profiles", STORYBOARD_ROLE_ID, "config.yaml"), "utf8");
    expect(config).not.toMatch(/^\s+- (kanban|a2a|session_search)\s*$/m);
    expect(config).toMatch(/^\s+- vision\s*$/m);
    expect(CREW_DEPARTMENTS).not.toContain(STORYBOARD_ROLE_ID);
    expect(VIDEO_FINAL_HANDOFF_DEPARTMENTS).not.toContain(STORYBOARD_ROLE_ID);
  });

  it("keeps standalone toolsets isolated when collaboration settings are reapplied", () => {
    const input = "platforms:\n  api_server:\n    enabled: false\n  a2a:\n    enabled: true\nplatform_toolsets:\n  api_server:\n    - kanban\n    - a2a\n    - session_search\n";
    const clean = sanitizeStandaloneStoryboardConfig(input);
    expect(clean).toContain("platforms:\n  api_server:\n    enabled: false");
    expect(clean).toContain("platform_toolsets:\n  api_server:\n    - vision");
    expect(clean).not.toMatch(/^\s+- (kanban|a2a|session_search)\s*$/m);
    expect(sanitizeStandaloneStoryboardConfig(clean)).toBe(clean);
  });

  it("fails clearly for an incomplete installation bundle", () => {
    expect(() => provisionStoryboardRole({ sourceDir: root })).toThrow("技能资源不完整");
  });
});
