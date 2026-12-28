import { sourceText } from '../i18n/uiText'
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { BotProfile } from "./botProfileStore";
import { provisionBundledSkills } from "./bundledSkillProvision";

export const DRAMA_BOT_ID = "bot-jubao";
export const DRAMA_BOT_PROFILE = "oxlyc-bot-jubao";
export const DRAMA_SKILL_BUNDLE = ["drama-bot", "drama-skills", "剧宝"] as const;

export function newDramaBot(): BotProfile {
  const now = new Date().toISOString();
  return {
    id: DRAMA_BOT_ID, profile: DRAMA_BOT_PROFILE, name: "剧宝",
    title: sourceText('shortDramaAssistant'), description: sourceText('developIdeasIntoShortDramasAndComicsIncluding'),
    avatarDataUrl: "", avatarColor: "#dc5468", avatarShape: "blobatar:剧宝:cloud",
    soul: fs.readFileSync(path.join(app.getAppPath(), 'resources', 'drama-bot', 'SOUL.md'), 'utf8').trim(),
    skills: ["short-drama"], permanent: true, pinned: true, hidden: false,
    reasoningEffort: "medium", createdAt: now, updatedAt: now,
  };
}

/** Bundle upstream files and provenance so fresh installations work offline. */
export function provisionDramaSkills(home: string): void {
  provisionBundledBotSkills(home, ...DRAMA_SKILL_BUNDLE);
}

export function provisionBundledBotSkills(home: string, resource: string, provenance: string, name: string): void {
  provisionBundledSkills(path.join(app.getAppPath(), "resources", resource), home, provenance, name);
}
