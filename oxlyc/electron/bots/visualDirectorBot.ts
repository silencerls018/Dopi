import { sourceText } from '../i18n/uiText'
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { BotProfile } from "./botProfileStore";

export const VISUAL_BOT_ID = "bot-jingzai";
export const VISUAL_BOT_PROFILE = "oxlyc-bot-jingzai";

export function newVisualDirectorBot(): BotProfile {
  const now = new Date().toISOString();
  return {
    id: VISUAL_BOT_ID, profile: VISUAL_BOT_PROFILE, name: "镜仔",
    title: sourceText('visualDirectorAssistant'), description: sourceText('turnStoriesIntoCharacterDesignsScenesStoryboardsAnd'),
    avatarDataUrl: "", avatarColor: "#268bd2", avatarShape: "blobatar:镜仔:round",
    soul: fs.readFileSync(path.join(app.getAppPath(), 'resources', 'visual-director-bot', 'SOUL.md'), 'utf8').trim(),
    skills: ["ai-visual-director"], permanent: true, pinned: true, hidden: false,
    reasoningEffort: "medium", createdAt: now, updatedAt: now,
  };
}
