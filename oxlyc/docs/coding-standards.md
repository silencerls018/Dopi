# Coding Standards

## Tooling

- TypeScript is the default language for application and package code.
- Prettier is the formatting source of truth.
- ESLint is the linting source of truth.

## Formatting

- Keep the existing Prettier settings.
- Do not reformat unrelated files while making a focused change.
- Prefer the repository's current style in the file you are editing.

## TypeScript

- Keep types explicit when they improve readability or prevent ambiguity.
- Avoid `any` unless the existing code already requires it.
- Remove imports and variables made unused by your change.
- Keep module boundaries clean and move shared code into `packages/*` when it is genuinely reused.

## Code Organization

### Component Responsibility

- Keep each component focused on a single UI or business responsibility.
- Do not combine data fetching, complex state handling, business calculation, and UI rendering in one component.
- If a component is carrying multiple responsibilities, split it into child components, hooks, utils, or services first.
- Page-level components should orchestrate flow and assemble data, not hold large amounts of UI detail.
- Shared UI components must stay free of business-specific logic, and business components should not be over-abstracted into vague generic wrappers.

### File Split Rules

These rules apply to developers and AI assistants working on Dopi. The goal is to let someone change one behavior without having to understand or retest unrelated features.

1. **Choose the owner before adding code.** Keep entry points focused on coordination. Put UI in components, stateful interactions in hooks or controllers, and persistence and API calls in their respective modules. For example, keep pet movement in the life cycle and pointer capture in the input module. Keep closely related logic together and avoid circular imports.
2. **Review size as the file grows.** Aim for 400–500 lines or fewer where practical. Above 500 lines, check whether independent responsibilities can be separated. Split earlier if they are already mixed. Avoid arbitrary chunks, catch-all utility files and wrappers that only forward calls.
3. **Respect the enforced limit.** The default maximum is 800 lines for tracked `.ts` and `.tsx` files under `oxlyc/src/` and `oxlyc/electron/`. The [size check](../scripts/check-file-sizes.mjs) lists the files with stricter limits and the exact exclusions for tests, declarations and translation data. Keep stricter limits from growing. When a refactor reduces one of those files, lower its recorded limit to match.
4. **Fix the source of growth.** For generated code, split the generator output by domain, regenerate and compare the resulting data. Do not edit generated files by hand, compress code onto fewer lines, raise limits or add exclusions to pass the check. Any exceptional change to the rules requires explicit human review.

#### Before and after a refactor

- Record the affected flows and existing test failures first. Keep behavior changes separate. Preserve public imports, desktop message names and responses, saved project formats, settings, UI behavior and error recovery.
- From `oxlyc/`, run `pnpm run check:filesize`, `pnpm run typecheck` and the affected tests. The size check uses `git ls-files`. Check untracked files separately and rerun the check once new files are tracked.
- Verify the affected user flows. For startup or storage changes, use an isolated fresh profile and a copy of an existing project. For desktop entry points or dynamic imports, build and launch the app. Report what passed, what failed and what was not tested.

### React Split Signals

- Split when JSX becomes long enough to hurt readability.
- Split when a component contains multiple independent business sections.
- Split when `useState`, `useEffect`, `useMemo`, or `useCallback` accumulate heavily.
- Split when a component owns complex forms, dialogs, lists, canvases, drag-and-drop, or similar isolated logic.
- Split when the same UI or logic repeats in multiple places.
- Split when a component must handle data fetching, permission checks, event dispatch, and rendering details at the same time.

### Recommended Feature Layout

- Prefer feature-oriented folders when a module grows beyond a small surface area.
- Keep related components, hooks, services, utils, constants, and types close together.
- A typical layout can look like:

```bash
src/features/example/
├── index.tsx
├── components/
│   ├── Header.tsx
│   ├── ContentList.tsx
│   └── ActionPanel.tsx
├── hooks/
│   ├── useExampleData.ts
│   └── useExampleActions.ts
├── services/
│   └── exampleApi.ts
├── utils/
│   └── formatExample.ts
├── constants.ts
└── types.ts
```

### Coding Expectations

- Prioritize readability over minimizing file count.
- Do not abstract for abstraction's sake.
- Use clear names that describe responsibility.
- Follow the current module's directory structure and coding style first.
- When touching old code, if a single file is clearly too large or too mixed, refactor it carefully without changing behavior.

## Verification

- Use the narrowest useful check first: package-level lint, typecheck, or build.
- For larger changes, run the scripts from the root.
- If a change affects formatting, run Prettier on the touched files only.
