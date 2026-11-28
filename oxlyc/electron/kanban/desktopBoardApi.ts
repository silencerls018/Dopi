import { ipcMain } from "electron";
import { hermesRuntimeManager } from "../ai/hermes/runtimeManager";
import { hermesActiveProfile } from "../ai/hermes/hermesHome";
import type { HermesDesktopApiRequest } from "../ai/hermes/client";

export function normalizeBoardApiRequest(value: unknown): HermesDesktopApiRequest {
  const input = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const raw = String(input.path || "");
  const url = new URL(raw, "http://localhost");
  if (
    !raw.startsWith("/api/plugins/kanban/") ||
    url.origin !== "http://localhost" ||
    !url.pathname.startsWith("/api/plugins/kanban/") ||
    /[\\\r\n]/.test(raw) ||
    /%2e|%2f|%5c/i.test(raw)
  ) {
    throw new Error("无效的 Hermes 看板 API 路径");
  }
  const method = String(input.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error("不支持的看板请求方法");
  return {
    path: url.pathname + url.search,
    method: method as HermesDesktopApiRequest["method"],
    ...(input.body === undefined ? {} : { body: input.body }),
  };
}

export function registerDesktopBoardApi(): void {
  ipcMain.handle("oxlyc:kanban:desktop-api", (_event, request: unknown) =>
    hermesRuntimeManager.requestProfileDesktopApi(hermesActiveProfile(), normalizeBoardApiRequest(request)),
  );
}
