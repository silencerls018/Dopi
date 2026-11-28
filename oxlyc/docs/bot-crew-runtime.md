# BOT Crew Runtime

## Authority

Explicit user requirements take precedence over creative defaults. The managed
role skills under `resources/film-crew-profiles-v2/profiles` define the current
creative workflow. The supplied engineering manual is reference material, not a
second source of instructions. Runtime profile copies are synchronized from the
managed resources; SOUL files remain identity and style.

Validation is subordinate to these skills. It checks same-run dependencies,
identity, dialogue ownership, coverage and data needed by the assembler. It does
not require a cut at every turning point or an extreme treatment of priority
shots. There is no unconditional three-department requirement. Art is required
only when explicitly declared for asset production.

New tasks declare `timing_owner: dp-final-timing/v1`. The director supplies
untimed dramatic intent, acting focus and physical anchors. Acting supplies
integer performance estimates. Cinematography supplies final integer shot
durations, event windows and generation groups. Overlapping performance and
camera work are not mechanically added together. The program assembles these
approved sources without changing sealed handoffs or inventing missing designs.
Tasks without this marker retain the legacy director-timed path.

Internal durations and event boundaries use integer seconds. Fractional timing
is rejected before normalization, not rounded. Non-time values such as optics
may remain fractional. This is a planning contract, not a guarantee of precise
timing from the video model. Historical saved data remains readable; it is not
automatically rewritten into a new production.

Program projection keeps internal time ranges and visibility enums out of the
model-facing prose. Concise positive descriptions are authored by the role
skills, not produced by deleting negative words from completed prompts. Exact
dialogue and quoted words remain unchanged. New camera designs describe framing,
position, movement, focus, depth layers, lighting, atmosphere and sound rather
than numeric lens or aperture settings. Historical optical specifications remain
readable. Current SWS packages use structured timing rather than requiring a time
axis inside the prose.

Skill prose does not automatically rewrite code: changes to structured handoff
fields must also update the assembler and its validation tests.

## Native UI and Routing

BOT mode embeds the pinned Hermes Desktop Bots list and native group workspace.
Private chats now render the pinned official ChatView, including transcript
conversion, streaming parts and blocking input cards. Electron owns the real
WebSocket; the adapter supplies the native gateway and composer scopes. Canonical
Bot Chats are project-scoped and new sessions use the project directory. Legacy
sessions with no chosen workspace can be bound after checking persisted metadata;
sessions owned by another directory are not moved.
Each project starts its own official default-profile gateway before opening its
Desktop APIs or chat socket. Hermes owns canonical `bot_relay` admission, queueing,
receipts and execution; a Desktop `serve` process alone cannot receive dispatches.
Project homes do not inherit an external host API connection. Their gateway shares
the existing managed startup, readiness, update and shutdown lifecycle.
Chat and group RPCs connect to that authority using the pinned official Desktop
`HermesGateway` client, bundled unchanged by `build-hermes-gateway.mjs`. The installed
Python runtime discovers the owner and mints Desktop's private host-scoped ticket.
The official client owns attachment, replay, admission and control translation.
Management HTTP APIs retain their Desktop backend. A legacy `serve` socket does
not count as an authority viewer: Hermes stores an unviewed completion as a note
without calling the model, so simply starting the gateway is insufficient.
The generated bundle retains Hermes' license notice. No upstream Agent
source update is needed. This embed targets local profiles; it does not claim
all remote-connection features of the standalone Desktop application.

Bot identity and configuration are native profile settings. Canonical room
history and membership are owned by the project's official gateway. Legacy room
history remains in `.oxlyc/hermes-bots.json`; the official Start gateway group
action creates its canonical successor without replaying old messages. The embed
reports the active workspace's visibility so the official room can load and poll.
Server room mirrors and revision keys are project-scoped. Explicitly deleted default rooms
are not recreated. Existing Oxlyc chat archives remain accessible through the
history control.

Native missing-session RPC errors retain their numeric codes and details across Electron
IPC, so new group sessions can be created without treating transport errors as
permission to create duplicate sessions. Ambiguous mutations are not replayed.

## Formal Production

The production control creates an idempotent task on the active project board:

`director -> acting direction -> cinematography -> program assembly -> canvas`

New `oxlyc_crew_work` productions bind `coverageVersion: 1` to the immutable
work reference. Existing productions keep their saved contract, including when
imported through the historical entry. A covered production cannot remove this
marker through the lower-level delivery API.

Photography supplies a complete group-local `performanceTimeline` and per-shot
`spatialContinuity`. A formal event keeps one owning `eventIds` reference while
its time range may span visual cuts and overlap other events. Cross-shot prose
appears once above the shots; each shot receives its intersecting interval.
Reaction triggers identify a same-group source event, an exact source excerpt
and an authored time. These checks establish declared timing consistency, not
measured word alignment. Shortening an acting estimate requires an explicit
timing basis. Existing creative choices, including an uninterrupted long shot,
remain available.

An explicitly authored `environmentOnly` shot may omit a character axis and new
acting events; it may still carry offscreen speech. Groups with no formal events
use an explicit empty timeline. An environmental insert does not reset the
preceding character axis. Spatial checks compare declared axes, observation
sides, eyelines and transition references, including event timing across groups;
they do not infer physical geometry from prose or certify generated video.

The legacy `gaffer` profile identifier is retained for the acting-direction
seat. Cinematography owns lighting. The camera card depends on the director and
the same-round completed acting card. The final card is owned by
`oxlyc-program-assembly`, depends on acting and camera, and uses
`execution_mode: program_assembly/v1`. Final assembly itself does not invoke
another language model; official completion notifications may resume the owning
role to continue the handoff. Missing assets are recorded honestly, not given
fake reference tags. Newly requested art can be dispatched independently.

Group discussion alone does not silently write to the canvas. The existing
accepted-final delivery bridge processes program output and persists video
prompt nodes, independently of the currently selected workspace tab.

Uploading a screenplay is staging input. Explicit director deliverable requests
receive the same creation-area orchestration context and project board identity;
consultation remains conversation. The adapter checks the director's Kanban
capability before describing formal dispatch as available. The private director
production button uses completed file attachments, or the current project script
when no attachment is staged, and returns the formal task receipt.

The Skills Hub is the official website. Only the local Hermes document can frame
its exact origin; website responses retain their own CSP. Both pinned picker
surfaces include loading, retry and external-browser controls. The official local
theme pre-paint script is externalized so the application keeps its strict script
policy. These main-process policy changes require a full application restart.

## Verification

- `pnpm run typecheck`
- `pnpm run build:hermes-capabilities`
- `pnpm run build:renderer`
- `pnpm run build:electron`
- `node tests/ux/hermes-bots-embed.e2e.mjs` tests the real native renderer with a
  mock transport: new sessions, all-member routing, persistence and mobile layout.
- `node tests/ux/hermes-bots-live.e2e.mjs` tests an isolated Electron application
  and real profile backends. Set `OXLYC_LIVE_MODEL_TEST=1` to run a paid model
  production through the real board and assert persisted canvas delivery.
- `node tests/ux/hermes-bot-authority.e2e.mjs` exercises real project gateways and
  Desktop entry points with a local model fixture: canonical delivery and reply,
  same-ID replay, automatic director continuation, two-member canonical group
  replies, project isolation, restart and history preservation.
- `python -X utf8 -m unittest test_prompt_assembly test_workflow` from the bundled
  project-board plugin directory tests deterministic assembly without a model.
- `python -X utf8 -m unittest test_program_timing` exercises the installed Hermes
  board schema, dependency completion and program runner using isolated fixtures.

Live tests use a separate Hermes home, Electron data directory and host gateway
lock directory (`HERMES_GATEWAY_LOCK_DIR`) under `.tmp`. Settings and native
project roots are also explicitly isolated. Optional cleanup unlinks only test
folder references after application shutdown and retains the evidence files.
They must never stop the user's application or mutate a formal project. A full
application restart is needed to load changed main-process IPC and preload APIs.

### DP-Owned Timing Verification on 2026-09-30

- Focused regression: 235 TypeScript tests passed across 14 files; the plugin's
  complete Python discovery run passed 162 tests. Electron type checking and
  build passed.
- The installed Hermes native task schema was exercised in an isolated test
  database. Program assembly waited for cinematography completion, adopted its
  final duration, preserved exact dialogue and completed idempotently without a
  model call. Overlapping action and camera windows were accepted without adding
  their durations together.
- Managed director, acting and cinematography skills were synchronized to the
  active runtime profiles and checked for matching contents. The timing helper
  was copied to existing managed profile plugins. Old history was not deleted.
- This update did not rerun a paid-model creative review, video generation or
  live canvas delivery for the new timing policy. Earlier live results below
  apply to the earlier workflow. Existing sessions may retain old context; main
  process changes require an application restart.

### Earlier Director-Timed Workflow Verification on 2026-09-30

- Native component E2E passed: Bots list, fresh group sessions, all three member
  routes, persisted room history and mobile layout.
- Isolated paid-model production completed the director, acting and camera cards.
  The program-owned final card completed without a final synthesis model call.
  The existing renderer bridge persisted its video prompt node in the project.
- Focused TypeScript tests: 137 passed. Python assembly/workflow tests: 45 passed.
  Type checking and Electron build passed.
- Expanded regression is not all green: six assertions remain unresolved in
  `deliveryFirst`, `deliveryPromptFormat`, `directorSkillContract` and
  `videoUnitPlanning`. They cover older policy assumptions, dual-export counts,
  a missing `root-plan.md` reference and timing diagnostic codes. A separate
  plugin-install test hit its five-second timeout under the expanded run and
  passed all five cases when rerun on its own.

Old diagnostics must not be treated as a new run's result. Recovered workers
must review current comments and the saved draft instead of investigating app
source or rewriting completed upstream work.
