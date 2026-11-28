import type {
  CreateProductionRunInput,
  ProductionRun,
  ProductionRunSummary,
  RunCommand,
  RunCommandResult,
  RunEvent,
} from "../../electron/productionRun/productionRunTypes";

export type ProductionRunProjection = ProductionRun;

export type DesktopProductionRunBridge = {
  exportSceneClips?: (request: import('../../electron/shared/sceneVideoExport').SceneVideoExportRequest) => Promise<import('../../electron/shared/sceneVideoExport').SceneVideoExportResult>;
  list: (projectId: string) => Promise<ProductionRunSummary[]>;
  read: (projectId: string, runId: string) => Promise<ProductionRunProjection | null>;
  createDraft: (input: Pick<CreateProductionRunInput, "projectId" | "playbook" | "origin">) => Promise<ProductionRunProjection>;
  command: (projectId: string, runId: string, command: RunCommand) => Promise<RunCommandResult>;
  events: (projectId: string, runId: string, afterCursor: number) => Promise<RunEvent[]>;
};
