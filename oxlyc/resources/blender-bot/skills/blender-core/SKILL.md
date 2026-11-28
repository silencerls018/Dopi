---
name: blender-core
description: Entry point and router for the Blender connector. Use whenever the user mentions Blender, 3D modeling, scenes, materials, rendering, export, installation, or connection issues; explains the channel and native tool surface, routes intents to blender-setup / blender-ops / blender-scene-assets / blender-workflow, and checks the environment only on first use, a missing tool surface, or a failed connection.
---

## Oxlyc / Hermes 入口

在 Oxlyc / Hermes 中执行任务前，先读取 [宿主操作约定](references/oxlyc-host.md)，再继续以下原有流程。


# Blender Core — Entry and Routing

> **Working directory**: every `scripts/...` path below lives inside this skill (`blender-core`, see its Base directory); reference it from other skills by absolute path.

Single-channel connector: official MCP (Blender Lab `blender-mcp`, stdio, installed and launched by the connector) → official add-on (inside the Blender process, port 9876) → bpy. The official server ships `_for_cli` background-execution tools, so batch work needs no second channel.

## Channels

1. **Prefer the connector's native MCP tools**: once the connector is installed, tools named like `blender_get_objects_summary` / `blender_execute_blender_code` (`blender_` prefix + the official tool name) are directly available.
2. When native tools are unavailable, run `python3 scripts/blender_health.py --json` first to locate the broken layer; do not push through blindly.
3. The official server is owned by the connector (version-pinned manifest install); `scripts/blender_mcp_launcher.py` exists only for the health-check handshake — never start a second instance via `uvx` by hand. If the connector itself is missing or disconnected, install and attach it with blender-workflow's `scripts/prepare-connector.mjs` instead of spawning a server.

## Connection check

```bash
python3 scripts/blender_health.py --skip-mcp --json
```

Run only on first use, a missing host tool surface, a failed connection, or a state change. If native MCP tools are already in the snapshot and the first read-only call succeeds, go straight to the task without repeating preflight.

The check covers Blender 5.1+, the official add-on, port 9876, and the native tool surface.

Any failing layer → route to `blender-setup`; never dump raw errors on the user.

## Intent routing

| User intent | Skill |
|---|---|
| How to install / how to use / first run / cannot connect; full check / which layer is broken | blender-setup |
| Create a complete work from a brief/reference/existing project, or deliver an editable blend with canvas previews | blender-workflow (full pipeline: bind project → model → render → deliver to canvas); single-step operations still follow the domain routes below |
| What is in the scene / object details / screenshots | official read-only tools directly (get_objects_summary / get_object_detail_summary / get_screenshot_of_*) |
| Create/modify/delete objects, materials, lights, cameras, render settings | blender-ops (explicit requests execute directly; one review after the batch) |
| Precise move/rotate/scale, named-object grids or duplicates, material/texture swaps, local HDRI, local-model import with normalize/ground | blender-ops recipe flow |
| Build an X scene / studio lighting / bulk rename; take over imported local assets; camera shots / turntable / GLB/FBX/USD export | blender-scene-assets produces the playbook and plan → blender-ops executes |
| Scene performance analysis / geometry-node explanation / API documentation | official tools directly (get_blendfile_summary_* / get_python_api_docs) |

## Execution principles

- An explicit user request is itself the authorization: named, bounded creation, modification, deletion, overwrite, save, and export execute directly — no extra "confirm/go ahead" round.
- Batch consecutive same-kind operations; finish with one structured review plus any needed visual review.
- When the native tool surface is ready, do not run Bash health first, and never pass diagnostic scripts off as native MCP.
- Writes stay serialized within Blender's main-thread capabilities; keep the original error on failure and never retry blindly.
- Never guess tool names or parameters from memory; reuse the tools/schema discovered in this session, rediscovering only on tool errors, list changes, or a new domain.
- For `execute_blender_code`, tell the user the code summary, target objects, and side effects only; do not paste full code or confirm call by call.
- Prefer `scripts/blender_recipe.py` to generate bounded code for high-frequency import/transform/material work instead of improvising unbounded bpy.
- Ask exactly once, and only when the target/path/count is unclear or the scope must grow; never force-kill unknown processes.
- On failure, keep the original error output; never fabricate success.
- Blender below 5.1: do not push through — guide the upgrade.
