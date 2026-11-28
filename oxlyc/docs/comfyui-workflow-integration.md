# ComfyUI workflow canvas integration

The canvas creation menu has a **ComfyUI 工作流** node. Its connection settings default to
`http://127.0.0.1:18188`. Opening or running a workflow probes the saved address, common local ports
(18188 and 8188), and the recorded Oxlyc runtime. Available services can be reused; otherwise the
environment dialog offers three routes: connect an already-running service, select and launch an existing
local installation, or download/install an independent environment. The original model-catalog ComfyUI
provider/import remains unchanged. Read-only checks enumerate mounted local drives and identify multiple
installations using known metadata, shortcuts, running backend paths and a bounded directory search.
These optional discovery hints are not required by either directory selection
or independent installation; the original launcher does not need to be running.

## Ownership

- The borrowed service owns its Python environment, models, extensions, execution queue and source outputs.
- Oxlyc owns each project/canvas/node draft, frontend settings, workflow files, receipts and imported outputs.
- Drafts and receipts are under `<project>/.oxlyc/comfyui/<canvas-node-hash>/workflow.json`.
- Editor user data is next to the draft. Its `/userdata`, `/settings`, `/users` endpoints never write to the
  borrowed service. Copying a canvas workflow clones the graph, not the source's task history.
- Completed output bytes are streamed, unmodified, to `<project>/assets/generated/comfyui/<run-id>/`.
  Stable output identities prevent repeated downloads and canvas duplication. Original service files remain.
- Source uploads are redirected to a scope-specific `input/oxlyc/<scope-hash>` folder with overwrite disabled.

## Execution

A sandboxed Electron editor loads the **complete frontend supplied by the connected ComfyUI service**.
It does not load one permanent editor per canvas card, and does not redistribute MiniMax's desktop plugin.
An editor-specific loopback proxy forwards static files, node schemas, templates and WebSocket traffic.
It isolates workflow storage and filters both legacy history/queue and the newer jobs API by owned prompt ids.

The real frontend's `loadGraphData`, `graph.serialize`, `graphToPrompt` and `queuePrompt` handle editing,
subgraph expansion, node validation and extension hooks. Periodic draft snapshots and a final close-time
snapshot preserve unsaved edits. Canvas Run uses the currently open graph, or creates a temporary hidden
editor to run the saved graph. The editor Run button uses the same receipt tracking path.

Before `POST /prompt`, a durable run identity is persisted and included in `extra_data`. A lost response
is reconciled against queue/history; it is never automatically resubmitted. The main process gathers all
image/video/audio/model/text output descriptors. UI materialization checks project and canvas identities
and records delivered output ids. Failed downloads can be retried without rerunning generation.

Cancellation uses `/api/jobs/<owned-prompt-id>/cancel`, which the installed MiniMax 0.34.1 backend implements
with an atomic `interrupt_if_running`. No global interrupt or queue-clear request is forwarded. Unknown
service versions that lack this endpoint fail the cancel action rather than falling back to global cancellation.
Environment-changing Manager actions are not exposed through the workflow proxy.

## Select an existing local installation

Use **使用已有本地安装 → 选择已有目录 → 使用此目录启动并连接**. The chosen directory can be the
ComfyUI source folder (containing `main.py` and `comfy/cli_args.py`) or a recognized portable package root.
Oxlyc locates the selected package's `.venv`/`venv`/`env`, `python_embeded`/`python_embedded`, SimpAI's embedded
environment, or the selected MiniMax backend's split Python environment. Known Desktop installation records
can explicitly associate an external Python. Python, CPU/DirectML overrides and custom-node loading are
under collapsed **高级设置**; the normal flow requires only one folder. Missing or invalid environments
receive a repair/independent-install explanation. An explicit interpreter override remains available.
The code does not silently use system Python or execute a third-party batch launcher.

This route runs the existing interpreter and code directly, without downloads, pip installs or copying models.
It validates required dependencies and data-isolation flags before starting. Unknown/older layouts that cannot
provide these flags fail with an actionable error; the user can still connect to their separately started service.
Auto startup probes the selected Python's actual PyTorch CUDA/MPS and DirectML availability, using native
GPU arguments when available, DirectML when supported, and `--cpu` otherwise. This does not infer CUDA
support merely from the computer's GPU. Only related package interpreters are tried if one fails validation.

Multiple results display their full installation paths, with no arbitrary first selection. Selecting another
folder clears the previous manual interpreter and mode, and stale inspection responses cannot replace the
new selection. Successful installation history is stored in `comfyui-local-installations.json`; activation
still occurs only after health checks. Failed selection leaves the previous working binding intact.

Windows disk discovery uses CIM (fixed/ready removable drives, excluding network/CD drives), independently
of the Oxlyc executable or user's home drive. Shortcut/process hint failure does not discard discovered
drives. The asynchronous directory walk has a 600-directory total limit, separate per-origin budgets,
three-level depth limit and 1,000 entries per directory. It skips model, Python, cache and custom-node trees
and does not recurse through directory junctions. Exact recorded paths are inspected even when deeply nested.
**重新检测** bypasses the discovery cache. This is not an exhaustive search of arbitrary folders: users can
select an unlisted package themselves. Detection establishes layout/Python presence; dependency validation
and execution happen only after the user requests startup.

Desktop layout references: [legacy basePath configuration](https://github.com/Comfy-Org/desktop/blob/main/README.md),
[installation records](https://github.com/Comfy-Org/Comfy-Desktop/blob/main/src/main/installations.ts),
[Python layouts](https://github.com/Comfy-Org/Comfy-Desktop/blob/main/src/main/lib/pythonEnv.ts), and
[data directories](https://github.com/Comfy-Org/Comfy-Desktop/blob/main/src/main/lib/paths.ts).

The source code, Python environment and existing model files remain owned by the original installation.
Oxlyc stores a nonsecret selection in `<settings>/comfyui-local.json` and puts writable user/input/output/temp/
cache/database data under `<settings>/comfyui-local/<selection-hash>/data`. Its generated model search-path YAML
references original model directories without moving/copying their files. Startup disables Python bytecode
writes and uses the Oxlyc directory as the working directory. Removing/upgrading the original installation
can therefore invalidate the saved source/Python path; this route is reuse, not a separate environment clone.

**加载原安装的第三方节点** is opt-in. It is disabled by default because extension startup scripts can install
dependencies or write back to their own source/environment. Enabling it explicitly accepts those extension
behaviors; isolation of core ComfyUI data is not a sandbox for arbitrary extension code. Private cloud-node
credentials are not borrowed. The source installation's built-in model directories and recognized MiniMax
model-directory configuration are supported; arbitrary launcher scripts and custom launch arguments are not.

## Independent first installation (Windows x64)

`electron/comfyui/runtimeManifest.ts` pins the complete release URLs, SHA-256 and sizes in source control.
This download/install route does not depend on MiniMax installation files, a developer's configuration,
or a mutable latest manifest.

- CUDA 12: MiniMax backend bundle 0.1.11, 3,305,551,891 bytes, ComfyUI 0.34.1.
- CUDA 13: MiniMax backend bundle 0.1.11, 2,692,010,146 bytes; recommended for compute capability 12+
  with driver 580+. CUDA 12 is selected for supported older NVIDIA adapters with driver 560+.
- AMD/Intel DirectML and CPU: MiniMax bundle 0.1.7, 831,195,199 bytes, ComfyUI 0.30.0. CPU uses `--cpu`.
- All download a separate Astral standalone CPython 3.12.15 (46,388,793 bytes). This route never uses Hub Python,
  an existing venv, a globally installed pip, a system Git, or a system archive utility.
- Package source: `https://cdn.hailuoai.com/public_assets/comfyui-backend/` (MiniMax/Hailuo, not ComfyUI's official website).
  Python source: `https://github.com/astral-sh/python-build-standalone/releases/tag/20261021`.
- `tar@7.5.22` is a pinned **production** dependency for extraction, included in packaged builds.
- CPU/DirectML's published bundle declares a Manager requirement whose wheel is missing. Oxlyc installs
  core requirements offline, without the unused Manager requirements or `--enable-manager`.
  Manager/plugin installation is not implemented by this setup flow; private MiniMax cloud nodes still need
  their own account service. No account/token is copied from MiniMax.

The chosen directory must be empty or marked as owned by this installer. System roots, MiniMax's managed
folders, symlinks/junctions, and long paths are rejected. No existing files or installation are overwritten.
Downloads stream to hash-keyed `.part` files, resume with validated ranges and verify their pinned SHA-256.
Failures/cancellation preserve download progress. Install uses a fresh candidate directory and offline wheels;
only a candidate that starts and passes `/system_stats` and required `/object_info` checks becomes current.
An exclusive process lock prevents competing installs/starts. A failed candidate never replaces the current
pointer; incomplete candidates and downloaded archives are retained rather than deleting user-owned paths.

Layout:

```text
<settings>/comfyui-runtime.json        selected root (no secrets)
<root>/.oxlyc-runtime.json             ownership marker
<root>/current.json                   activated version/port
<root>/cache/                         verified archives and partial downloads
<root>/r/<candidate>/python/          independent interpreter and site-packages
<root>/r/<candidate>/comfyui-backend/  backend and offline wheels
<root>/data/{models,input,output,user,custom_nodes,temp,cache}/
<root>/{install,backend}.log
```

Services started by Oxlyc listen only on loopback, beginning at port 28188 and selecting another free port
on conflict. A per-port process lease prevents concurrent slow Python startups from selecting the same port
before their sockets bind. Already-running services are only probed/connected; their processes are never
restarted by setup. Startup verification matches both the exact backend entry and owned data directory.
Only the child tree spawned by the current operation can be stopped on failure/cancel, including the base
interpreter child created by a Windows venv launcher.
Healthy services remain alive when Oxlyc closes, preserving jobs. A later app instance restores the recorded
installation and reuses a matching service, or starts it when requested. Models are not downloaded or
migrated automatically; users can place models in `<root>/data/models`. Original canvas/project data and
the prior project-scoped workflow/output isolation remain unchanged.

## Acceptance and limits

Verified target: MiniMax-managed ComfyUI 0.34.1, Python 3.12.8, PyTorch 2.14.0+cu126, RTX 4060 Laptop GPU.
Tests use isolated Oxlyc settings/projects and the already-running service. The real execution fixture uses
`EmptyImage -> SaveImage` (two small images), requires no model download and makes no paid model request.
Its outputs are placed in a uniquely named `oxlyc/acceptance-*` directory on the borrowed service.

Commands:

```powershell
pnpm run typecheck
pnpm exec vitest run electron/comfyui/workflow.test.ts
pnpm run build:renderer
node tests/ux/comfyui-workflow.e2e.mjs
node tests/ux/comfyui-canvas.e2e.mjs
```

Evidence is written to `.artifacts/comfyui-workflow/`. The tests verify current unsaved graph execution,
all batch outputs and original hashes, storage isolation, draft reopening, production canvas controls,
idempotent result cards, project switching and an actual Oxlyc process restart.

Validation on 2026-10-26: 105 related tests across nine Vitest files passed; application and Electron
typechecks passed; the complete production build passed and `ensure-build-fresh` reports `fresh: true`.
Both real Electron acceptance scripts passed. The workflow editor test additionally verified the scoped
jobs API and an isolated input upload followed by `LoadImage -> SaveImage`. No model or paid API was used.
Focused lint has no code warnings (the existing package-module-format warning remains).
The repository-wide file-size gate still fails on pre-existing oversized files; it is not a full-suite pass.

First-install acceptance on 2026-10-26:

```powershell
pnpm exec vitest run electron/comfyui/runtimeDownload.test.ts electron/comfyui/runtimeSafety.test.ts
node tests/ux/comfyui-install.e2e.mjs
node tests/ux/comfyui-setup.e2e.mjs
node tests/ux/comfyui-runtime-restart.e2e.mjs
```

The CUDA 12 path downloaded both real archives into an empty directory, verified hashes, installed all
core dependencies offline, started with an isolated Python and produced two model-free images. Subprocess
PATH contained only Windows system directories, with deliberately invalid host PYTHONHOME/PYTHONPATH to
prove they are removed. New settings contained no MiniMax installation information. The full editor and
production canvas tests also passed against this freshly installed backend, including all outputs, input
upload, exact output hashes, scoped jobs, project switching and app restart. 121 related tests across 11
Vitest files passed. This is isolated fresh-state acceptance on the Windows test machine, not a pristine
Windows VM or proof for all GPU drivers.

The production first-use UI additionally exercised directory selection, the smaller CPU package, progress,
offline installation, and automatic connection/editor opening. It found and fixed the incomplete upstream
Manager wheel requirement; retry retained verified downloads and used a new independent candidate.
Existing local services were hidden from discovery **only in the test wrapper**, without stopping MiniMax.
The same complete workflow-editor acceptance also passed on the CPU backend (ComfyUI 0.30.0), including
two outputs, original hashes and LoadImage. A stopped managed runtime was restarted while another server
occupied its old port: the new port was recorded, the other server was untouched, and model/output sentinels
were preserved. Test teardown stops only its own idle Python executable after exact path/command checks.
Artifacts and detailed receipts are under `.artifacts/comfyui-install/`. Actual CUDA 13 and AMD/Intel GPU
execution are not covered by this machine; those variants use the pinned upstream packages and hardware
selection tests. No model download or paid generation is part of these checks.

This acceptance does not establish compatibility with every third-party node or paid MiniMax model.
Private cloud nodes still depend on the service's own login/permissions. There is no attempt to
copy MiniMax credentials. Automatic backend upgrades and a source diff against official ComfyUI
remain deferred. Canvas-level input binding and agent tools are
not part of this connection slice; workflow parameters and input selection are edited in the full editor.

Local-directory acceptance on 2026-10-26:

- With MiniMax Design closed, Oxlyc launched its existing ComfyUI 0.34.1/Python directly and produced two
  model-free images. Source content hashes and Python/model tree metadata were unchanged. The full workflow
  editor acceptance also passed against this backend, including output hashes, input upload and scoped jobs.
- A portable-layout fixture on D: reused an existing independent CPU interpreter and ComfyUI 0.30.0 source.
  Both direct startup and real Electron directory-picker/automatic-editor-opening acceptance passed. This
  fixture uses a Python directory junction; it is not a clean official Windows portable-package installation.
- The two starts ran concurrently and received different ports. Saved selections restored the correct service.
- Cancelling startup through a real Windows venv stopped its base-interpreter child as well as the launcher.
  The existing independent CUDA installation also passed restart, occupied-port fallback and model/output
  preservation checks after the shared launcher change.
- 206 related tests across 18 Vitest files passed, including local layout detection, model references,
  port reservations and failed-selection preservation. This does not represent the repository's full suite.

Scripts: `tests/ux/comfyui-local.e2e.mjs`, `tests/ux/comfyui-setup.e2e.mjs` (with
`COMFYUI_SETUP_LOCAL_DIRECTORY`), and `tests/ux/comfyui-local-cancel.e2e.mjs`. Evidence is under
`.artifacts/comfyui-local/` and `.artifacts/comfyui-install/`. Local acceptance teardown matches both the
selected Python and the exact owned data directory before stopping only the test process tree.

SimpAI frontend compatibility, 2026-10-26: its ComfyUI 0.42.0/frontend 1.57.1 returns a reactive Workflow
object from `loadGraphData`. Returning that object across Electron's execution boundary caused
`An object could not be cloned` even though the backend was healthy. Oxlyc now awaits graph loading inside
the editor and transfers only completion; graph snapshots cross the boundary as JSON. Explicit frontend
load failures still propagate. The full editor acceptance passed on this existing SimpAI service, including
unsaved edits, batch output hashes, isolated uploads, scoped jobs and draft recovery.

Customized distributions can contain core startup side effects outside the standard data flags. This
SimpAI build's `simpai_extra_paths.py` rewrites its own `extra_model_paths.yaml` at startup, even with custom
nodes disabled. Local reuse redirects standard ComfyUI data; it is not a filesystem sandbox for modified
backend code. The compatibility investigation used the already-running service and did not reinstall,
upgrade or patch its environment. Arbitrary third-party source immutability is not guaranteed.

Cold Canvas Run also exposed a frontend startup race: `window.app` becomes available before the frontend
finishes restoring its own initial workflow. Oxlyc now waits for its native loading state to complete before
loading the project draft. Real canvas acceptance then passed creation, execution, both result cards,
project switching and application restart recovery on the isolated 0.34.1 backend.

C-Think's former quit cleanup discovered every Python command containing `SimpAI_Studio`, which could stop
a separately launched ComfyUI. Quit now stops only the C-Think launcher owned by that app instance.
Explicit C-Think Stop may additionally match the configured installation's exact launcher/interpreter;
it excludes standalone `comfy/main.py` processes. Four ownership regression tests cover these boundaries.

Single-folder and multi-install acceptance, 2026-10-27:

- 80 related tests across 13 Vitest files passed (`electron/comfyui` and SimpAI process ownership), including
  multiple simulated drive roots, multiple installations on one drive, Chinese/spaced paths, crowded-drive
  fairness, deleted/offline paths, model-tree exclusion, junction deduplication, ambiguous package selection,
  SimpAI levels, explicit split Desktop associations, CPU/native/DirectML selection and failed-switch safety.
- Real production Electron used empty settings and a restricted system PATH with invalid inherited Python
  variables. Filesystem discovery listed two installations (one deliberately inert fixture), did not select
  the first, and switching to the D: portable fixture started it without Python/mode input. The full editor
  opened automatically. No backend archive was downloaded. Screenshot and receipt:
  `.artifacts/comfyui-install/local-directory.png` and `ui-local-acceptance.json`.
- Direct real startup in auto mode produced two model-free images, restored its saved binding, and confirmed
  source content hashes plus Python/model tree metadata were unchanged. Receipt:
  `.artifacts/comfyui-local/generic-acceptance.json`. Only this test's owned process was stopped afterward.
- A read-only live scan found installations on C:, D: and E: without fixed drive-letter assumptions.
  `.artifacts/comfyui-local/multi-drive-discovery.json` records the bounded scan, including its limit flag.
- Application/Electron typechecks, production build and focused lint passed (the pre-existing ESLint
  package module-format warning remains). This is not a repository-wide suite, a pristine Windows VM,
  or execution acceptance for every third-party distribution, Conda environment or GPU driver.

Environment dialog refinement, 2026-10-27:

- Setup has three tabs: existing local installations, an Oxlyc-managed download, and running services.
  Auto-discovered and manually selected local folders share one list. Python overrides, runtime mode,
  custom-node controls and model paths remain available under details; switching tabs preserves edits.
- Each tab exposes one primary action in a fixed footer. Only the panel body scrolls; installation cards
  no longer have their own scrollbar. Download size and required disk space remain visible, with source
  details collapsed. Backend installation, selection and data ownership contracts are unchanged.
- Production Electron acceptance passed with fresh isolated settings for local-folder startup and reuse
  of an existing owned CPU package. Both opened the full editor and reconnected to the running service;
  the owned-installed panel also started/connected successfully. No archives or models were downloaded.
- Real renderer viewports of 1100x760 and 520x620 retained the primary action on screen, including expanded
  advanced settings at 1100x760. Tab keyboard navigation and input/override persistence passed. The existing
  open-editor service-switch guard still blocks the operation and shows its message without IPC internals.
- Typechecks, production build and focused lint passed. Screenshots and receipts are in
  `.artifacts/comfyui-install/` (`local-directory.png`, `local-narrow.png`, `first-install.png`,
  `service-running.png`, `owned-installed.png`, `ui-local-acceptance.json`, `ui-reuse-acceptance.json`).
  This UI pass did not repeat the full workflow-generation or repository-wide test suites.

Manual-install persistence and workflow-location correction, 2026-10-27:

- Previously the directory picker only changed renderer state; history was written after successful
  startup. An unstarted manually added installation could disappear when changing the selected card
  or recreating the dialog. Explicit selections now write an atomic `comfyui-added-installations.json`
  immediately, independently of the active service binding. Invalid additions leave existing records
  untouched. Unavailable remembered paths remain listed with a status and recover when available again.
- Discovery previously spent a disk's quota on unrelated root-level folders before visiting a nested
  named package. It now prioritizes package/container names and stops descending into identified packages,
  while retaining per-origin budgets and model/cache exclusions. A read-only live scan now finds the
  previously missed D-drive SimpAI installation alongside the E-drive installation; bounded scanning is
  still not an exhaustive search of arbitrary disk nesting. Receipt: `discovery-after-priority-fix.json`
  under `.artifacts/comfyui-local/`.
- The dialog now exposes the exact project/node storage location, opening that folder and importing an
  existing workflow. `workflow.json` is the application's automatic draft/receipt record; editor named
  saves live under `userdata/workflows`. A portable JSON is available through Export. Selecting another
  Python/backend does not switch these project files or automatically import a third-party workflow library.
- 39 focused tests across four files passed, including same-disk scan starvation, remembered/offline
  selections, active-binding preservation and project storage isolation. Production Electron acceptance
  added a folder outside scan roots, switched selection, rescanned, fully quit/relaunched the isolated app,
  and confirmed the unstarted installation remained. It then started the test runtime, opened the full
  editor, saved to the displayed location and imported JSON without altering the source file. Typechecks,
  production build and focused lint passed. No user runtime was restarted or downloaded. Artifacts:
  `.artifacts/comfyui-install/ui-local-acceptance.json`, `workflow-location.png`, and
  `.artifacts/comfyui-local/persistence-*.log`.

Explicit service stop, 2026-10-27:

- Running services started by Oxlyc expose Stop in the service tab and beside their matching local or
  managed installation. Closing the editor does not stop the backend. Externally started services direct
  users to the original launcher; process stopping is currently supported on Windows only.
- Launch receipts and recorded runtime roots recover owned services after an app restart or installation
  switch. Earlier launches can be recovered from their bounded owned launch logs. Stop verifies the actual
  listening PID, exact Python/core/data paths and process creation identity before terminating that tree;
  Windows venv launcher/base-interpreter pairs are supported. It never kills Python processes by name.
- Before stopping, open editor drafts are captured and the backend queue is checked twice. Running or
  pending tasks require explicit confirmation; unknown queue state or failed draft capture refuses stop.
  Stopping terminates the service and interrupts its unfinished tasks; saved workflows, models and result
  files are retained. Active workflow receipts for the interrupted prompt IDs are marked cancelled.
- 47 focused tests across five files, application/Electron typechecks, focused lint and production build
  passed. Real isolated Electron acceptance passed for both a local portable fixture and an existing
  managed CPU installation: full app restart, service recovery, stop, retained draft/workflow/model data,
  restart and a second stop from the installation tab. Busy-task counts in the confirmation UI were
  simulated; actual process/port shutdown used real idle ComfyUI backends. No live GPU job was interrupted.
- A separate real Windows venv test stopped one synthetic HTTP service while preserving another service
  using the same interpreter and core path with a different data root. All test-owned services were stopped;
  user services were untouched. These are focused acceptance checks, not the repository-wide suite.
  Evidence: `.artifacts/comfyui-local/stop-*.log`, `stop-process-acceptance.json`, and
  `.artifacts/comfyui-install/ui-local-acceptance.json`, `ui-reuse-acceptance.json`,
  `stop-service.png`, `stop-confirmation.png`. Scripts: `tests/ux/comfyui-setup.e2e.mjs` with
  `COMFYUI_SETUP_TEST_STOP=1`, and `tests/ux/comfyui-stop-process.e2e.mjs`.

Automatic environment workflow libraries, 2026-10-27:

- A verified owned service now supplies its original installation's saved workflows and package presets
  to the native editor sidebar under `环境工作流`. Sources include standard `user/default/workflows`,
  SimpAI's sibling `workflows`, known MiniMax userdata layouts and the owned service's saved directory.
  Groups show the drive/install location and category. External services use their official read-only
  userdata API; remote-reported filesystem paths are never opened locally.
- The project userdata handler merges source files with project files for both list API versions. Reads
  use the source until edited; saves and renames create project files, and deletion hides a source item
  only for that project. Original installation files are never modified by these operations. Switching
  services updates the source library while preserving project edits and the active draft. Source scans
  exclude child symlinks, non-JSON files and files exceeding the existing 16 MiB workflow limit; traversal
  is bounded to 20,000 directory entries and 12 levels. Native refresh rescans the selected library.
- API-format package presets open through the frontend's own `loadApiJson` importer, retaining its widget,
  connection and missing-node behavior. This does not install missing nodes/models or guarantee that
  every preset can execute; API JSON does not contain the original editor layout.
- Live inspection found 45 saved graphs plus 162 package presets in the E-drive SimpAI installation
  (159 of the package presets were API format). The full 0.42.0/1.57.1 editor listed all 207 through the
  production library resolver. Actual sidebar clicks opened graph/API fixtures, retained API widget
  values and captured a project draft. Saving over a source name remained project-local; a second
  project still read the original. SHA-256 hashes of all 207 original files were unchanged. No generation
  or environment installation ran. Script: `tests/ux/comfyui-library.e2e.mjs`; evidence:
  `.artifacts/comfyui-library/acceptance.json`, `library-opened.png`, and
  `.artifacts/comfyui-local/library-*.log`.
- 32 focused tests in four files passed, including source switching, native list formats, renames,
  persistent hides, cross-project isolation, traversal rejection and remote GET-only access. Typechecks,
  focused lint and production build passed. This is not execution acceptance for all 207 presets.
- The separate D-drive startup failure was traced to its code requiring `comfy-kitchen==0.2.40` while its
  bundled Python contained 0.2.35; startup failed importing `comfy_kitchen.int8_decode`. Oxlyc now shows
  the missing module and original-install repair guidance instead of only a generic startup failure.
  The D-drive installation and its dependencies were not changed.
