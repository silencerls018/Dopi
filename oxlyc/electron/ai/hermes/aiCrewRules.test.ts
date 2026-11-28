import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { stripManagedCrewRules } from "./aiCrewRules";
import { writeSoul } from "./roleProfileContent";

it("removes the old workflow block without erasing a custom persona", () => {
  const original = "# 自定义角色\n\n用户保留的人格内容。";
  const stale = `${original}\n\n<!-- oxlyc-ai-crew-rules:start -->\n过期协作规则\n<!-- oxlyc-ai-crew-rules:end -->\n`;
  expect(stripManagedCrewRules(stale)).toBe(`${original}\n`);
  expect(stripManagedCrewRules(stripManagedCrewRules(stale))).toBe(`${original}\n`);
});

it("persists only the persona through the actual writer", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "crew-soul-"));
  try {
    writeSoul(home, "# 编剧\n保留剧本职责");
    expect(fs.readFileSync(path.join(home, "SOUL.md"), "utf8"))
      .toBe("# 编剧\n保留剧本职责\n");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
