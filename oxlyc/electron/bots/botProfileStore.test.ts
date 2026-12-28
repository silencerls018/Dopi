import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureBuiltinBotProfiles, prepareFreshBotSkills, ensureBotProfile, type BotProfile } from './botProfileStore';
import { newDramaBot } from './dramaBot';

describe("botProfileStore", () => {
  let temporaryHome = "";
  let previousHermesHome: string | undefined;

  beforeEach(() => {
    temporaryHome = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-bot-store-"));
    previousHermesHome = process.env.HERMES_HOME;
    process.env.HERMES_HOME = temporaryHome;
  });

  afterEach(() => {
    if (previousHermesHome === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = previousHermesHome;
    fs.rmSync(temporaryHome, { recursive: true, force: true });
  });

  function readBots(): BotProfile[] { return JSON.parse(fs.readFileSync(path.join(temporaryHome, 'oxlyc-bots-v1.json'), 'utf8')).bots; }
  function writeBots(bots: BotProfile[]) { fs.writeFileSync(path.join(temporaryHome, 'oxlyc-bots-v1.json'), JSON.stringify({ version: 1, bots })); }

  it('preserves native skills and user settings while resuming a historical custom bot', () => {
    const bot = { ...newDramaBot(), id: 'custom-bot', profile: 'custom-bot', name: '莉拉', skills: ['acting', 'cinedance-higgsfield', 'lira'] };
    writeBots([bot]);
    const home = path.join(temporaryHome, 'profiles', bot.profile);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  default: test\nskills:\n  external_dirs:\n    - /old/global/skills\n  auto_load: [native-skill, acting, cinedance-higgsfield, lira]\n  disabled: []\nmemory:\n  enabled: true\n');
    ensureBotProfile(bot.id);
    const config = fs.readFileSync(path.join(home, 'config.yaml'), 'utf8');
    expect(config).toContain('/old/global/skills');
    expect(config).not.toContain('project_discovery: false');
    for (const skill of ['native-skill', 'acting', 'cinedance-higgsfield', 'lira']) expect(config).toContain(skill);
    expect(config).toContain('memory:\n  enabled: true');
    expect(config.match(/^skills:/gm)).toHaveLength(1);
    expect(fs.existsSync(path.join(home, '.no-bundled-skills'))).toBe(false);
  });

  it("provisions the permanent bot offline, repairs missing skills and preserves user data", async () => {
    ensureBuiltinBotProfiles();
    const bot = readBots().find((item) => item.id === "bot-jubao")!;
    expect(bot.name).toBe("剧宝");
    expect(bot.permanent).toBe(true);
    const home = path.join(temporaryHome, "profiles", bot.profile);
    const skill = path.join(home, "skills", "short-drama-write", "SKILL.md");
    expect(fs.existsSync(skill)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(home, "drama-skills-source.json"), "utf8")).skills).toHaveLength(10);
    fs.writeFileSync(path.join(home, "memories", "keep.txt"), "memory");
    fs.unlinkSync(skill);
    writeBots(readBots().map(item => item.id === bot.id ? { ...item, name: "我的剧宝", permanent: false } : item));
    ensureBuiltinBotProfiles();
    expect(readBots()).toHaveLength(2);
    expect(readBots()[0].name).toBe("我的剧宝");
    expect(readBots()[0].permanent).toBe(true);
    expect(fs.existsSync(skill)).toBe(true);
    expect(fs.readFileSync(path.join(home, "memories", "keep.txt"), "utf8")).toBe("memory");
    expect(fs.existsSync(home)).toBe(true);
  });

  it('prepares a missing profile alongside a historical profile with a damaged index', async () => {
    const drama = path.join(temporaryHome, 'profiles', 'oxlyc-bot-jubao');
    const visual = path.join(temporaryHome, 'profiles', 'oxlyc-bot-jingzai');
    fs.mkdirSync(path.join(drama, 'skills', 'short-drama'), { recursive: true });
    fs.writeFileSync(path.join(temporaryHome, 'oxlyc-bots-v1.json'), '{');
    fs.writeFileSync(path.join(drama, 'SOUL.md'), 'my identity\r\n');
    fs.writeFileSync(path.join(drama, 'skills', 'short-drama', 'SKILL.md'), 'my workflow');
    await prepareFreshBotSkills(new AbortController().signal);
    expect(fs.readdirSync(drama).sort()).toEqual(['SOUL.md', 'skills']);
    expect(fs.existsSync(path.join(visual, 'skills', 'ai-visual-director', 'SKILL.md'))).toBe(true);
    ensureBuiltinBotProfiles();
    expect(readBots()).toHaveLength(2);
    expect(readBots().find(bot => bot.id === 'bot-jubao')?.soul).toBe('my identity');
    expect(fs.readFileSync(path.join(drama, 'SOUL.md'), 'utf8')).toBe('my identity\r\n');
    expect(fs.readFileSync(path.join(drama, 'skills', 'short-drama', 'SKILL.md'), 'utf8')).toBe('my workflow');
    expect(fs.existsSync(path.join(drama, 'skills', 'short-drama-write', 'SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(visual, 'config.yaml'))).toBe(true);
  });

  it('preserves edited builtin personas and skills across ordinary startup', () => {
    ensureBuiltinBotProfiles();
    for (const [profile, skill] of [['oxlyc-bot-jubao', 'short-drama'], ['oxlyc-bot-jingzai', 'ai-visual-director']]) {
      const home = path.join(temporaryHome, 'profiles', profile);
      fs.writeFileSync(path.join(home, 'SOUL.md'), '# My identity');
      fs.writeFileSync(path.join(home, 'skills', skill, 'SKILL.md'), '# My workflow');
    }
    ensureBuiltinBotProfiles();
    for (const [profile, skill] of [['oxlyc-bot-jubao', 'short-drama'], ['oxlyc-bot-jingzai', 'ai-visual-director']]) {
      const home = path.join(temporaryHome, 'profiles', profile);
      expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('# My identity');
      expect(fs.readFileSync(path.join(home, 'skills', skill, 'SKILL.md'), 'utf8')).toBe('# My workflow');
    }
  });

  it("installs Jingzai independently and preserves committed visual state", async () => {
    ensureBuiltinBotProfiles();
    const bots = readBots();
    const bot = bots.find((item) => item.id === "bot-jingzai")!;
    expect(bot.name).toBe("镜仔");
    expect(bot.permanent).toBe(true);
    const home = path.join(temporaryHome, "profiles", bot.profile);
    const skillRoot = path.join(home, "skills", "ai-visual-director");
    expect(fs.existsSync(path.join(skillRoot, "sub-skills", "create", "SKILL.md"))).toBe(true);
    expect(fs.readFileSync(path.join(home, "config.yaml"), "utf8")).toContain("    - ai-visual-director");
    expect(fs.existsSync(path.join(home, "skills", "short-drama"))).toBe(false);
    const state = path.join(skillRoot, "state", "lock-state.md");
    fs.writeFileSync(state, "user confirmed state");
    const reference = path.join(skillRoot, "templates", "character-sheet.md");
    fs.unlinkSync(reference);
    ensureBuiltinBotProfiles();
    expect(fs.readFileSync(state, "utf8")).toBe("user confirmed state");
    expect(fs.existsSync(reference)).toBe(true);
    expect(readBots()).toHaveLength(2);
    expect(fs.existsSync(home)).toBe(true);
  });
});
