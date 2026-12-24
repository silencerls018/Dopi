import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// A Vite production build empties dist, then creates a new graph of hashed modules.
// Compare the entire source tree before and after copying, including directory
// identities, so a concurrent rebuild cannot publish a mixture of the two.
function inventory(root) {
  const files = [];
  function visit(name) {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error("界面目录包含链接或特殊文件");
    files.push([name, stat.isDirectory() ? -1 : stat.size, stat.ino, stat.mtimeMs, stat.ctimeMs]);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(file).sort()) visit(name ? name + "/" + child : child);
    }
  }
  visit("");
  return files;
}

function verifyRenderer(root, entries) {
  const files = new Set(entries.filter(([, size]) => size > 0).map(([name]) => name));
  function requireFile(name) {
    if (!files.has(name)) throw new Error("界面文件缺失或为空 " + name);
  }
  requireFile("index.html");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  if (!/<script\b[^>]*\bsrc=["'](?:\.\/)?assets\/[^"']+\.m?js["']/i.test(html) || !/<\/html>/i.test(html)) {
    throw new Error("界面入口不完整");
  }
  for (const [, name] of html.matchAll(/\b(?:src|href)=["'](?:\.\/)?([\w./-]+)["']/gi)) requireFile(name);
  // Vite also emits lazy chunks, preload lists and worker URLs not in index.html.
  for (const name of files) {
    if (!/^assets\/[^/]+\.m?js$/.test(name)) continue;
    const source = fs.readFileSync(path.join(root, name), "utf8");
    for (const [, chunk, worker] of source.matchAll(/["'](?:\.\/([\w.-]+\.(?:m?js|css))|([\w.-]+-[\w-]{8}\.(?:m?js|css)))["']/g)) {
      requireFile("assets/" + (chunk || worker));
    }
  }
}

/** Only the local launcher's default app needs a private copy. Packaged
 * Electron reads app.asar and the dev server manages its own live modules. */
export function createRendererSession(repoRoot, env, argv = []) {
  if (env.VITE_DEV_SERVER_URL || env.OXLYC_RENDERER_URL || env.OXLYC_DESKTOP_DEV ||
      env.OXLYC_MUSIC_PROCESS === "1" || argv.includes("--local-player") ||
      argv.some(arg => arg.startsWith("--app=")) ||
      (argv.length && argv.find(arg => !arg.startsWith("-")) !== ".")) return;

  const root = fs.realpathSync(repoRoot);
  const source = path.join(root, "dist");
  const temp = path.join(root, ".tmp");
  fs.mkdirSync(temp, { recursive: true });
  if (!fs.lstatSync(temp).isDirectory()) throw new Error("无法在应用目录创建独立的界面副本");
  const session = fs.mkdtempSync(path.join(temp, "renderer-session-"));
  const owner = fs.lstatSync(session, { bigint: true });
  const output = path.join(session, "dist");
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      const current = fs.lstatSync(session, { bigint: true, throwIfNoEntry: false });
      if (!current?.isDirectory() || current.dev !== owner.dev || current.ino !== owner.ino ||
          fs.realpathSync(session) !== session || path.dirname(session) !== temp) return;
      fs.rmSync(session, { recursive: true, force: true, maxRetries: 3, retryDelay: 75 });
    } catch (error) {
      console.warn("未能清理本次启动的临时界面目录", session, error.message);
    }
  }
  try {
    const entries = inventory(source);
    for (const [name, size] of entries) {
      const target = path.join(output, name);
      if (size === -1) fs.mkdirSync(target);
      else fs.copyFileSync(path.join(source, name), target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
    }
    if (JSON.stringify(entries) !== JSON.stringify(inventory(source))) throw new Error("界面文件在启动时发生变化");
    verifyRenderer(output, entries);
    return { url: pathToFileURL(path.join(output, "index.html")).href, dispose };
  } catch (cause) {
    dispose();
    throw new Error("无法准备独立的界面副本，请确认构建已完成并检查磁盘空间后重试。", { cause });
  }
}
