# OiiOii account and canvas integration

Entry: Settings → Models and services → Account login → OiiOii. The first sign-in installs the official `@oiioii/cli` distribution if needed, opens official browser authorization, verifies the account with `points balance`, and syncs `inspect models`. Select or create an OiiOii workspace for each local project. Image, video, and audio models then appear in the existing canvas model picker.

The adapter is pinned to CLI **0.1.11**, inspected on 2026-10-25. Different installed versions require the settings update action. Installation uses the [official bootstrap](https://www.oiioii.tv/cli), verifies the candidate before switching the application pointer, and leaves the previous runtime available on failure. The official Windows installer registers its command directory in the user's PATH.

## Data and capability boundaries

- Official CLI credentials stay in the official CLI configuration (`~/.oiioii`, or `OIIOII_CONFIG_DIR`). The renderer and model catalog receive no API key; the catalog has only an account scope sentinel. The default CLI backend is `api.oiioii.ai`. Account/workspace sharing with `oiioii.tv` has not been verified; the authorized account's returned list is authoritative.
- `<settings>/oiioii/canvases.json` binds credential scope + local project ID to an official workspace ID. The CLI's global default workspace is never changed. Every generation and query receives an explicit `--workspace`.
- Model variants retain their exact official numeric ID. Ratios, sizes, durations, reference requirements and membership restrictions are projected from the catalog. Restricted, retired, and unsupported models are disabled; refresh failures preserve the prior catalog. Image edit is limited to the official CLI's one source image. Seed Audio's image and audio references use separate modes because the CLI rejects mixing them.
- Nodes retain the model's non-secret capability snapshot for reference links and saved projects; execution refreshes against the current catalog. Metadata is also preserved by model selection and derived image nodes. The task runtime uses the current official catalog and balance before a submission, then performs the CLI's non-billable `--dry-run` validation.
- Task receipts under `<settings>/oiioii/jobs/` retain the original project, account, workspace and official task ID. Queries and result imports stay with that receipt when the user changes the selected canvas. Reconstructing an evicted runtime task preserves its project ID. Ambiguous submission failures do not automatically resubmit.
- Inputs use the official resource upload; results use `record open` and the existing project asset store. This integration generates into the selected official workspace and imports results locally. It does not synchronize the two canvases' coordinates, edges, or pre-existing nodes.

## Validation

No real paid generation was run. Real user credentials, projects and the user's running Electron instance were not used in acceptance.

- Focused Vitest suite: OiiOii catalog/jobs/schema, canvas reference routing, automatic image modes, task actions, LibTV sync, and runtime recovery.
- `tests/oiioii-official-cli.contract.mjs`: actual official CLI 0.1.11 process with all fetches intercepted; catalog plus eight image/video/audio/reference `--dry-run` requests. Unrecognized network requests fail the test.
- `tests/ux/oiioii-settings-desktop.e2e.mjs`: isolated production Electron, real renderer/preload/IPC/catalog/task/asset persistence, simulated remote CLI boundary. Covers install/login, restricted model filtering, failed selection rollback, create/open workspace, binding persistence, image/video/audio result import, recovery with a different project active, model parameters, the canvas generation button, and logout. Screenshots and the report are under `.artifacts/oiioii-integration/desktop/`.
- Renderer and Electron TypeScript, focused ESLint, and the full production build.

Live browser authorization, the user's actual model list, end-to-end official bootstrap installation, and real billed generation remain unverified. macOS/Linux bootstrap paths were checked in the official script but were not executed on those platforms.
