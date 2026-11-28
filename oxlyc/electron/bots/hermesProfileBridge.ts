import { spawnHermesPython as spawn } from '../ai/hermes/portableRuntimeProcess';
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hermesActiveProfile, hermesProfileHome } from "../ai/hermes/hermesHome";
import { resolveManagedHermesLaunch } from "../ai/hermes/runtimeManager";

const PYTHON_BRIDGE = String.raw`
import json, os, sys

def main():
    request = json.loads(sys.stdin.read() or "{}")
    method = str(request.get("method") or "")
    params = request.get("params") or {}
    if method == "oxlyc.session-history":
        from pathlib import Path
        from hermes_state import SessionDB
        db_path = Path(params["db_path"])
        result = {"found": False, "messages": []}
        if db_path.exists():
            db = SessionDB(db_path=db_path, read_only=True)
            try:
                sid = str(params["session_id"])
                if db.get_session(sid):
                    sid = db.resolve_resume_session_id(sid)
                    history = db.get_messages_as_conversation(sid, include_ancestors=True, include_compacted=True)
                    messages = []
                    for index, item in enumerate(history):
                        if item.get("role") not in ("user", "assistant"):
                            continue
                        content = item.get("content") or ""
                        if isinstance(content, list):
                            content = "\n".join(str(part.get("text", "")) for part in content if isinstance(part, dict) and part.get("type") == "text")
                        if isinstance(content, str) and content.strip():
                            messages.append({"id": "hermes-" + str(index), "role": item["role"], "content": content})
                    result = {"found": True, "messages": messages}
            finally:
                db.close()
    elif method == "profiles.delete":
        from hermes_cli import profiles
        profiles.delete_profile(str(params.get("name") or ""), yes=True)
        result = {"ok": True}
    else:
        from tui_gateway import server
        import tui_gateway.methods_profiles
        if method in ("mcp.catalog", "skills.manage"):
            import tui_gateway.methods_tools
        if method == "image.generate":
            import tui_gateway.methods_images
        if method.startswith("session.") or method.startswith("pet."):
            import tui_gateway.methods_session
        handler = server._methods.get(method)
        if handler is None:
            raise RuntimeError("Unsupported Hermes RPC: " + method)
        response = handler("oxlyc", params)
        if response.get("error"):
            raise RuntimeError(str(response["error"].get("message") or response["error"]))
        result = response.get("result")
    payload = {"ok": True, "result": result}
    with open(os.environ["OXLYC_PROFILE_RESULT"], "w", encoding="utf-8") as stream:
        # ASCII escaping is deliberate: Windows APIs can surface lone UTF-16
        # surrogates in file/profile metadata.  JSON preserves them as \uXXXX
        # instead of asking the UTF-8 encoder to emit an invalid scalar.
        json.dump(payload, stream, ensure_ascii=True)

try:
    main()
except Exception as exc:
    payload = {"ok": False, "error": str(exc)}
    target = os.environ.get("OXLYC_PROFILE_RESULT")
    if target:
        with open(target, "w", encoding="utf-8") as stream:
            json.dump(payload, stream, ensure_ascii=True)
    sys.exit(1)
`;

type BridgeResult<T> = { ok: boolean; result?: T; error?: string };

/**
 * Run the same Python profile handlers used by Hermes Desktop.  oxlyc's
 * gateway exposes the Runs API, not Desktop's JSON-RPC socket, so invoking
 * the installed Hermes runtime is the only route that preserves the exact
 * create/configure/asset semantics without reimplementing its YAML rules.
 */
export async function callHermesProfile<T = Record<string, unknown>>(
  method: string,
  params: Record<string, unknown>,
  home?: string,
): Promise<T> {
  const launch = resolveManagedHermesLaunch();
  if (!launch || launch.args[0] !== "-m") {
    throw new Error("当前 Hermes 安装不提供可调用的 Profile 运行时，请先在“关于”中修复 Hermes 运行时");
  }
  return await new Promise<T>((resolve, reject) => {
    const resultDir = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-hermes-profile-"));
    const resultFile = path.join(resultDir, "result.json");
    const child = spawn(launch.command, ["-c", PYTHON_BRIDGE], {
      cwd: launch.cwd,
      env: {
        ...process.env,
        HERMES_HOME: home || hermesProfileHome(hermesActiveProfile()),
        PYTHONPATH: launch.pythonPathEntry
          ? [launch.pythonPathEntry, process.env.PYTHONPATH].filter(Boolean).join(process.platform === "win32" ? ";" : ":")
          : process.env.PYTHONPATH,
        NO_COLOR: "1",
        OXLYC_PROFILE_RESULT: resultFile,
      },
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.once("error", reject);
    child.once("close", () => {
      try {
        const parsed = JSON.parse(fs.readFileSync(resultFile, "utf8")) as BridgeResult<T>;
        if (!parsed.ok) throw new Error(parsed.error || "Hermes Profile 操作失败");
        resolve(parsed.result as T);
      } catch (cause) {
        reject(cause instanceof Error
          ? new Error(`Hermes Profile 操作失败：${cause.message}${stderr.trim() ? `；${stderr.trim().slice(-800)}` : ""}`)
          : new Error(stderr.trim() || stdout.trim() || "Hermes Profile 操作失败"));
      } finally {
        fs.rmSync(resultDir, { recursive: true, force: true });
      }
    });
    // Encode stdin as ASCII JSON as well so a malformed UTF-16 value never
    // reaches Python's UTF-8 stdin decoder unescaped.
    child.stdin.end(JSON.stringify({ method, params }).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`));
  });
}
