import { parentPort, workerData } from "node:worker_threads";
import { listWorkspaceFiles } from "./workspaceFileIndex";

// The main process supplies the verified root. Keep the exact same traversal,
// media-pointer checks, file limits and sorting as the synchronous reader.
parentPort!.postMessage(listWorkspaceFiles(workerData));
