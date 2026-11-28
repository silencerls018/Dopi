# Crew delivery reading

`oxlyc-project-board` provides `kanban_read_result` in the existing `kanban` toolset. It does not override `kanban_show`, modify Hermes source, change workflow dependencies, or write task results while reading.

## Protocol

1. Call with `task_id` to obtain a catalog, content hash `version`, and section names. Catalog pages contain at most 24 entries.
2. Read selected sections with the same version. For the entire formal result use `section: "/"`; this avoids a separate call for every small metadata field.
3. Concatenate `content` strings in offset order until `next_offset` is null, then parse the reconstructed JSON. Each page is at most 8,000 characters of JSON text, not an independent JSON document. A changed source version is an explicit error, not an implicit restart or mixed snapshot.

Only formal `tasks.result` is read. Comments, events, run history, and original task instructions remain accessible through the unchanged `kanban_show`. Sources remain unchanged. Legacy Python dictionary strings are parsed with `ast.literal_eval`, validated as JSON-compatible objects, and exposed as canonical JSON; malformed or unsupported values fail explicitly. Structured future `kanban_complete` submissions are normalized through the project-binding hook. Ordinary prose results are unchanged.

## Isolation and limits

The board is derived from the app session binding or dispatcher worker binding. Foreign board arguments, foreign project task rows, unknown tasks, invalid task IDs, missing versions, and invalid offsets are rejected. The reader uses SQLite read-only mode and does not read arbitrary paths. Parsing is limited to 8 million input characters and 64 levels of nesting. Versions are checked on every page; readers should restart their selected sections if the source changes.

The `file` toolset remains available to director workers as a fallback; `terminal` is not newly enabled. Existing workers keep their loaded Python code and prompts. Do not automatically restart, duplicate, or unblock tasks during deployment; inspect current live state first.

## Verification

- `python -m unittest discover -s resources/hermes-plugins/oxlyc-project-board -p test_binding.py`
- `python resources/hermes-plugins/oxlyc-project-board/check_hermes_compat.py <managed-Hermes-source-directory>`
- Role provisioning, role profile synchronization, crew rules, and crew contract Vitest suites.

Tests cover Unicode, embedded quotes/newlines, multi-page reconstruction, catalog pagination, whole-result reads, version changes, cross-project rejection, safe legacy parsing, unchanged original database bytes, structured-submit normalization, and actual Hermes plugin registry dispatch. These checks make no model requests.

## Real-project regression

`managed-python tests/hermes/check_real_delivery_reading.py BOARD_DB TASK_ID ...` opens the source read-only, copies formal results into an isolated temporary board, reads them through the production reader, and verifies every field plus the canonical content hash. No live task state is changed and no model is called.

2026-09-10 regression: the affected root `t_05948e0b` reconstructed in 5 pages; camera `t_6553cd84` and light `t_fd970ea2` in 2 pages each. All fields matched, largest response was 9,377 characters. This verifies delivery integrity, not subjective model output quality.

The director skill explicitly gives the new result-reading protocol priority over legacy `kanban_show` result instructions. Mandatory stage reference reading is retained. An unavailable reader or persistent parse/truncation/version error must stop the current task with a concrete missing-data report; rewriting spillover files or hunting SQLite paths is not an authorized recovery method.
