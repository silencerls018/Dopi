import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { hermesProfileHome } from "../ai/hermes/hermesHome";
import { stripManagedCrewRules } from "../ai/hermes/aiCrewRules";
import { releaseNativeSkillOwnership } from '../ai/hermes/nativeSkillOwnership';

export const STORYBOARD_ROLE_ID = "storyboard-artist";
export const STORYBOARD_SKILL_NAME = "cinematic-storyboard-design";
export const STORYBOARD_EXPERTISE = "独立使用 cinematic-storyboard-design 完成剧本理解、镜头设计、制作型分镜绘制、实际图像验收及时间线镜头表。不参加剧组派工，不调用其他角色。";

/** Ship source assets, never this computer's runtime profile, credentials or memories. */
export function provisionStoryboardRole(options: { sourceDir?: string; homeDir?: string } = {}): void {
  const source = options.sourceDir ?? path.join(app.getAppPath(), "resources", "standalone-storyboard");
  const skill = path.join(source, "skills", STORYBOARD_SKILL_NAME);
  for (const file of ["SKILL.md", "LICENSE", "references/cinematic-language.md", "references/action-cinematography.md", "references/visual-production.md", "references/deliverable-schema.md"]) {
    if (!fs.existsSync(path.join(skill, file))) throw new Error(`分镜师内置技能资源不完整：${file}`);
  }
  const home = hermesProfileHome(STORYBOARD_ROLE_ID, options.homeDir);
  releaseNativeSkillOwnership(home);
  const copy = (from: string, to: string): void => {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const input = path.join(from, entry.name);
      const output = path.join(to, entry.name);
      if (entry.isSymbolicLink()) throw new Error("分镜师资源不允许符号链接");
      if (entry.isDirectory()) copy(input, output);
      else if (entry.isFile()) {
        const data = fs.readFileSync(input);
        if (!fs.existsSync(output) || !fs.readFileSync(output).equals(data)) fs.writeFileSync(output, data);
      }
    }
  };
  const targetSkill = path.join(home, "skills", STORYBOARD_SKILL_NAME);
  // Existing native skills are user-owned. Explicit restoration uses the bundled defaults.
  if (!fs.existsSync(path.join(targetSkill, "SKILL.md"))) copy(skill, targetSkill);
  const soul = path.join(home, "SOUL.md");
  const bundledSoul = fs.readFileSync(path.join(source, "SOUL.md"), "utf8");
  if (!fs.existsSync(soul)) fs.writeFileSync(soul, bundledSoul, "utf8");
  else {
    const current = fs.readFileSync(soul, "utf8");
    const persona = stripManagedCrewRules(current);
    const digest = createHash("sha256").update(persona.trim().replace(/\r\n/g, "\n")).digest("hex");
    // Replace only the exact former bundled SOUL; preserve any user edits.
    if (digest === "b9ec3e75ece8a19d082aada49640b4fd10a93e7c8a50bfc5d7511876b76fa46e") {
      fs.writeFileSync(soul, bundledSoul, "utf8");
    } else if (persona !== current) fs.writeFileSync(soul, persona, "utf8");
  }
}
