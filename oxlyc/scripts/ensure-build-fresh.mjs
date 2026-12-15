import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BUILD_INPUTS = Object.freeze([
  "src",
  "electron",
  "public",
  "index.html",
  "package.json",
  "pnpm-lock.yaml",
  "postcss.config.js",
  "tailwind.config.ts",
  "tsconfig.app.json",
  "tsconfig.base.json",
  "tsconfig.json",
  "vite.config.ts",
  "scripts/build-tailwind.mjs",
  "scripts/build-electron.mjs",
  "scripts/packaging/runtime-dependencies.mjs",
  "scripts/build-hermes-capabilities.mjs",
  "scripts/build-hermes-gateway.mjs",
  "scripts/hermes-desktop-build.mjs",
  "scripts/hermes-desktop-toolchain.mjs",
  "scripts/hermes-skills-embed.mjs",
  "scripts/hermes-build-npm.mjs",
  "scripts/hermes-deployment.mjs",
  "scripts/fetch-hermes-source.py",
  "hermes-embed",
  "hermes-desktop.json",
  "hermes-runtime.json",
]);

export const DEFAULT_BUILD_OUTPUTS = Object.freeze([
  "dist/index.html",
  "dist-electron/main.js",
  "dist-electron/ai/hermes/officialGateway.cjs",
  ".generated/hermes-desktop/index.html",
  ".generated/hermes-desktop/webapp/index.html",
]);

// build:renderer writes this file before Vite runs. It is a derived artifact, not a source input;
// treating it as an input makes the independently built Hermes sentinel look stale after every build.
export const DEFAULT_IGNORED_BUILD_INPUTS = Object.freeze([
  "public/tailwind.generated.css",
]);

function toPortablePath(value) {
  return value.split(path.sep).join("/");
}

function collectFiles(root, relativePath, files, missingInputs, ignoredInputs) {
  if (ignoredInputs.has(toPortablePath(relativePath))) return;
  const absolutePath = path.join(root, relativePath);
  let stat;
  try {
    stat = fs.statSync(absolutePath);
  } catch (error) {
    if (error?.code === "ENOENT") {
      missingInputs.push(toPortablePath(relativePath));
      return;
    }
    throw error;
  }

  if (stat.isFile()) {
    files.push({ path: toPortablePath(relativePath), mtimeMs: stat.mtimeMs });
    return;
  }

  if (!stat.isDirectory()) return;

  for (const entry of fs.readdirSync(absolutePath, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    collectFiles(root, path.join(relativePath, entry.name), files, missingInputs, ignoredInputs);
  }
}

/**
 * Compares runtime-affecting source/config files with both production build
 * sentinels. A full build is fresh only when both sentinels exist, are non-empty,
 * and are at least as new as every input.
 */
export function assessBuildFreshness(
  appRoot,
  {
    inputPaths = DEFAULT_BUILD_INPUTS,
    outputPaths = DEFAULT_BUILD_OUTPUTS,
    ignoredInputPaths = DEFAULT_IGNORED_BUILD_INPUTS,
  } = {},
) {
  const root = path.resolve(appRoot);
  const inputs = [];
  const missingInputs = [];
  const ignoredInputs = new Set(ignoredInputPaths.map(toPortablePath));
  for (const inputPath of inputPaths) {
    collectFiles(root, inputPath, inputs, missingInputs, ignoredInputs);
  }
  // A deployment may select a newer official renderer without changing Git files.
  const releaseSelection = "../.runtime/hermes-deployment.json";
  if (inputPaths === DEFAULT_BUILD_INPUTS && fs.existsSync(path.join(root, releaseSelection))) {
    collectFiles(root, releaseSelection, inputs, missingInputs, ignoredInputs);
  }

  const outputs = [];
  const missingOutputs = [];
  const invalidOutputs = [];
  for (const outputPath of outputPaths) {
    const portablePath = toPortablePath(outputPath);
    const absolutePath = path.join(root, outputPath);
    let stat;
    try {
      stat = fs.statSync(absolutePath);
    } catch (error) {
      if (error?.code === "ENOENT") {
        missingOutputs.push(portablePath);
        continue;
      }
      throw error;
    }

    if (!stat.isFile() || stat.size === 0) {
      invalidOutputs.push(portablePath);
      continue;
    }
    outputs.push({ path: portablePath, mtimeMs: stat.mtimeMs, size: stat.size });
  }

  const newestInput = inputs.reduce(
    (latest, input) => (!latest || input.mtimeMs > latest.mtimeMs ? input : latest),
    null,
  );
  const oldestOutput = outputs.reduce(
    (oldest, output) => (!oldest || output.mtimeMs < oldest.mtimeMs ? output : oldest),
    null,
  );

  let reason = "fresh";
  if (missingInputs.length > 0 || inputs.length === 0) {
    reason = "missing-input";
  } else if (missingOutputs.length > 0) {
    reason = "missing-output";
  } else if (invalidOutputs.length > 0) {
    reason = "invalid-output";
  } else if (!oldestOutput || newestInput.mtimeMs > oldestOutput.mtimeMs) {
    reason = "input-newer";
  }

  return {
    fresh: reason === "fresh",
    reason,
    newestInput,
    oldestOutput,
    missingInputs,
    missingOutputs,
    invalidOutputs,
  };
}

function readCliRoot(argv) {
  const rootFlagIndex = argv.indexOf("--root");
  if (rootFlagIndex === -1) {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  }
  const root = argv[rootFlagIndex + 1];
  if (!root) throw new Error("--root requires a directory path");
  return path.resolve(root);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const result = assessBuildFreshness(readCliRoot(process.argv.slice(2)));
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    process.stderr.write(`[oxlyc] Failed to inspect build freshness: ${error.message}\n`);
    process.exitCode = 2;
  }
}
