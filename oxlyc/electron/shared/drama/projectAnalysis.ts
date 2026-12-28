import type { DramaSkillSource } from "../dramaSkill";
import type { CanvasAssistantAttachment } from "../canvasAttachments";
import type { PromptProfile } from "./originalBreakdownMerge";

export type AnalysisStatus = "collecting" | "analysis" | "ready" | "published";
export function analysisDeliveryStatus(status: unknown): string | undefined {
  if (status === "analysis") return "分析草稿待审核，可在全剧资产库直接建卡入库，提示词可留空，也可先补写。";
  if (status === "ready") return "工作稿已通过校验，待入库。请在全剧资产库预览并确认。";
  if (status === "published") return "本次拆解成果已入库。";
}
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
  /** List metadata only. An older attempt is still readable and resumable by its own taskId. */
  supersededByTaskId?: string;
  error?: string;
  nextUnitLabel?: string;
  finalReviewError?: string;
  promptFile?: import("./promptMarkdown").DramaPromptFile;
};
export type AnalysisDetail = ProjectAnalysisSummary & {
  isWhole?: boolean;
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
