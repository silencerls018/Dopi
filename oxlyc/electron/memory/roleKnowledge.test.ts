import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addRoleKnowledge,
  formatRoleKnowledgeForPrompt,
  getRoleKnowledge,
  removeRoleKnowledge,
  setRoleKnowledgeDirResolverForTests,
  updateRoleKnowledge,
} from "./roleKnowledge";

let tmpRoot = "";

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-role-knowledge-"));
  setRoleKnowledgeDirResolverForTests((projectId) => path.join(tmpRoot, projectId));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe("roleKnowledge", () => {
  it("isolates entries by project and role", () => {
    addRoleKnowledge("p1", "director", "人物动机优先");
    addRoleKnowledge("p1", "cinematographer", "优先使用自然光");
    addRoleKnowledge("p2", "director", "广告节奏要快");

    expect(getRoleKnowledge("p1", "director").map((entry) => entry.text)).toEqual(["人物动机优先"]);
    expect(getRoleKnowledge("p1", "cinematographer").map((entry) => entry.text)).toEqual(["优先使用自然光"]);
    expect(getRoleKnowledge("p2", "director").map((entry) => entry.text)).toEqual(["广告节奏要快"]);
  });

  it("deduplicates identical text within a role but permits it in another role", () => {
    addRoleKnowledge("p1", "director", "使用 2.39:1");
    addRoleKnowledge("p1", "director", "使用 2.39:1");
    addRoleKnowledge("p1", "cinematographer", "使用 2.39:1");

    expect(getRoleKnowledge("p1", "director")).toHaveLength(1);
    expect(getRoleKnowledge("p1", "cinematographer")).toHaveLength(1);
  });

  it("updates, pins, removes, and persists entries", () => {
    const added = addRoleKnowledge("p1", "director", "旧规则")[0];
    const updated = updateRoleKnowledge("p1", "director", added.id, { text: "新规则", pinned: true });
    expect(updated[0]).toMatchObject({ text: "新规则", pinned: true });
    expect(getRoleKnowledge("p1", "director")[0]).toMatchObject({ text: "新规则", pinned: true });
    expect(removeRoleKnowledge("p1", "director", added.id)).toEqual([]);
  });

  it("formats pinned knowledge first and respects its budget", () => {
    const entries = addRoleKnowledge("p1", "director", "普通规则");
    addRoleKnowledge("p1", "director", "置顶规则");
    const pinned = getRoleKnowledge("p1", "director").find((entry) => entry.text === "置顶规则")!;
    updateRoleKnowledge("p1", "director", pinned.id, { pinned: true });
    const block = formatRoleKnowledgeForPrompt(getRoleKnowledge("p1", "director"), 20);
    expect(block).toContain("置顶规则");
    expect(block.indexOf("置顶规则")).toBeLessThan(block.indexOf("普通规则"));
    expect(entries[0].roleId).toBe("director");
  });
});
