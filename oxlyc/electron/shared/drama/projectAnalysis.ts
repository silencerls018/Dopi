import type { DramaSkillSource } from "../dramaSkill";
import type { CanvasAssistantAttachment } from "../canvasAttachments";
import type { PromptProfile } from "./originalBreakdownMerge";

export type AnalysisStatus = "collecting" | "analysis" | "ready" | "published";
export type AnalysisImportGuard = { taskId: string; revision: number };
export type ProjectAnalysisSummary = {
  taskId: string;
  status: AnalysisStatus;
  mode: "analysis" | "full";
  scope: string;
  scriptTitle?: string;
  promptSource: string;
  total: number;
  completed: number;
  revision: number;
  updatedAt: number;
  error?: string;
  promptFile?: import("./promptMarkdown").DramaPromptFile;
};
export type AnalysisDetail = ProjectAnalysisSummary & {
  script: string;
  raw: Record<string, unknown> | null;
  source?: DramaSkillSource;
  writing?: {
    skillId: string;
    promptSkillId?: string;
    bound?: import("../dramaSkill").BoundWritingSkill;
    rules: string;
    profile: PromptProfile;
    attachments?: CanvasAssistantAttachment[];
  };
};
