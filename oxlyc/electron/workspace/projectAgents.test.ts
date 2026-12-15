import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FILM_PROJECT_AGENTS_CONTENT,
  ensureFilmProjectAgentsFile,
  filmProjectAgentsContent,
} from "./projectAgents";

const roots: string[] = [];

function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-project-agents-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("film project AGENTS.md", () => {
  it("creates the crew charter when the project has no AGENTS.md", () => {
    const root = makeRoot();
    expect(ensureFilmProjectAgentsFile(root)).toBe("created");
    expect(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8")).toBe(filmProjectAgentsContent(root));
    expect(FILM_PROJECT_AGENTS_CONTENT).toContain('# 电影项目剧组总章程');
    expect(FILM_PROJECT_AGENTS_CONTENT).toContain('分镜与相邻生成节点的表演和全场状态接戏优先级最高');
    expect(FILM_PROJECT_AGENTS_CONTENT).toContain('Hermes 原生工具配置和审批规则');
    expect(FILM_PROJECT_AGENTS_CONTENT).toContain('process wait/poll');
    expect(FILM_PROJECT_AGENTS_CONTENT).toContain('source={nodeId,targetCanvasId,version}');
    expect(FILM_PROJECT_AGENTS_CONTENT).toContain('只填项目内相对路径');
    expect(FILM_PROJECT_AGENTS_CONTENT).not.toContain('不执行终端或代码');
    expect(FILM_PROJECT_AGENTS_CONTENT).not.toContain('程序从同版本导演');
  });

  it("preserves existing user rules and appends the managed charter exactly once", () => {
    const root = makeRoot();
    const file = path.join(root, "AGENTS.md");
    fs.writeFileSync(file, "用户自己的规则\n", "utf8");
    expect(ensureFilmProjectAgentsFile(root)).toBe("updated");
    const updated = fs.readFileSync(file, "utf8");
    expect(updated.startsWith("用户自己的规则\n")).toBe(true);
    expect(updated).toContain(filmProjectAgentsContent(root));
    expect(ensureFilmProjectAgentsFile(root)).toBe("existing");
    expect(fs.readFileSync(file, "utf8")).toBe(updated);
  });

  it("replaces the stale managed timing rules while preserving user content on both sides", () => {
    const root = makeRoot();
    const file = path.join(root, "AGENTS.md");
    const old = FILM_PROJECT_AGENTS_CONTENT.replace(
      "摄影指导结合表演与运镜的重叠关系给最终整数秒和生成分组",
      "导演估时，每条最多30秒，允许小数秒",
    );
    fs.writeFileSync(file, `用户前置规则\n${old}\n用户后置规则\n`, "utf8");
    expect(ensureFilmProjectAgentsFile(root)).toBe("updated");
    const updated = fs.readFileSync(file, "utf8");
    expect(updated.startsWith("用户前置规则\n")).toBe(true);
    expect(updated.endsWith("\n用户后置规则\n")).toBe(true);
    expect(updated).toContain("每个生成单元最多30秒");
    expect(updated).toContain("总剧情时长不限于30秒");
    expect(updated).toContain("摄影提交后程序进行");
    expect(updated).toContain("不是人类用户授权");
    expect(updated).not.toContain("导演估时，每条最多30秒，允许小数秒");
    expect(ensureFilmProjectAgentsFile(root)).toBe("existing");
  });
});
