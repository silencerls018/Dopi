import { ipcMain } from "electron";
import { z } from "zod";
import { projectDirById } from "../projects/repository";
import { blockingBatchRow, type BlockingBatchRow } from "../shared/blockingBatch";
import { readDramaDocument } from "../dramaAssets/libraryStore";
import type { DramaLibrary } from "../shared/drama/model";
import { prepareSceneBlocking, listPreparationSceneIds } from "./prepare";
import { startBlockingGeneration } from "./generationIpc";
import { inspectSceneBlocking } from "./store";

const key = z.string().trim().min(1).max(350);
const modelInput = z.object({
  kind: z.enum(["text_to_image", "image_edit"]),
  extras: z.record(z.unknown()),
  width: z.number().optional(),
  height: z.number().optional(),
  steps: z.number().optional(),
  cfgScale: z.number().optional(),
  seed: z.number().optional(),
});
const batch = z.object({
  projectId: key,
  vendor: key,
  modelKey: key,
  grantId: key,
  modelInputs: z.object({ A: modelInput.optional(), B: modelInput.optional() }).optional(),
  scenes: z
    .array(
      z.object({
        sceneId: key,
        revision: z.number().int().nonnegative(),
        slots: z
          .array(z.enum(["A", "B"]))
          .min(1)
          .max(2),
      }),
    )
    .min(1),
});
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

function projectRoot(id: string) {
  const root = projectDirById(key.parse(id));
  if (!root) throw new Error("找不到当前项目目录。");
  return root;
}
export function registerBlockingBatchIpc() {
  ipcMain.handle("oxlyc:blocking-batch:preview", async (_event, { projectId }: { projectId: string }) => {
    const root = projectRoot(projectId);
    const rows: BlockingBatchRow[] = [];
    const library = readDramaDocument(root, projectId, { readOnly: true }).document?.library as
      | DramaLibrary
      | undefined;
    const names = new Map(library?.scenes?.map((scene) => [scene.id, scene.name]));
    for (const sceneId of listPreparationSceneIds(root, projectId)) {
      try {
        rows.push({
          ...blockingBatchRow(sceneId, await prepareSceneBlocking(root, projectId, sceneId)),
          name: names.get(sceneId),
        });
      } catch (error) {
        rows.push({ sceneId, revision: 0, total: 0, missing: [], error: reason(error) });
      }
      // Free prompt preparation reads local scripts. Let pending progress and window events run between scenes.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return rows;
  });
  ipcMain.handle("oxlyc:blocking-batch:start", (_event, input: unknown) => {
    const { projectId, vendor, modelKey, grantId, scenes, modelInputs } = batch.parse(input);
    const root = projectRoot(projectId);
    return scenes.map(({ sceneId, revision, slots }) => {
      try {
        const state = blockingBatchRow(sceneId, inspectSceneBlocking(root, { projectId, sceneId }));
        if (state.error) throw new Error(state.error);
        const missing = state.missing.filter((slot) => slots.includes(slot));
        if (!missing.length) return { sceneId };
        if (state.revision !== revision) throw new Error("本场站位有更新，请刷新后补图。");
        startBlockingGeneration({ projectId, sceneId, vendor, modelKey, grantId, slots: missing, modelInputs });
        return { sceneId };
      } catch (error) {
        return { sceneId, error: reason(error) };
      }
    });
  });
}
