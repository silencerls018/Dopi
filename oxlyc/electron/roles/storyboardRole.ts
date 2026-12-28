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
  const manifest = path.join(targetSkill, "SKILL.md");
  if (!fs.existsSync(manifest)) copy(skill, targetSkill);
  else {
    const upgrade = (relative: string, priorVersions: string[]) => {
      const installed = path.join(targetSkill, relative);
      if (fs.existsSync(installed)) {
        if (!fs.lstatSync(installed).isFile()) return;
        const digest = createHash('sha256').update(fs.readFileSync(installed, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
        if (!priorVersions.includes(digest)) return;
      }
      fs.mkdirSync(path.dirname(installed), { recursive: true });
      fs.copyFileSync(path.join(skill, relative), installed);
    };
    upgrade('references/scene-blocking.md', [
      '8ff23d208706f1e080a2df6e63b22daed4177de49b8537021afc9f89ebcdc4be',
      '47ffabddd0c7dc79265c38df1c55d9a5bbae447c34c8a6704dcfaa297a9672d4',
      'ecd5bc1f0f03da73650e27f9fce03d212decda0e7b997a98f8e45c43a80404f8',
      'adbebbace0552239836dfe202d955dc9e34aec279cda4b0c4957ef3d33265708',
      'ad121c87eb781eb5b0d4a76b4fceca9807bbe9212b2907e273cf7447f894c29a',
      '9fd7701121af4673f4a293ab98663e4c669fc7616103452564d976313f6030ff',
      '3e5a75a11206798b2a2f74ceccda160c90bbfbf15632c6d1347d6c491df7e9e7',
      '891584f0abeaf3775f08943b63b6b7882ba11352ac8241cf727decd763496844',
      '1875e5b94488a5ff4c5ec5d74a7a13dcd2f9332ad5866d72282a718ead4cebca',
      'cb67c6d0d3240e22c6bbb239904e7c453c44ab66b55c304f088fa884b3fbb868',
      'b040912aabd57f0f7b8e8096b0b2b1d842306fbe2af1643b1931e0c30831ceff',
      'd4cc0aae74baaa75dcca07c5119e8b6be9945400de225404968a24b6c70a4e86',
      '6fcafe4d0c91e82dd269f567f0065665c6dde4eb799f7f9107e0a976a4378faa',
      'b9831af8f4b6b8d930a70df41ed65d9e8bb659737368bdb30bbe870aa7376dfe',
    ]);
    upgrade('SKILL.md', [
      'f8fdc969981740fc81db4b834e7b80223b789b63e9ecc3f523354a117a3a4869',
      '1341292576973a3d5cf1a077b41ce5dc8281738990828f4c1455957df500663c',
      'ae169f19e8cc2aca5b1d22d6ef2d4c6f42072cb9a1468abb4ea6e6ce31c62a58',
      'a640dd6e548553fd6baf78fda40e59b47a65bd1e3077218a064304dd02d99457',
    ]);
  }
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
