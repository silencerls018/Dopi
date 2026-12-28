import { ipcMain } from "electron";
import { registerSyncIpc } from "../syncIpc";
import { readMcpInfo, installMcp, uninstallMcp } from "./mcpConfig";
import { verifyMcp, verifyMcpTemplate } from "./mcpVerify";
import { readGenerationActivity } from "./rendererBridge";
import { GENERATION_ACTIVITY_CHANNEL } from "../shared/canvasGenerationDelivery";

interface CapabilityContext {
  setActiveCapabilityProject(projectId: string): void;
  getActiveCapabilityProjectId(): string;
  getActiveCapabilityPort(): number | null;
}

export function registerCapabilityIpc(context: CapabilityContext): void {
  const { setActiveCapabilityProject, getActiveCapabilityProjectId, getActiveCapabilityPort } = context;
  // 能力核 A/B 守卫：renderer 在打开/切换/关闭项目时上报当前打开的 projectId，
  // 让外部调用拒绝直写「正在窗口里编辑」的工程（防内存 store 回盘覆盖，见 capabilityCore/rpcServer）。
  ipcMain.on("oxlyc:capability:active-project", (_event, projectId: unknown) =>
    setActiveCapabilityProject(String(projectId || "")),
  );
  // 「接入 AI 编程助手」卡：读接入状态/配置片段 + 一键写入/撤销 ~/.claude.json 的 mcpServers.oxlyc。
  registerSyncIpc("oxlyc:capability:mcp-info", () => readMcpInfo(getActiveCapabilityPort()));
  ipcMain.handle("oxlyc:capability:mcp-info-async", () => readMcpInfo(getActiveCapabilityPort()));
  ipcMain.handle(GENERATION_ACTIVITY_CHANNEL, readGenerationActivity);
  ipcMain.handle('oxlyc:capability:resolve-pending-shot-blocking', async (_event, projectId:string, canvasId:string, imageId:string) => {
    if (!projectId || projectId !== getActiveCapabilityProjectId() || ![canvasId,imageId].every(id => typeof id === 'string' && id.trim() && id.length <= 200))
      throw new Error('找不到当前项目中的站位图。');
    const { createRendererGateway } = await import('./gateway');
    const { resolvePendingShotBlocking } = await import('./resolvePendingShotBlocking');
    await resolvePendingShotBlocking(createRendererGateway(projectId),projectId,canvasId,imageId);
  });
  ipcMain.handle('oxlyc:capability:validate-adopted-shot-base', async (_event, projectId: string, canvasId: string,
    videoId: string, imageId: string, deliveryId: string) => {
    if (![projectId, canvasId, videoId, imageId, deliveryId].every(id => typeof id === 'string' && id.trim() && id.length <= 200))
      throw new Error('缺少核对已采用站位底图所需的项目、画布或交付记录。');
    const { validateAdoptedShotBase } = await import('./adoptShotDelivery');
    return validateAdoptedShotBase(projectId, canvasId, videoId, imageId, deliveryId);
  });
  ipcMain.handle('oxlyc:capability:retry-generation', async (_event, input: { projectId: string; canvasId: string; deliveryId: string }) => {
    const { generationTask } = await import('./generationTask');
    const { createRendererGateway } = await import('./gateway');
    const { fetchTaskResult } = await import('../runtime');
    if (!input?.projectId || input.projectId !== getActiveCapabilityProjectId()) throw new Error('请返回原项目找回结果。');
    const { projectId, canvasId, deliveryId } = input;
    const scope = { projectId, canvasId, gateway: createRendererGateway(projectId), fetchTaskResult };
    // Continue an accepted order at most once. Only a durable batch can be delivered.
    let receipt = await generationTask(scope, { action: 'check', deliveryId });
    if (receipt.actions.includes('deliver') && getActiveCapabilityProjectId() === projectId) {
      receipt = await generationTask(scope, { action: 'deliver', deliveryId, nodeId: receipt.nodeId });
    }
    return receipt.status === 'delivered' ? { ...receipt, status: 'succeeded' } : { ...receipt, error: receipt.message };
  });
  registerSyncIpc("oxlyc:capability:mcp-install", installMcp);
  registerSyncIpc("oxlyc:capability:mcp-uninstall", uninstallMcp);
  // 对照注册项与自检共用内置启动器。手动接入的客户端只验证模板，不读取它的配置。
  ipcMain.handle("oxlyc:capability:mcp-verify", (_event, client: unknown) =>
    verifyMcp(typeof client === "string" ? client : undefined),
  );
  ipcMain.handle("oxlyc:capability:mcp-verify-template", (_event, policy: unknown) => verifyMcpTemplate(policy));
}
