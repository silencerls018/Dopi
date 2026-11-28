import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveLibtvBin, runLibtvCli } from "./libtvProcess";
import type { LibtvCanvasMutation, LibtvCanvasState } from "./libtvCanvasContract";

const BASE_CANVAS_NAME = "本地画布";
const BINDINGS_FILE = path.join(os.homedir(), ".libtv", "oxlyc-canvases.json");

type JsonRecord = Record<string, unknown>;
type AccountScope = { key: string };
type CanvasSummary = { uuid: string; name: string };
type CanvasBindings = Record<string, { uuid: string; name: string; previous?: CanvasSummary[] }>;

const inFlightByAccount = new Map<string, Promise<string>>();
const writesByAccount = new Map<string, Promise<unknown>>();
const resultCanvases = new Map<string, string>();

function parseJsonOutput(stdout: string, stderr = ""): JsonRecord {
  const text = `${stdout}\n${stderr}`;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error(`LibTV 未返回有效 JSON：${text.slice(0, 300)}`);
  return JSON.parse(text.slice(start, end + 1)) as JsonRecord;
}

function accountScopeFrom(value: JsonRecord): AccountScope {
  const active = value.activeAccount as JsonRecord | undefined;
  const user = value.user as JsonRecord | undefined;
  const accountId = active?.accountId;
  if (accountId !== undefined && accountId !== null && String(accountId)) return { key: `account:${String(accountId)}` };
  const userId = user?.uuid ?? user?.id;
  if (userId !== undefined && userId !== null && String(userId)) return { key: `user:${String(userId)}` };
  throw new Error("LibTV 当前登录账户缺少可识别的 accountId");
}

function canvasesFrom(value: JsonRecord): CanvasSummary[] {
  const rows = Array.isArray(value.projectMetaList) ? value.projectMetaList : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const record = row as JsonRecord;
    const uuid = String(record.uuid ?? "").trim();
    if (!uuid) return [];
    return [{ uuid, name: String(record.name ?? "") }];
  });
}

function createdCanvasFrom(value: unknown): CanvasSummary | null {
  if (!value || typeof value !== "object") return null;
  const record = value as JsonRecord;
  const uuid = String(record.uuid ?? record.projectUuid ?? "").trim();
  if (uuid) return { uuid, name: String(record.name ?? BASE_CANVAS_NAME) };
  for (const child of Object.values(record)) {
    const found = createdCanvasFrom(child);
    if (found) return found;
  }
  return null;
}

function nextCanvasName(existingNames: Set<string>): string {
  if (!existingNames.has(BASE_CANVAS_NAME)) return BASE_CANVAS_NAME;
  for (let suffix = 1; suffix < Number.MAX_SAFE_INTEGER; suffix += 1) {
    const candidate = `${BASE_CANVAS_NAME}${suffix}`;
    if (!existingNames.has(candidate)) return candidate;
  }
  throw new Error("无法为 LibTV 本地画布分配名称");
}

function readBindings(filePath: string): CanvasBindings {
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error('Invalid canvas bindings');
    return parsed as CanvasBindings;
  } catch {
    throw new Error("LibTV 画布绑定文件无法读取，请先检查或恢复该文件；已保留原文件。");
  }
}

function saveBinding(scope: AccountScope, canvas: CanvasSummary, filePath = BINDINGS_FILE): void {
  const bindings = readBindings(filePath);
  const old = bindings[scope.key];
  const previous = [...new Map([...(old?.previous ?? []), ...(old ? [{ uuid: old.uuid, name: old.name }] : [])]
    .filter(item => item.uuid !== canvas.uuid).map(item => [item.uuid, item])).values()];
  bindings[scope.key] = { ...canvas, previous };
  mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(bindings, null, 2)}\n`, "utf8");
  renameSync(temporary, filePath);
}

async function cliJson(args: string[], bin: string): Promise<JsonRecord> {
  const result = await runLibtvCli(args, { timeoutMs: 30_000, bin });
  if (result.code !== 0) throw new Error(`LibTV 操作失败：${(result.stderr || result.stdout).slice(0, 500)}`);
  const json = parseJsonOutput(result.stdout, result.stderr);
  if (json.ok === false || (typeof json.code === 'number' && json.code !== 0)) throw new Error(String(json.message || 'LibTV 操作未成功'));
  return json;
}

async function currentScope(bin: string, expected?: string): Promise<AccountScope> {
  const scope = accountScopeFrom(await cliJson(['account', 'info'], bin));
  if (expected !== undefined && scope.key !== expected) throw new Error('LibTV 账户已切换，请刷新画布列表后重试。');
  return scope;
}

async function listCanvases(bin: string): Promise<CanvasSummary[]> {
  const canvases = new Map<string, CanvasSummary>();
  for (let page = 1; page <= 100; page++) {
    const data = await cliJson(['project', 'list', '--page', String(page), '--page-size', '100'], bin);
    if (!Array.isArray(data.projectMetaList)) throw new Error('LibTV 画布列表格式不兼容，请更新后重试。');
    const rows = canvasesFrom(data);
    const size = canvases.size;
    rows.forEach(row => canvases.set(row.uuid, row));
    if (data.projectMetaList.length < 100) return [...canvases.values()];
    if (canvases.size === size) throw new Error('LibTV 画布分页未推进，请稍后刷新。');
  }
  throw new Error('LibTV 画布列表过大，未完整读取，请稍后重试。');
}

async function snapshot(scope: AccountScope, bin: string): Promise<LibtvCanvasState> {
  const canvases = await listCanvases(bin);
  const bound = readBindings(BINDINGS_FILE)[scope.key];
  const current = bound ? canvases.find(row => row.uuid === bound.uuid) ?? { uuid: bound.uuid, name: bound.name } : null;
  return { scope: scope.key, canvases, current, missing: Boolean(bound && !canvases.some(row => row.uuid === bound.uuid)) };
}

async function serialized<T>(scope: AccountScope, operation: () => Promise<T>): Promise<T> {
  const previous = writesByAccount.get(scope.key) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(operation);
  writesByAccount.set(scope.key, pending);
  try { return await pending; }
  finally { if (writesByAccount.get(scope.key) === pending) writesByAccount.delete(scope.key); }
}

function validName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || [...value].some(char => char.charCodeAt(0) < 32)) throw new Error('请输入 1–200 个字符的画布名称。');
  return value.trim();
}

function validMutation(value: LibtvCanvasMutation): void {
  if (!value || typeof value.scope !== 'string' || !value.scope) throw new Error('请先刷新 LibTV 画布列表。');
}

export async function getLibtvCanvasState(): Promise<LibtvCanvasState> {
  const bin = resolveLibtvBin();
  const scope = await currentScope(bin);
  return serialized(scope, () => snapshot(scope, bin));
}

export async function changeLibtvCanvas(action: 'create' | 'select' | 'rename', input: LibtvCanvasMutation): Promise<LibtvCanvasState> {
  validMutation(input);
  const name = action === 'select' ? '' : validName(input.name);
  const bin = resolveLibtvBin();
  const scope = await currentScope(bin, input.scope);
  return serialized(scope, async () => {
    await currentScope(bin, input.scope);
    const state = await snapshot(scope, bin);
    if (action === 'create') {
      const created = createdCanvasFrom(await cliJson(['project', 'create', name, '--workspace', '0'], bin));
      if (!created) throw new Error('LibTV 未返回新画布标识，请刷新列表后检查，避免重复创建。');
      const canvas = { uuid: created.uuid, name };
      try { saveBinding(scope, canvas); }
      catch { throw new Error(`LibTV 已创建画布“${name}”，但本地绑定保存失败。请刷新列表后选择这张画布，避免重复创建。`); }
      return { ...state, current: canvas, missing: false, canvases: [canvas, ...state.canvases] };
    }
    const canvas = state.canvases.find(item => item.uuid === input.uuid);
    if (!canvas) throw new Error('该画布不在当前账户列表中，请刷新后重新选择。');
    if (action === 'rename') {
      await cliJson(['project', 'update', canvas.uuid, '--name', name], bin);
      canvas.name = name;
      if (state.current?.uuid === canvas.uuid) saveBinding(scope, canvas);
      return { ...state, current: state.current?.uuid === canvas.uuid ? canvas : state.current };
    }
    saveBinding(scope, canvas);
    return { ...state, current: canvas, missing: false };
  });
}

export async function libtvCurrentCanvasUrl(input: LibtvCanvasMutation): Promise<string> {
  validMutation(input);
  const state = await getLibtvCanvasState();
  if (state.scope !== input.scope) throw new Error('LibTV 账户已切换，请刷新后重试。');
  if (!state.current || state.missing || state.current.uuid !== input.uuid) throw new Error('当前画布已变化或不可用，请刷新后重试。');
  return `https://www.liblib.tv/canvas?projectId=${encodeURIComponent(state.current.uuid)}`;
}

export function rememberLibtvResultCanvas(urls: string[], uuid: string): void {
  for (const url of urls) resultCanvases.set(url, uuid);
  while (resultCanvases.size > 1000) resultCanvases.delete(resultCanvases.keys().next().value!);
}

/** Download retries must keep finding older results after the user selects a different canvas. */
export async function libtvDownloadCanvases(url: string): Promise<string[]> {
  const scope = await currentScope(resolveLibtvBin());
  const binding = readBindings(BINDINGS_FILE)[scope.key];
  const known = [binding?.uuid, ...(binding?.previous ?? []).map(item => item.uuid)].filter((id): id is string => Boolean(id));
  const remembered = resultCanvases.get(url);
  return [...new Set([...(remembered && known.includes(remembered) ? [remembered] : []), ...known])];
}

async function ensureForAccount(scope: AccountScope, bin: string, filePath: string): Promise<string> {
  const canvases = await listCanvases(bin);
  const bindings = readBindings(filePath);
  const bound = bindings[scope.key];
  if (bound && canvases.some((canvas) => canvas.uuid === bound.uuid)) return bound.uuid;
  if (bound) throw new Error('已绑定的 LibTV 画布不可用，请在设置 → LibTV 中重新选择。');

  const name = nextCanvasName(new Set(canvases.map((canvas) => canvas.name)));
  const createResult = await runLibtvCli(["project", "create", name, "--workspace", "0"], { timeoutMs: 30_000, bin });
  if (createResult.code !== 0) throw new Error(`创建 LibTV 本地画布失败：${createResult.stderr || createResult.stdout}`);
  const created = createdCanvasFrom(parseJsonOutput(createResult.stdout, createResult.stderr));
  if (!created) throw new Error("LibTV 已执行创建，但响应中没有画布 UUID");

  saveBinding(scope, { uuid: created.uuid, name }, filePath);
  return created.uuid;
}

export async function ensureLibtvCanvas(): Promise<string> {
  const bin = resolveLibtvBin();
  const accountResult = await runLibtvCli(["account", "info"], { timeoutMs: 20_000, bin });
  if (accountResult.code !== 0) throw new Error(`读取 LibTV 登录账户失败：${accountResult.stderr || accountResult.stdout}`);
  const scope = accountScopeFrom(parseJsonOutput(accountResult.stdout, accountResult.stderr));
  const existing = inFlightByAccount.get(scope.key);
  if (existing) return existing;
  const pending = serialized(scope, async () => { await currentScope(bin, scope.key); return ensureForAccount(scope, bin, BINDINGS_FILE); })
    .finally(() => inFlightByAccount.delete(scope.key));
  inFlightByAccount.set(scope.key, pending);
  return pending;
}

export const libtvCanvasBindingTestUtils = {
  accountScopeFrom,
  canvasesFrom,
  createdCanvasFrom,
  nextCanvasName,
};
