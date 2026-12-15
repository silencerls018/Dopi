import type { SceneBlockingSnapshot } from "./sceneBlocking";
export type BlockingBatchSlot = "A" | "B";
export type BlockingBatchRow = {
  sceneId: string;
  name?: string;
  revision: number;
  total: number;
  missing: BlockingBatchSlot[];
  error?: string;
};
export type BlockingBatchRequest = {
  projectId: string;
  vendor: string;
  modelKey: string;
  grantId: string;
  modelInputs?: import("./blockingGeneration").BlockingModelInputs;
  scenes: { sceneId: string; revision: number; slots: BlockingBatchSlot[] }[];
};
export type BlockingBatchBridge = {
  preview(request: { projectId: string }): Promise<BlockingBatchRow[]>;
  start(request: BlockingBatchRequest): Promise<{ sceneId: string; error?: string }[]>;
};

export function blockingBatchRow(sceneId: string, state: SceneBlockingSnapshot): BlockingBatchRow {
  const slots: BlockingBatchSlot[] = state.record?.movement.trim() ? ["A", "B"] : ["A"];
  return {
    sceneId,
    revision: state.record?.revision ?? 0,
    total: slots.length,
    missing: slots.filter((slot) => !(slot === "A" ? state.readyA : state.readyB)),
    ...(state.sourceIssue && { error: state.sourceIssue }),
  };
}
