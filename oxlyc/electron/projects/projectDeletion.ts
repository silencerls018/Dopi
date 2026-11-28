import { listActiveAgentWork, stopActiveAgentWork } from "../ai/hermes/agentChatIpc";
import { removeProjectBoard, stopProjectBoardWorkers } from "../kanban/projectBoard";
import { deleteProject } from "./repository";
import { stopNativeCanvasWork } from '../ai/nativeCanvas/activity';

export type ProjectDeleteResult = { id: string; deleted: boolean; preservedPath?: string; stoppedTasks: number; boardDeleted: boolean };

export async function deleteProjectWithCleanup(projectId: string): Promise<ProjectDeleteResult> {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  let stoppedTasks = stopProjectBoardWorkers(id);
  stoppedTasks += stopNativeCanvasWork(id);
  for (const work of listActiveAgentWork().filter((item) => item.projectId === id)) {
    stoppedTasks += stopActiveAgentWork(id, work.roleId, true);
  }
  // The original folder is the retained copy. No selective archive, move or
  // recursive deletion can omit imported media or files with unknown formats.
  const result = deleteProject(id);
  const boardDeleted = removeProjectBoard(id);
  return { ...result, stoppedTasks, boardDeleted };
}
