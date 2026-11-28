# Design

This folder is the single entry point for reusable frontend visual primitives.

Use this folder for:
- shared panels, inline surfaces, buttons, badges
- shared form controls, modal/drawer shells, tables, and page shells
- brand and workspace identity elements
- other UI atoms that should stay consistent across workbench, project pages, canvas, and stats surfaces

Current primitives:
- `PanelCard` / `InlinePanel`: shared bounded surfaces.
- `DesignButton` / `DesignBadge`: Mantine-backed shared controls for legacy admin/share surfaces that need Mantine props such as `loading`, `component`, or table/modal integration.
- `IconActionButton`: Mantine-backed icon action for legacy Mantine surfaces.
- `WorkbenchButton` / `WorkbenchIconButton`: native workbench actions for dense canvas, timeline, preview, and creation controls.
- `StatusBadge`: shared semantic status badge.
- `DesignCheckbox` / `DesignTextInput` / `DesignTextarea` / `DesignSelect` / `DesignNumberInput` / `DesignSegmentedControl`: shared Mantine-backed form controls.
- `DesignModal` / `DesignDrawer`: shared overlay entry points.
- `DesignModal`, confirmation/input dialogs, toasts and task-center panels share the existing theme tokens and `DotMatrixIcon` vocabulary. `feedback.css` owns modal surfaces, dotted dividers, actions and focus states. Keep Mantine focus trapping/queue behavior and task actions intact; native desktop notifications retain the operating system presentation.
- `DesignTable`: shared table entry point for admin and management surfaces.
- `DesignPageShell`: shared top-level page wrapper.
- `OxlycBrand` / `OxlycAILabel` / `OxlycStepper`: oxlyc identity and navigation markers.
- `BodyPortal`: shared body-level portal helper.
- `oxlycDesignTokens` / `buildOxlycTheme`: token and Mantine theme entry.

Keep it small and centralized:
- add new reusable visual primitives here first
- keep old `ui/*` and `workbench/oxlyc/*` paths as thin re-exports only
- do not duplicate styling logic in feature pages when a shared primitive exists

Workspace visual rules:
- `--oxlyc-bg`, `--oxlyc-paper` and `--oxlyc-accent` share the studio palette in both themes; update `tailwind.config.ts` and its `theme/oxlyc-tokens.css` mirror together.
- `studio-surface` is the workspace background; `studio-grid` adds the shared quiet dot pattern to browsing areas. Keep editors, readable text, forms and media previews on solid surfaces. Preserve user-selected canvas backgrounds.
- `studio-panel-header` and `studio-toolbar` provide the same background and dotted divider. Sidebar titles use 13px semibold; page titles use 24–28px. Use 12px panel gutters and 12–16px card gaps.
- Use `DesignSearchInput` (36px for library toolbars, 30px for dense controls), `studio-card`, shared radius/border tokens and the purple accent for focus/selection. Keep semantic status and media-kind colors.
- Verify the actual rendered light/dark views and narrow containers; keep library data, actions, preview sizing, virtualization and persistence unchanged.
