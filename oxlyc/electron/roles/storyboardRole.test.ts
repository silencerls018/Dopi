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

  it('upgrades all standard blocking guides to optional line art while retaining a locally authored guide', () => {
    provisionStoryboardRole();
    const guide = path.join(process.env.HERMES_HOME!, 'profiles', STORYBOARD_ROLE_ID, 'skills', STORYBOARD_SKILL_NAME, 'references', 'scene-blocking.md');
    const bundled = fs.readFileSync(guide, 'utf8');
    const prior = fs.readFileSync(path.resolve('tests/fixtures/scene-blocking-guide-before-line-art.md'), 'utf8').replace(/\r\n/g, '\n');
    const requiredFrames = fs.readFileSync(path.resolve('tests/fixtures/scene-blocking-guide-with-required-frames.md'), 'utf8').replace(/\r\n/g, '\n');
    expect(bundled).toContain('普通 `@` 图片参考标明起始站位图和结束站位图');
    expect(bundled).toContain('只有用户明确要求生成站位图时，才为指定范围建图节点');
    const beforeShotWorkflow = fs.readFileSync(path.resolve('tests/fixtures/scene-blocking-guide-before-shot-workflow.md'), 'utf8').replace(/\r\n/g, '\n');
    const textOnly = beforeShotWorkflow.replace(/本镜启用站位图引用时，在视频的「素材引用」段分别用普通 [^\r\n]*/u,
      '实拍分镜图和视频接收本镜的空间描述。素材编号 `@图N` 对应实际发送的造型、场景等参考图。站位记录通过场次和阶段关联，不要求用户移除图片或手工调整编号。').replace(/\r\n/g, '\n');
    const beforeModelSelection = fs.readFileSync(path.resolve('tests/fixtures/scene-blocking-guide-before-model-selection.md'), 'utf8').replace(/\r\n/g, '\n');
    const beforeOpeningNotice = beforeModelSelection.replace(/^开始或重新生成前，查项目已启用的图片模型。[^\n]*\n\n/mu,'');
    expect(bundled).toContain('中途入画的人从出场时定位，开场保持原状');
    expect(bundled).toContain('仅在缺少连续性段且有本镜可用的站位文字时');
    expect(bundled).toContain('「资产引用」「素材引用」或「图片参考」');
    expect(bundled).toContain('在该栏末尾空一行，独占一行写 `【人物站位参考图｜严禁入镜】`');
    expect(bundled).toContain('无法确定图片引用栏时，在整篇提示词末尾空一行，放入整个小节');
    expect(bundled).toContain('标题下换行，每张图单独一行，先放实际的 `@` 图片引用，空一格写');
    const beforeSection = bundled.replace(/\r\n/g, '\n')
      .replace(/\n\n只有本镜实际引用站位图时，[^\n]*?空一格写/u, '引用站位图时，在「素材引用」里每张图单独一行，先放实际的 `@` 图片引用，紧接着写')
      .replace('写入对应视频节点的站位说明', '写在对应视频节点的「素材引用」段末')
      .replace('在站位图小节分别用普通', '在视频的「素材引用」段分别用普通');
    const beforeContinuity = beforeSection.replace(/^已有 `\[场景与动作连续性\]` 时，[^\n]*\n\n/mu, '')
      .replace('仅在缺少连续性段且有本镜可用的站位文字时', '有本镜可用的站位文字时');
    expect(bundled).toContain('严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。');
    const beforeBan = beforeSection.replace(/引用站位图时，在「素材引用」里每张图单独一行，[^\n]*?保留线色与姓名的对照。/u,
      '引用站位图时，在「素材引用」保留 `@` 图片、线色与姓名的对照和一句说明。');
    for (const version of [prior.split('\n\n定人时')[0] + '\n', prior, requiredFrames, textOnly, beforeShotWorkflow, beforeOpeningNotice, beforeModelSelection, beforeContinuity, beforeBan, beforeSection]) {
      fs.writeFileSync(guide, version.replace(/\n/g, '\r\n'));
      provisionStoryboardRole();
      expect(fs.readFileSync(guide, 'utf8')).toBe(bundled);
    }
    expect(bundled).toMatch(/45° 斜俯拍全图线稿/);
    expect(bundled).toContain('灰墨线');
    expect(bundled).toContain('人体内部留白');
    expect(bundled).toContain('尚无适用站位时按剧本继续');
    expect(bundled).toContain('在 read 中按 nextOffset 读到场末');
    expect(bundled).toContain('图上唯一的文字是此刻人物的姓名或职务');
    expect(bundled).toContain('本场标题、地点说明和这一时刻的动作');
    fs.writeFileSync(guide, prior + '\n我自己的站位写词规则。\n');
    provisionStoryboardRole();
    expect(fs.readFileSync(guide, 'utf8')).toContain('我自己的站位写词规则。');
  });

  it('upgrades the standalone line-art entry in an untouched manifest without rewriting the nine-panel storyboard workflow', () => {
    provisionStoryboardRole();
    const skill = path.join(process.env.HERMES_HOME!, 'profiles', STORYBOARD_ROLE_ID, 'skills', STORYBOARD_SKILL_NAME, 'SKILL.md');
    const bundled = fs.readFileSync(skill, 'utf8');
    const oldEntry = '用户要求逐场人物站位、调度前后图或站位提示词时，执行[单幅场次站位](references/scene-blocking.md)，用项目站位工具交付到对应场次。其余完整分镜工作按下述九宫格流程。';
    expect(bundled).toContain('设计人物站位、检查逐镜接戏或写站位提示词时，按用户指定的镜头交付文字');
    const lastEntry = '用户要求逐场人物站位、逐镜接戏、调度前后图或站位提示词时，按[独立站位图](references/scene-blocking.md)写成单幅 45° 斜俯拍全图线稿。场地取灰线，人物沿用固定姓名与线色，保持连续镜头的地标、朝向和间距。用项目站位工具交付到对应场次。其余完整分镜工作按下述九宫格流程。';
    for (const earlier of [oldEntry,lastEntry]) {
      fs.writeFileSync(skill, bundled.replace(/^设计人物站位.*$/mu, earlier));
      provisionStoryboardRole();
      expect(fs.readFileSync(skill, 'utf8')).toBe(bundled);
    }
  });

  it("survives normal profile synchronization and remains outside the crew contract", async () => {
    const role = listProjectRoleProfiles("new-project").find((item) => item.id === STORYBOARD_ROLE_ID)!;
    expect(role.name).toBe("分镜师");
    expect(await ensureRoleProfile("new-project", role)).not.toBeNull();
    await configureA2aForRoleProfiles("new-project");
    const settings = await readRoleWorkspaceSettings("new-project", STORYBOARD_ROLE_ID);
    expect(settings.skills.filter((skill) => skill.name === `${STORYBOARD_SKILL_NAME}.md`)).toHaveLength(1);
    expect(Object.keys(settings.skills.find((skill) => skill.name === `${STORYBOARD_SKILL_NAME}.md`)!.references!)).toHaveLength(5);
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
