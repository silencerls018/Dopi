import { listNativeCanvasSkills } from "../ai/nativeCanvas/skills";
import { hiddenInstalledWritingSkills, projectWritingSelection } from "./writingSettings";
import { isDirectoryWritingSkill, listDirectoryWritingSkills } from "./writingDirectory";

type WritingChoice = { id: string; name: string; displayName?: string; description?: string; source: string; fileName?: string };
const tableRules: WritingChoice = { id: "", name: "按总表规则写词", source: "总表" };

function installedWritingChoices(): WritingChoice[] {
  const hidden = new Set(hiddenInstalledWritingSkills());
  return [
    ...listDirectoryWritingSkills().map(({ id, name, description, fileName }) => ({ id, name, description, fileName, source: "写词目录" })),
    ...listNativeCanvasSkills().filter(s => s.source === "user" && s.name !== "drama-master-table" && !hidden.has(s.id))
      .map(({ id, name, displayName, description }) => ({ id, name, ...(displayName && { displayName }), description, source: "画布技能库" })),
  ];
}

export function projectWritingOptions(root: string, projectId: string, askWhatToDeliver = false) {
  const setting = projectWritingSelection(root, projectId);
  const installed = installedWritingChoices();
  const choices = [...installed, tableRules];
  const preferred = choices.find(choice => choice.id === (setting.projectDefault || ""));
  const unavailable = setting.unavailable || !preferred;
  const choiceRequired = unavailable || ((askWhatToDeliver || !setting.hasWritingSelection) && installed.length > 1)
    ? { status: "writing_skill_required" as const, choices, projectDefault: unavailable ? null : preferred.id,
        hasWritingSelection: setting.hasWritingSelection,
        guide: (unavailable ? "先前的写词 Skill 已不可用。" : "") +
          "请列出全剧资产库当前可用的写词选项，同名项注明来源或文件名。等用户选定后，用所选 id 作为 promptSkill 重试。" }
    : undefined;
  return { ...setting, choices, preferred: unavailable ? undefined : preferred, choiceRequired };
}

export function resolveWritingId(value: string) {
  if (!value || isDirectoryWritingSkill(value)) return value;
  if (value.startsWith("user:")) {
    if (hiddenInstalledWritingSkills().includes(value)) throw new Error("所选写词 Skill 已移除。");
    return value;
  }
  const found = installedWritingChoices().filter(s => s.name === value || s.fileName === value);
  if (found.length !== 1)
    throw new Error("无法唯一确定提示词 Skill「" + value + "」。请从资产库写词设置选择已导入的 Skill。");
  return found[0].id;
}
