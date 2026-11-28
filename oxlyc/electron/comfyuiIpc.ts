// 本地 ComfyUI 域的全部 IPC 注册（从 main.ts 拆出，给 800 行门腾空间；后续 comfy 通道加这里，别回填 main.ts）。
// 通道语义：probe / reconcile 是异步网络问询（ipcMain.handle）；analyze 纯解析、import/update 落库（同步）。
// 本文件自身被 main.ts 惰性 require（registerIpc 时才载入），内部用静态 import 即可，不再层层 require。
import { ipcMain } from "electron";
import { probeComfyuiSystemStats } from "./comfyuiProbe";
import {
  analyzeComfyWorkflowText,
  analyzeComfyWorkflowTextSmart,
  importComfyWorkflowToCatalog,
  reconcileComfyWorkflowText,
  updateComfyWorkflowInCatalog,
} from "./catalog/comfyuiWorkflowImportStore";
import { fetchComfyuiTemplateDetail, fetchComfyuiTemplates } from "./comfyuiTemplates";
import { readCatalog } from "./catalog/catalogStore";
import { COMFYUI_VENDOR_KEY } from "./catalog/types";
import { listComfyuiPresets } from "./catalog/comfyuiPresets";
import { interruptComfyuiTask, unwatchComfyuiTask, watchComfyuiTask } from "./comfyuiProgressSocket";
import { registerComfyuiWorkflowIpc } from './comfyui/workflowIpc';
import { isMainWindowRecreationInProgress } from './window/mainWindowLifecycle';

type RegisterSyncIpc = (channel: string, handler: (...args: unknown[]) => unknown) => void;

export function registerComfyuiIpc(registerSyncIpc: RegisterSyncIpc): void {
  registerComfyuiWorkflowIpc(() => !isMainWindowRecreationInProgress());
  // 健康探测（接入卡启用/重检调用；直连 localhost /system_stats，不走系统代理）。
  ipcMain.handle("oxlyc:model-catalog:comfyui:probe", (_event, baseUrl: unknown) => probeComfyuiSystemStats(String(baseUrl || "")));
  // 自定义 workflow 导入（S3）：analyze 同步纯解析；reconcile 异步问本机 /object_info 对账缺节点/缺模型；
  // import/update 落库为用户自有 model+mapping。
  registerSyncIpc("oxlyc:model-catalog:comfyui:analyze-workflow", (text: unknown) => analyzeComfyWorkflowText(text));
  // 智能分析（T1）：界面格式自动借 ComfyUI 前端转 API 再分析——用户贴什么格式都吃。
  ipcMain.handle("oxlyc:model-catalog:comfyui:analyze-workflow-smart", (_e, text: unknown, vendorKey: unknown) =>
    analyzeComfyWorkflowTextSmart(text, vendorKey));
  ipcMain.handle("oxlyc:model-catalog:comfyui:reconcile-workflow", (_event, text: unknown, vendorKey: unknown) => reconcileComfyWorkflowText(text, vendorKey));
  registerSyncIpc("oxlyc:model-catalog:comfyui:import-workflow", (payload: unknown) => importComfyWorkflowToCatalog(payload));
  registerSyncIpc("oxlyc:model-catalog:comfyui:update-workflow", (payload: unknown) => updateComfyWorkflowInCatalog(payload));
  // 预置模板（S5）：静态清单，启用前经 reconcile 缺件闸、启用走既有 import 链。
  registerSyncIpc("oxlyc:model-catalog:comfyui:presets", () => listComfyuiPresets());
  // 模板库（T2）：读**用户自己 ComfyUI 里的**官方模板（几百个），我们零维护。
  const comfyBaseUrl = (vendorKey: unknown): string => {
    const key = String(vendorKey || "").trim() || COMFYUI_VENDOR_KEY;
    return String(readCatalog().vendors.find((v) => v.key === key)?.baseUrlHint || "");
  };
  ipcMain.handle("oxlyc:model-catalog:comfyui:templates", (_e, vendorKey: unknown) =>
    fetchComfyuiTemplates(comfyBaseUrl(vendorKey)));
  ipcMain.handle("oxlyc:model-catalog:comfyui:template-detail", (_e, name: unknown, vendorKey: unknown) =>
    fetchComfyuiTemplateDetail(comfyBaseUrl(vendorKey), String(name || "")));
  // ws 进度桥（P 轨）：提交后 watch 登记 prompt_id→节点，进度/预览经 oxlyc:tasks:comfyui:progress 推回；
  // interrupt = 遮罩取消按钮（/interrupt + /queue delete 双发 best-effort）。
  ipcMain.handle("oxlyc:tasks:comfyui:watch", (event, payload: unknown) =>
    watchComfyuiTask((payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>, event.sender.id));
  ipcMain.handle("oxlyc:tasks:comfyui:unwatch", (_event, promptId: unknown) => unwatchComfyuiTask(promptId));
  ipcMain.handle("oxlyc:tasks:comfyui:interrupt", (_event, promptId: unknown) => interruptComfyuiTask(promptId));
}
