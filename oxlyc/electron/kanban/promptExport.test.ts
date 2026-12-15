import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildFinalPromptDestinationPaths,
  buildFinalPromptRelativePath,
  parseFinalPromptResult,
  sanitizeWindowsPathSegment,
  sha256Text,
  writeFileAtomicVerified,
  finalPromptArtifacts,
} from "./promptExport";
import { videoTemplatePackage } from './videoPromptTemplateFixtures';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("final prompt export", () => {
  it.each([15,30,45])('exports exactly the selected %s-second document with its full prose', target => {
    const value=videoTemplatePackage()
    const selected={...value,target_duration_seconds:target,variants:{[`${target}s`]:value.variants['30s']}}
    const parsed=parseFinalPromptResult(JSON.stringify(selected),{OXLYC_CREW_ACCEPTANCE_ENABLED:'1'})!
    expect(parsed).not.toBeNull()
    const artifacts=finalPromptArtifacts(parsed)
    expect(artifacts).toHaveLength(1)
    expect(artifacts[0]).toMatchObject({key:`${target}s`,filenameLabel:`${target}秒版`})
    expect(artifacts[0].content).toContain(value.variants['30s'][0].prompt)
  })
  it('reads historical single or dual packages without demanding a second version', () => {
    const value=videoTemplatePackage()
    const legacy={...value,schema:'final-video-prompts/v2',variants:{'15s':value.variants['30s']}}
    const one=parseFinalPromptResult(JSON.stringify(legacy),{OXLYC_CREW_ACCEPTANCE_ENABLED:'0'})!
    expect(finalPromptArtifacts(one).map(artifact=>artifact.key)).toEqual(['15s'])
    const both={...legacy, variants:{...legacy.variants, '30s':value.variants['30s']}}
    const dual=parseFinalPromptResult(JSON.stringify(both),{OXLYC_CREW_ACCEPTANCE_ENABLED:'0'})!
    expect('variants' in dual && Object.keys(dual.variants)).toEqual(['15s','30s'])
    expect(finalPromptArtifacts(dual).map(artifact=>artifact.key)).toEqual(['30s'])
  })
  it("strictly parses final-prompt/v1 and preserves the Chinese prompt", () => {
    expect(
      parseFinalPromptResult(
        '{"schema":"final-prompt/v1","script_title":"夜航","first_actor":"林夏","prompt":"  雨夜，镜头缓慢推进。\\n保留中文。  "}',
      ),
    ).toEqual({
      schema: "final-prompt/v1",
      script_title: "夜航",
      first_actor: "林夏",
      prompt: "  雨夜，镜头缓慢推进。\n保留中文。  ",
    });
    expect(parseFinalPromptResult("not json")).toBeNull();
    expect(parseFinalPromptResult('```json\n{"schema":"final-prompt/v1","prompt":"中文"}\n```')).toBeNull();
    expect(parseFinalPromptResult('{"schema":"final-prompt/v1","prompt":"中文","qa":"must not leak"}')).toBeNull();
    expect(parseFinalPromptResult('{"schema":"final-prompt/v1","prompt":"中文","script_title":1}')).toBeNull();
    expect(parseFinalPromptResult('{"schema":"final-prompt/v1","script_title":"夜航","prompt":"中文"}')).toBeNull();
  });

  it("prefers script title, falls back to actor, and always adds the task id", () => {
    const byTitle = buildFinalPromptRelativePath({
      taskId: "t1",
      taskTitle: "镜头一：终稿",
      payload: {
        schema: "final-prompt/v1",
        script_title: "夜航",
        first_actor: "林夏",
        prompt: "PROMPT ONE",
      },
    });
    expect(byTitle).toBe(path.join("夜航", "镜头一：终稿-t1.md"));

    const byActor = buildFinalPromptRelativePath({
      taskId: "t2",
      taskTitle: "最终提示词",
      payload: {
        schema: "final-prompt/v1",
        script_title: "",
        first_actor: "林夏",
        prompt: "PROMPT TWO",
      },
    });
    expect(byActor).toBe(path.join("林夏", "最终提示词-t2.md"));
  });

  it("cleans Windows illegal and reserved path segments", () => {
    expect(sanitizeWindowsPathSegment("  CON.  ", "fallback")).toBe("_CON");
    expect(sanitizeWindowsPathSegment("LPT9.txt", "fallback")).toBe("_LPT9.txt");
    expect(sanitizeWindowsPathSegment("COM¹", "fallback")).toBe("_COM¹");
    expect(sanitizeWindowsPathSegment("CONOUT$", "fallback")).toBe("_CONOUT$");
    expect(sanitizeWindowsPathSegment("a<b>:c/?. ", "fallback")).toBe("a b c");
    expect(sanitizeWindowsPathSegment("..", "未命名")).toBe("未命名");
    expect(sanitizeWindowsPathSegment("\u0000\u0001", "NUL")).toBe("_NUL");
  });

  it("builds the exact project and desktop destinations", () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-project-"));
    const desktop = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-desktop-"));
    roots.push(project, desktop);
    const paths = buildFinalPromptDestinationPaths({
      taskId: "t_123",
      taskTitle: "最终：合成",
      payload: { schema: "final-prompt/v1", script_title: "夜航", first_actor: "", prompt: "中文提示词" },
      projectRoot: project,
      desktopRoot: desktop,
    });
    expect(paths.project).toBe(path.join(project, ".oxlyc", "prompts", "夜航", "最终：合成-t_123.md"));
    expect(paths.desktop).toBe(path.join(desktop, "夜航", "最终：合成-t_123.md"));
  });

  it("atomically writes, reads back SHA-256, and does not rewrite identical content", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-atomic-prompt-"));
    roots.push(root);
    const file = path.join(root, "nested", "prompt.txt");
    const first = writeFileAtomicVerified(file, "中文提示词\n");
    expect(first).toMatchObject({ ok: true, unchanged: false, sha256: sha256Text("中文提示词\n") });
    const firstMtime = fs.statSync(file).mtimeMs;
    const second = writeFileAtomicVerified(file, "中文提示词\n");
    expect(second).toMatchObject({ ok: true, unchanged: true, sha256: sha256Text("中文提示词\n") });
    expect(fs.statSync(file).mtimeMs).toBe(firstMtime);
    expect(fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
