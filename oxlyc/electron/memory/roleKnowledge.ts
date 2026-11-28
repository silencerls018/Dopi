import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getWorkspaceRepositoryDeps } from "../runtimePaths";
import { resolveWorkspaceProjectDir } from "../workspace/workspaceRepository";

export type RoleKnowledgeEntry = {
  id: string;
  roleId: string;
  text: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

type RoleKnowledgeStore = {
  version: 1;
  entries: RoleKnowledgeEntry[];
};

const MAX_ENTRY_CHARS = 2_000;
const MAX_ENTRIES_PER_ROLE = 200;

let projectDirResolver: (projectId: string) => string | null = (projectId) =>
  resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps());

export function setRoleKnowledgeDirResolverForTests(resolver: (projectId: string) => string | null): void {
  projectDirResolver = resolver;
}

function storePath(projectId: string): string | null {
  const root = projectDirResolver(projectId);
  return root ? path.join(root, ".oxlyc", "role-knowledge.json") : null;
}

function normalizeRoleId(value: string): string {
  const roleId = value.trim().toLowerCase();
  return /^[a-z][a-z0-9-]{0,63}$/.test(roleId) ? roleId : "";
}

function normalizeText(value: string): string {
  return value.trim().replace(/\r\n?/g, "\n").slice(0, MAX_ENTRY_CHARS);
}

function isEntry(value: unknown): value is RoleKnowledgeEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<RoleKnowledgeEntry>;
  return Boolean(
    typeof entry.id === "string" &&
    normalizeRoleId(String(entry.roleId || "")) &&
    typeof entry.text === "string" &&
    entry.text.trim(),
  );
}

function loadStore(projectId: string): RoleKnowledgeStore {
  const file = storePath(projectId);
  if (!file || !fs.existsSync(file)) return { version: 1, entries: [] };
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<RoleKnowledgeStore>;
    return {
      version: 1,
      entries: Array.isArray(raw.entries) ? raw.entries.filter(isEntry) : [],
    };
  } catch {
    return { version: 1, entries: [] };
  }
}

function saveStore(projectId: string, store: RoleKnowledgeStore): void {
  const file = storePath(projectId);
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2), "utf8");
}

function ranked(entries: readonly RoleKnowledgeEntry[]): RoleKnowledgeEntry[] {
  return [...entries].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export function getRoleKnowledge(projectId: string, roleId: string): RoleKnowledgeEntry[] {
  const normalizedRoleId = normalizeRoleId(roleId);
  if (!projectId.trim() || !normalizedRoleId) return [];
  return ranked(loadStore(projectId).entries.filter((entry) => entry.roleId === normalizedRoleId));
}

export function addRoleKnowledge(projectId: string, roleId: string, text: string): RoleKnowledgeEntry[] {
  const normalizedRoleId = normalizeRoleId(roleId);
  const normalizedText = normalizeText(text);
  if (!projectId.trim() || !normalizedRoleId || !normalizedText) return [];

  const store = loadStore(projectId);
  const roleEntries = store.entries.filter((entry) => entry.roleId === normalizedRoleId);
  const id = `role:${normalizedRoleId}:${crypto.createHash("sha1").update(normalizedText).digest("hex").slice(0, 12)}`;
  const now = new Date().toISOString();
  const existing = store.entries.find((entry) => entry.id === id);
  if (existing) {
    existing.updatedAt = now;
  } else if (roleEntries.length < MAX_ENTRIES_PER_ROLE) {
    store.entries.push({
      id,
      roleId: normalizedRoleId,
      text: normalizedText,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  saveStore(projectId, store);
  return getRoleKnowledge(projectId, normalizedRoleId);
}

export function updateRoleKnowledge(
  projectId: string,
  roleId: string,
  entryId: string,
  patch: { text?: string; pinned?: boolean },
): RoleKnowledgeEntry[] {
  const normalizedRoleId = normalizeRoleId(roleId);
  const store = loadStore(projectId);
  const entry = store.entries.find((candidate) => candidate.id === entryId && candidate.roleId === normalizedRoleId);
  if (!entry) return getRoleKnowledge(projectId, normalizedRoleId);
  if (typeof patch.text === "string") {
    const text = normalizeText(patch.text);
    if (text) entry.text = text;
  }
  if (typeof patch.pinned === "boolean") entry.pinned = patch.pinned;
  entry.updatedAt = new Date().toISOString();
  saveStore(projectId, store);
  return getRoleKnowledge(projectId, normalizedRoleId);
}

export function removeRoleKnowledge(projectId: string, roleId: string, entryId: string): RoleKnowledgeEntry[] {
  const normalizedRoleId = normalizeRoleId(roleId);
  const store = loadStore(projectId);
  const nextEntries = store.entries.filter((entry) => !(entry.id === entryId && entry.roleId === normalizedRoleId));
  if (nextEntries.length !== store.entries.length) saveStore(projectId, { version: 1, entries: nextEntries });
  return getRoleKnowledge(projectId, normalizedRoleId);
}

/** 删除角色时清空该角色在本项目内的全部专属知识，避免留下脏数据。 */
export function clearRoleKnowledge(projectId: string, roleId: string): void {
  const normalizedRoleId = normalizeRoleId(roleId);
  if (!projectId.trim() || !normalizedRoleId) return;
  const store = loadStore(projectId);
  const nextEntries = store.entries.filter((entry) => entry.roleId !== normalizedRoleId);
  if (nextEntries.length !== store.entries.length) saveStore(projectId, { version: 1, entries: nextEntries });
}

export function formatRoleKnowledgeForPrompt(entries: readonly RoleKnowledgeEntry[], budgetChars = 1_200): string {
  const lines: string[] = [];
  let used = 0;
  for (const entry of ranked(entries)) {
    const line = `- ${entry.text}`;
    if (used + line.length > budgetChars) break;
    lines.push(line);
    used += line.length;
  }
  if (lines.length === 0) return "";
  return ["当前角色专属知识（只属于本项目的当前角色；用于专业判断，不得冒充已执行的操作）：", ...lines].join("\n");
}
