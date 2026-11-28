import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assessBuildFreshness, DEFAULT_BUILD_INPUTS } from "./ensure-build-fresh.mjs";

const temporaryRoots = [];

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-build-freshness-"));
  temporaryRoots.push(root);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "dist"), { recursive: true });
  fs.mkdirSync(path.join(root, "dist-electron"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "main.ts"), "source");
  fs.writeFileSync(path.join(root, "dist", "index.html"), "renderer");
  fs.writeFileSync(path.join(root, "dist-electron", "main.js"), "electron");
  return root;
}

function setModifiedTime(filePath, epochMs) {
  const date = new Date(epochMs);
  fs.utimesSync(filePath, date, date);
}

function assessFixture(root) {
  return assessBuildFreshness(root, {
    inputPaths: ["src"],
    outputPaths: ["dist/index.html", "dist-electron/main.js"],
  });
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("assessBuildFreshness", () => {
  it("rebuilds when deployment selects a new Hermes release without a Git source change", () => {
    const bundle = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-release-freshness-'));
    temporaryRoots.push(bundle);
    const root = path.join(bundle, 'oxlyc');
    fs.mkdirSync(root);
    for (const input of DEFAULT_BUILD_INPUTS) {
      const file = path.join(root, input);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'source');
      setModifiedTime(file, 1_000);
    }
    fs.writeFileSync(path.join(root, 'built'), 'output');
    setModifiedTime(path.join(root, 'built'), 2_000);
    expect(assessBuildFreshness(root, { outputPaths: ['built'] }).fresh).toBe(true);
    fs.mkdirSync(path.join(bundle, '.runtime'));
    const marker = path.join(bundle, '.runtime/hermes-deployment.json');
    fs.writeFileSync(marker, JSON.stringify({ version: '0.23.0' }));
    setModifiedTime(marker, 3_000);
    expect(assessBuildFreshness(root, { outputPaths: ['built'] })).toMatchObject({
      fresh: false, reason: 'input-newer', newestInput: { path: '../.runtime/hermes-deployment.json' },
    });
  });
  it("accepts a complete build whose two outputs are newer than the source", () => {
    const root = createFixture();
    setModifiedTime(path.join(root, "src", "main.ts"), 1_000);
    setModifiedTime(path.join(root, "dist", "index.html"), 2_000);
    setModifiedTime(path.join(root, "dist-electron", "main.js"), 3_000);

    expect(assessFixture(root)).toMatchObject({ fresh: true, reason: "fresh" });
  });

  it("requires a rebuild when either production output is missing", () => {
    const root = createFixture();
    fs.rmSync(path.join(root, "dist-electron", "main.js"));

    expect(assessFixture(root)).toMatchObject({
      fresh: false,
      reason: "missing-output",
      missingOutputs: ["dist-electron/main.js"],
    });
  });

  it("requires a rebuild when a source file is newer than the oldest output", () => {
    const root = createFixture();
    setModifiedTime(path.join(root, "dist", "index.html"), 2_000);
    setModifiedTime(path.join(root, "dist-electron", "main.js"), 3_000);
    setModifiedTime(path.join(root, "src", "main.ts"), 4_000);

    expect(assessFixture(root)).toMatchObject({
      fresh: false,
      reason: "input-newer",
      newestInput: { path: "src/main.ts" },
      oldestOutput: { path: "dist/index.html" },
    });
  });

  it("rejects an empty sentinel left behind by an interrupted build", () => {
    const root = createFixture();
    fs.writeFileSync(path.join(root, "dist", "index.html"), "");

    expect(assessFixture(root)).toMatchObject({
      fresh: false,
      reason: "invalid-output",
      invalidOutputs: ["dist/index.html"],
    });
  });

  it("does not approve a build when a required input disappeared", () => {
    const root = createFixture();
    fs.rmSync(path.join(root, "src"), { recursive: true });

    expect(assessFixture(root)).toMatchObject({
      fresh: false,
      reason: "missing-input",
      missingInputs: ["src"],
    });
  });

  it("ignores generated Tailwind CSS instead of invalidating another build output", () => {
    const root = createFixture();
    fs.mkdirSync(path.join(root, "public"), { recursive: true });
    fs.mkdirSync(path.join(root, ".generated", "hermes-desktop"), { recursive: true });
    fs.writeFileSync(path.join(root, "public", "logo.svg"), "source asset");
    fs.writeFileSync(path.join(root, "public", "tailwind.generated.css"), "generated css");
    fs.writeFileSync(path.join(root, ".generated", "hermes-desktop", "index.html"), "hermes");
    setModifiedTime(path.join(root, "public", "logo.svg"), 1_000);
    setModifiedTime(path.join(root, ".generated", "hermes-desktop", "index.html"), 2_000);
    setModifiedTime(path.join(root, "public", "tailwind.generated.css"), 3_000);

    expect(assessBuildFreshness(root, {
      inputPaths: ["public"],
      outputPaths: [".generated/hermes-desktop/index.html"],
    })).toMatchObject({ fresh: true, reason: "fresh" });
  });
});
