import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { isSeq, parseDocument } from 'yaml';
import { releaseNativeSkillOwnership } from '../ai/hermes/nativeSkillOwnership';
import { hermesActiveProfile, hermesProfileHome, hermesRoot, ensureProfileDirs } from "../ai/hermes/hermesHome";
import {
  ensureRoleProfileApiKey,
} from "../ai/hermes/roleProfileSync";
import {
  ensureRoleApiServerDisabled,
  migrateLegacySkillAutoLoad,
} from "../ai/hermes/roleProfileConfig";
import { DRAMA_BOT_ID, DRAMA_BOT_PROFILE, DRAMA_SKILL_BUNDLE, newDramaBot, provisionDramaSkills, provisionBundledBotSkills } from "./dramaBot";

import { VISUAL_BOT_ID, VISUAL_BOT_PROFILE, newVisualDirectorBot } from "./visualDirectorBot";
import { installFreshBundledSkills } from './bundledSkillProvision';
import { provisionBlenderBot } from './blenderBot';
import { migrateBotPersona } from './botPersonaMigration';

export type BotProfile = {
  id: string;
  profile: string;
  name: string;
  title: string;
  description: string;
  avatarDataUrl: string;
  avatarColor: string;
  soul: string;
  skills: string[];
  /** Keep this BOT's skills local instead of inheriting the Hermes library. */
  localSkillsOnly?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  permanent?: boolean;
  avatarShape?: string;
  reasoningEffort: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
  createdAt: string;
  updatedAt: string;
};

type BotIndex = { version: 1; bots: BotProfile[] };

const INDEX_FILE = "oxlyc-bots-v1.json";
const BOT_MARKER = ".oxlyc-bot.json";
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
function indexPath(): string {
  return path.join(hermesRoot(), INDEX_FILE);
}

function readIndex(): BotIndex {
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath(), "utf8")) as Partial<BotIndex>;
    return {
      version: 1,
      bots: Array.isArray(parsed.bots) ? parsed.bots.filter((bot) => bot && SAFE_ID.test(String(bot.id || ""))) : [],
    };
  } catch {
    return { version: 1, bots: [] };
  }
}

function writeIndex(index: BotIndex): void {
  const file = indexPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.oxlyc-tmp`;
  fs.writeFileSync(temporary, JSON.stringify(index, null, 2) + "\n", "utf8");
  fs.renameSync(temporary, file);
}

function botById(id: string): BotProfile {
  const bot = readIndex().bots.find((item) => item.id === id);
  if (!bot) throw new Error("BOT 不存在");
  return bot;
}

function ensureBotConfig(bot: BotProfile, preserveSoul = false): void {
  const home = hermesProfileHome(bot.profile);
  ensureProfileDirs(home);
  releaseNativeSkillOwnership(home);
  fs.writeFileSync(path.join(home, BOT_MARKER), JSON.stringify({ id: bot.id, profile: bot.profile }) + "\n", "utf8");
  if (!preserveSoul) fs.writeFileSync(path.join(home, "SOUL.md"), bot.soul.trim() + "\n", "utf8");

  const configFile = path.join(home, "config.yaml");
  let config = "model:\n  default: \"\"\n";
  try { config = fs.readFileSync(configFile, "utf8"); } catch { /* first creation */ }
  config = ensureRoleApiServerDisabled(config);
  config = migrateLegacySkillAutoLoad(config);
  if (!fs.existsSync(configFile) && bot.skills.length) {
    const doc = parseDocument(config);
    const existing = doc.getIn(['skills', 'auto_load']);
    if (doc.errors.length || (existing !== undefined && !isSeq(existing))) throw new Error('BOT 技能加载配置无法解析，保留原配置');
    const names = isSeq(existing) ? existing.toJSON() as unknown[] : [];
    doc.setIn(['skills', 'auto_load'], [...new Set([...names, ...bot.skills])]);
    config = doc.toString({ lineWidth: 0 });
  }
  fs.writeFileSync(configFile, config.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n", "utf8");
  ensureRoleProfileApiKey(bot.profile);
}

const VISUAL_SKILL_BUNDLE = ["visual-director-bot", "ai-visual-director", "镜仔"] as const;

/** Finish one bundle at a time so large asset buffers do not overlap. */
export async function prepareFreshBotSkills(signal: AbortSignal): Promise<void> {
  for (const [profile, resource, provenance, name] of [
    [DRAMA_BOT_PROFILE, ...DRAMA_SKILL_BUNDLE],
    [VISUAL_BOT_PROFILE, ...VISUAL_SKILL_BUNDLE],
  ]) {
    const source = path.join(app.getAppPath(), 'resources', resource);
    await installFreshBundledSkills(source, hermesProfileHome(profile), provenance, name, signal);
  }
}

export function ensureBuiltinBotProfiles(): void {
  for (const profile of ['oxlyc', 'film-director', 'cinematographer', 'gaffer', 'production-designer', 'screenwriter', 'storyboard-artist', 'blender-u5927-u5e08', 'oxlyc-bot-jubao', 'oxlyc-bot-jingzai']) {
    migrateBotPersona(profile, hermesProfileHome(profile));
  }
  provisionBlenderBot();
  const index = readIndex();
  for (const defaults of [newDramaBot(), newVisualDirectorBot()]) {
    const existing = index.bots.find((bot) => bot.id === defaults.id);
    const bot = existing ? { ...existing, profile: defaults.profile, permanent: true } : defaults;
    const home = hermesProfileHome(bot.profile);
    // The native Profile is authoritative, including migrated or user-edited SOUL.
    const hasSoul = fs.existsSync(path.join(home, 'SOUL.md'));
    if (hasSoul) bot.soul = fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8').trim();
    if (bot.id === DRAMA_BOT_ID) provisionDramaSkills(home);
    else provisionBundledBotSkills(home, ...VISUAL_SKILL_BUNDLE);
    if (!fs.existsSync(path.join(home, "config.yaml"))) {
      // Inherit only the local model on first creation, never crew tool configuration.
      let model = 'model:\n  default: ""\n';
      try {
        const main = fs.readFileSync(path.join(hermesProfileHome(hermesActiveProfile()), "config.yaml"), "utf8");
        model = main.match(/^model:[^\n]*\n(?:[ \t]+[^\n]*\n|\n)*/m)?.[0] || model;
      } catch { /* a fresh machine can choose its model in BOT settings */ }
      fs.writeFileSync(path.join(home, "config.yaml"), model + "\nplatform_toolsets:\n  api_server:\n    - terminal\n    - file\n    - skills\n    - memory\nskills:\n  auto_load:\n" + defaults.skills.map((skill) => `    - ${skill}\n`).join(""), "utf8");
      const mainEnv = path.join(hermesProfileHome(hermesActiveProfile()), ".env");
      if (fs.existsSync(mainEnv) && !fs.existsSync(path.join(home, ".env"))) fs.copyFileSync(mainEnv, path.join(home, ".env"));
    }
    if (!existing || !hasSoul) ensureBotConfig(bot, hasSoul);
    if (!existing) index.bots.push(bot);
    else index.bots[index.bots.indexOf(existing)] = bot;
    if (!existing || existing.profile !== bot.profile || existing.permanent !== true || existing.soul !== bot.soul) writeIndex(index);
  }
}

export function ensureBotProfile(id: string): BotProfile {
  if (id === DRAMA_BOT_ID || id === VISUAL_BOT_ID) ensureBuiltinBotProfiles();
  const bot = botById(id);
  ensureBotConfig(bot);
  return bot;
}
