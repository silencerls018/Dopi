# Historical crew delivery reading

This page describes the retired `oxlyc-project-board` reader and its stored results. Current BOT crews read fixed work references through `oxlyc_crew_work`; the `oxlyc-project-scope` plugin carries those references between native Hermes turns. To check the installed Hermes runtime in temporary profiles, run `node scripts/check-crew-integration.mjs <managed-python> <managed-hermes-source>`.

## Protocol

1. Call with `task_id` to obtain a catalog, content hash `version`, and section names. Catalog pages contain at most 24 entries.
2. Read selected sections with the same version. For the entire formal result use `section: "/"`; this avoids a separate call for every small metadata field.
3. Concatenate `content` strings in offset order until `next_offset` is null, then parse the reconstructed JSON. Each page is at most 8,000 characters of JSON text, not an independent JSON document. A changed source version is an explicit error, not an implicit restart or mixed snapshot.

Only formal `tasks.result` is read. Comments, events, run history, and original task instructions remain accessible through the unchanged `kanban_show`. Sources remain unchanged. Legacy Python dictionary strings are parsed with `ast.literal_eval`, validated as JSON-compatible objects, and exposed as canonical JSON; malformed or unsupported values fail explicitly. Structured future `kanban_complete` submissions are normalized through the project-binding hook. Ordinary prose results are unchanged.

## Isolation and limits

The board is derived from the app session binding or dispatcher worker binding. Foreign board arguments, foreign project task rows, unknown tasks, invalid task IDs, missing versions, and invalid offsets are rejected. The reader uses SQLite read-only mode and does not read arbitrary paths. Parsing is limited to 8 million input characters and 64 levels of nesting. Versions are checked on every page; readers should restart their selected sections if the source changes.

The `file` toolset remains available to director workers as a fallback; `terminal` is not newly enabled. Existing workers keep their loaded Python code and prompts. Do not automatically restart, duplicate, or unblock tasks during deployment; inspect current live state first.

## Verification

- The project-scope check above exercises native Hermes dispatch, compression and project isolation in temporary profiles. The historical installed-runtime command forwards to this check.
- `electron/kanban/finalStorageCompatibility.test.ts` checks saved project and desktop exports. The historical reader's own tests under `resources/hermes-plugins/oxlyc-project-board` describe its former protocol.

## Real-project regression

`managed-python tests/hermes/check_real_delivery_reading.py BOARD_DB TASK_ID ...` opens the source read-only, copies formal results into an isolated temporary board, reads them through the production reader, and verifies every field plus the canonical content hash. No live task state is changed and no model is called.

2026-09-10 regression: the affected root `t_05948e0b` reconstructed in 5 pages; camera `t_6553cd84` and light `t_fd970ea2` in 2 pages each. All fields matched, largest response was 9,377 characters. This verifies delivery integrity, not subjective model output quality.

The director skill explicitly gives the new result-reading protocol priority over legacy `kanban_show` result instructions. Mandatory stage reference reading is retained. An unavailable reader or persistent parse/truncation/version error must stop the current task with a concrete missing-data report; rewriting spillover files or hunting SQLite paths is not an authorized recovery method.
