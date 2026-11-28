---
name: blender-setup
description: Setup guidance and layered diagnostics for the Blender connector. Use when the user asks "how do I install/use it / first run / cannot connect / nothing happens", or when the environment needs checking (Blender missing, version too old, official add-on not installed, Blender closed, port unreachable). When the user explicitly asks to install/connect, automatable steps run directly; only installing Blender itself and quitting a running Blender require the user. Diagnostics are read-only throughout.
---

# Blender Setup: Install Guidance and Layered Diagnostics

> **Working directory**: every `scripts/...` path below lives inside the `blender-core` skill (installed as `<skills root>/blender-core/scripts/...`, see its Base directory); run them via that absolute path.

## Principles

- **Ask the user to do only the currently missing step** — never dump the full tutorial.
- When the user explicitly asks to install/connect, run every scriptable step (install uv, warm the fallback server, install the official add-on) directly.
- Always start from the read-only status: `python3 scripts/blender_setup.py status`.
- Diagnostics stay read-only; repairs follow the matrix below, keep the original stderr on failure, and are retried at most once.

## Layered diagnostics (read-only)

```bash
python3 scripts/blender_health.py              # human-readable, includes end-to-end handshake
python3 scripts/blender_health.py --json       # structured
python3 scripts/blender_health.py --skip-mcp   # fast, does not spawn a server
```

Skip diagnostics when the connector's native tool surface (`blender_` prefix) is ready and the first read-only call succeeds. L2/L3/L6 probe the diagnostics' own fallback launch path; the real server is connector-managed.

| Layer | Checks | Failure meaning | Fix |
|---|---|---|---|
| L1 | Blender installed and ≥ 5.1 | missing / too old | → guide A / B |
| L2 | uvx available | uv missing or not in a known location | → guide C (automatic; fallback path only) |
| L3 | fallback server cache warmed | first handshake would time out | → guide D (automatic; fallback path only) |
| L4 | official add-on installed and enabled | nothing listening on the Blender side | → guide E (auto-install on an explicit request) |
| L5 | Blender running + port 9876 reachable | closed / add-on disabled / port changed | → guide F |
| L6 | MCP initialize + tools/list handshake | launcher or server layer issue | read stderr; fix L2/L3 first |

Reporting: list layers with ✅/❌/⏭, one plain-language fix per failing layer; deeper layers show ⏭ when an earlier layer fails — never report cascade failures as separate problems; on L6 success report the server's actual tool count.

## Status → guidance matrix

### 0. Connector not installed / MCP disconnected

When the native tool surface (`blender_` prefix) is entirely missing, use blender-workflow's `scripts/prepare-connector.mjs` (`--status` to inspect, `--install` to install and attach), or guide the user to install the Blender connector from the marketplace. The official server is connector-managed; never start one by hand.

### A. Blender not installed

Give https://www.blender.org/download/ and state that **5.1 or newer** is required. When the user returns, continue the remaining steps automatically.

### B. Blender below 5.1

Explain that the official MCP add-on supports 5.1+ only (`blender_version_min=5.1.0`) and guide the upgrade; project files from older versions are unaffected.

### C. uvx unavailable (L2 fail)

```bash
python3 scripts/blender_setup.py ensure-uv
```

Installs uv automatically, no user action. On failure give the manual link. Needed only for the diagnostics' fallback launch path; skip when native connector tools work.

### D. Fallback server not warmed (L3 fail)

```bash
python3 scripts/blender_setup.py warm
```

Warms the fallback launch path's server cache (the first clone+build can exceed the MCP startup timeout; warmed, it does not). No user action. The real server is installed by the connector; this step serves the diagnostics handshake and fallback path only.

### E. Official add-on not installed (L4 fail) — the only step that writes user configuration

1. Confirm Blender is fully closed (installing while it runs gets overwritten by the preference save on exit; when `blender_running=true`, ask the user to close it first).
2. Tell the user: "I will install and enable the official Blender MCP add-on, about 10 seconds — OK?"
3. When the user already explicitly asked to install:

```bash
python3 scripts/blender_setup.py install-addon --yes
```

`--yes` is a machine-level write switch; the user's original install/connect request is the authorization — no extra user round.

4. On success, tell the user "open Blender and it just works"; you may open it proactively (macOS `open -a Blender`).
5. If automatic installation fails, fall back to manual: Blender → Edit → Preferences → Add-ons → Install from Disk; the zip is cached at `~/.hub-blender-bridge/blender_mcp_official_addon.zip`. Enable it and look for "Server is running".

### F. Add-on installed but unreachable (L5 fail)

Blender closed → ask to open it. Open but 9876 unreachable → have the user check that MCP is ticked under Preferences → Add-ons, and the Auto-start option and port (default 9876) in its preferences panel.

### G. One-shot (first use)

```bash
python3 scripts/blender_setup.py all --yes
```

= ensure-uv → warm → install-addon. With the connector already attached, the shortest first-use path is `install-addon --yes` alone; `all` also opens up the diagnostics fallback path. Afterwards guide the user to open Blender and run `blender_health.py` — all green means done.

### H. Blender runs but the MCP layer can never be built (L5 ok, L3/L6 fail)

Verified last resort when the official server cannot be installed (e.g. PyPI unreachable through a TLS-inspecting proxy: `invalid peer certificate: UnknownIssuer`). The add-on is already listening on 9876 and its protocol is small and stable, so drive it directly rather than declaring the connector dead:

- transport: TCP `127.0.0.1:9876`, **null-byte-delimited JSON**, one request per connection
- request: `{"type": "execute", "code": "<python>", "strict_json": true}` + `b"\0"`
- response: `{"status": "ok", "result": {...}}` or `{"status": "error", "message": "<traceback>"}`, plus optional `stdout` / `stderr`; `code` MUST assign a JSON-serializable `dict` to `result`
- protocol source of truth: `<Blender config>/<version>/extensions/user_default/mcp/mcp_to_blender_server.py`
- code runs on Blender's main thread through a timer, so a long render blocks the UI but still completes: give the socket a long timeout and split multi-minute batches
- reuse the profile's own client at `<profile>/cache/scratch/blrun.py` (`python blrun.py code.py`) instead of rewriting the framing each time

Use only after L2-L4 fail, say plainly that this is the fallback path rather than the native tool surface, and return to the connector once its server can be installed.

## Boundaries

- Never download Blender itself for the user (system-level install; guiding beats doing).
- Always confirm Blender is closed before installing the add-on.
- Diagnostics never install, modify, or restart anything; repairs follow the matrix only.
- On any script failure: show the original stderr, follow its hint, retry at most once.
- L1 is only an install/locator check against standard paths; a portable/Steam Blender can be running with L5 green while L1 reports "not found". Judge readiness by L5 + a real read-only call, not by L1 alone.
