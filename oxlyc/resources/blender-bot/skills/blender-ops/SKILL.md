---
name: blender-ops
description: Modify Blender scenes safely and run deterministic production recipes. Explicit, named, bounded creation, modification, deletion, overwrite, save, and export requests execute directly with one review after the batch; local-model import takeover, move/rotate/scale, named-object grids or duplicates, material/texture swaps, PBR materials, and local HDRI use scripts/blender_recipe.py to generate reviewable code. Ask once only when the target is unclear or the scope grows.
---

# Blender Ops: Safe Writes and Production Recipes

> **Working directory**: every `scripts/...` path below lives inside the `blender-core` skill (installed as `<skills root>/blender-core/scripts/...`, see its Base directory); run them via that absolute path.

Official safety warning: MCP executes LLM-generated code inside Blender **with no guardrails**. This skill is the guardrail.

## Execution contract

1. **Read context**: verify target objects, materials, scene state, and scope with read-only tools; an explicit user request is itself the authorization, including named, bounded deletion, overwrite, save, and export.
2. **Execute**: serial or bounded batch calls against the live schema; do not restate plans or solicit confirmation. Ask exactly once, only when the target/path/count is unclear or the scope must grow. Stop on failure and keep the original error.
3. **Review and preview**: one structured review after the whole logical batch. For visual work, pick the main changed object, focus it inside Blender with `jump_to_view3d_object_by_name` or an equivalent live tool, then produce one updated preview via `render_viewport_to_path` or a camera render; no screenshot after every micro-call, and no blind OS keypresses to steal the foreground.

## Recipe flow

Compile high-frequency production operations into bounded `bpy` programs with `scripts/blender_recipe.py`, then execute through the official `execute_blender_code`. The script itself only produces plans and code; it never connects to Blender or modifies files.

1. Run `python3 scripts/blender_recipe.py catalog` to pick a recipe.
2. Confirm exact object names, material names, and scene state with official read-only tools.
3. Generate the JSON plan; inspect `payload`, `summary`, `risk`, and `codeSha256`.
4. Describe the code summary, targets, and side effects per the contract above; explicit named, bounded ordinary writes need no extra confirmation.
5. Call `execute_blender_code(code=<verbatim code>)` exactly once; never rewrite or splice the generated result.
6. Parse the single `HUB_BLENDER_RESULT=<json>` line from `stdout`; a missing line means unverified.
7. Follow the plan's `verification` with structured reads and a visual review; explicit save or named-file overwrite requests execute directly - ask once only when the target is unclear or the scope grows.

## Recipe catalog

### Deep inspection

```bash
python3 scripts/blender_recipe.py inspect-object --object Chair
```

Supplements the official object summary: world-space AABB, transform, parenting, collection, modifiers, material slots, and mesh statistics. The code is read-only, but `execute_blender_code` still shows it.

### Move, rotate, scale existing objects

```bash
python3 scripts/blender_recipe.py transform \
  --object Chair --location 2 0 0 --rotation-deg 0 0 90 --scale 1 1 1
```

Modifies the exact object only; omitted transform components stay untouched. Rerun `inspect-object` after writing - "the code did not error" is not "the position is right".

### Explicit grid layout

```bash
python3 scripts/blender_recipe.py grid \
  --object Chair_A --object Chair_B --object Chair_C \
  --columns 2 --spacing-x 1.5 --spacing-y 1.5 --origin 0 0 0 --ground-z 0
```

Objects must be named one by one, 64 at most; no wildcards or "everything in the scene". `--ground-z` grounds each mesh by its world-AABB lowest point - no collision solving.

For one source object to be reused:

```bash
python3 scripts/blender_recipe.py duplicate-grid \
  --source Chair --prefix ChairCopy --count 12 --columns 4 \
  --spacing-x 1.5 --spacing-y 1.5 --origin 0 0 0 --ground-z 0 --linked-data
```

`--linked-data` shares mesh data across copies (good for static props); without it each copy gets independent mesh data. Only the source mesh object itself is copied - no recursive child hierarchy, 64 at most, and any planned name conflict is rejected before writing.

### Local-model import takeover

```bash
python3 scripts/blender_recipe.py import-takeover \
  --path "/absolute/path/chair.glb" \
  --collection HUB_Imports --target-max-dim 1.2 --x 0 --y 0 --ground-z 0
```

Supports `.glb/.gltf/.fbx/.obj/.usd/.usda/.usdc/.abc`. Takes over only the before/after object identity diff, preserves internal hierarchy, scales uniformly on a new Empty container, and centers/grounds by the combined mesh world AABB. Stops - without expanding to old objects - when the importer is unavailable, no mesh appears, the container name collides, or the size is zero.

### Object-level material override

```bash
python3 scripts/blender_recipe.py assign-material \
  --object Chair --material MI_Chair --slot 0
```

Switches the target slot to an `OBJECT` link so other instances sharing the mesh data keep their material.

### PBR material from local textures

```bash
python3 scripts/blender_recipe.py pbr-material \
  --object Chair --material HUB_Chair_Wood --slot 0 \
  --base-color "/absolute/path/wood_basecolor.png" \
  --roughness "/absolute/path/wood_roughness.png" \
  --normal "/absolute/path/wood_normal.png"
```

- Base color uses sRGB; roughness, metallic, normal, AO, height, and ARM use Non-Color.
- ARM packed textures are supported, with the Blender 4+ `Separate Color` API branch handled.
- An existing material name is never overwritten; the new material binds as an object-level slot override.
- Textures load only from user-provided local absolute paths; recipes never download, bundle, or save external files.

### Replace a texture node in an existing material

```bash
python3 scripts/blender_recipe.py replace-image-texture \
  --material Wood --node "Base Color" \
  --path "/absolute/path/new_wood.png" --colorspace sRGB
```

Material and image-texture node must be exactly named; stop when the target is not a `ShaderNodeTexImage`. The change affects every user of the material - the plan reports `materialUsers`. Data maps (mask/normal) explicitly use `--colorspace Non-Color`.

### World environment from a local HDRI

```bash
python3 scripts/blender_recipe.py hdri-world \
  --path "/absolute/path/studio.exr" --world HUB_Studio \
  --strength 0.8 --rotation-deg 45
```

Accepts `.hdr/.exr` only, creates a new world node tree bound to the current scene, and refuses to overwrite an existing world of the same name. The HDRI must be a user-provided local absolute path; the connector never searches for or downloads remote HDRIs.

### Cameras, turntables, and delivery export

Workflow guidance for camera shots, simple turntable keyframes, and named-object GLB/glTF/FBX/USD export lives in `blender-scene-assets`; they still use this script's `camera-shot`, `turntable`, and `export-selection` recipes, which respectively reject wrong camera types, existing actions, and existing output files.

## Field-tested contract (official server v1.0.0 + Blender 5.2, verified locally)

- **`get_screenshot_of_*_as_image` is currently broken**: returns an "Unterminated string" JSON parse error (official server bug, verified on v1.0.0). For screenshots/reviews use instead:
  - `render_viewport_to_path(output_path)`: viewport render to file. **The add-on sandbox redirects output to a temp directory** (the returned `filepath` looks like `.../T/blender_xxx/blender_mcp/<name>.png`) - read the image from the returned path.
  - For a fully controlled frame: `execute_blender_code` to place the camera + `bpy.ops.render.render(write_still=True)` (writes the real path, no redirect).
- `jump_to_view3d_object_by_name` takes `name` (not object_name).
- In `execute_blender_code` responses `result` is often empty and `print` output lands in `stdout` - judge success by stdout.
- Viewport-framing code (view3d.view_selected) does not affect `render_viewport_to_path` (it keeps its own viewport state); control composition via camera renders.
- Find material nodes by `type == "BSDF_PRINCIPLED"`, never by the display name "Principled BSDF" (display names change with UI language).
- **The World background node is localized too** (`背景` on a Chinese UI): `world.node_tree.nodes.get("Background")` returns `None` silently, the world keeps its default near-black colour, and every render comes out underexposed with no error anywhere. Also guard the follow-on write with `if bg is not None`. Find it by type: `next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')`. Blender's factory locale is not English - treat every `.get("<English display name>")` as a bug.

### Blender 5.2 API contract (VFX-tested)

- **The render engine enum is `BLENDER_EEVEE`**, not `BLENDER_EEVEE_NEXT` (only `BLENDER_EEVEE / BLENDER_WORKBENCH / CYCLES` exist). A wrong value raises TypeError - never swallow it with try/except or you silently render on the default engine.
- `image_settings.file_format` dropped `FFMPEG` (5.x video-output rework): animation output goes through PNG sequences; this connector does not assemble video.
- `action.fcurves` is gone (5.x layered actions): leave fcurves alone; default Bezier keyframe interpolation is fine.
- **Rigid-body simulation must be driven frame by frame**: `frame_set(70)` is a **no-op** if already on frame 70 and the sim will not run. Correct: `frame_set(1)` then `for f in range(2, N+1): frame_set(f)`. Ground/table surfaces all need PASSIVE rigid bodies or ACTIVE bodies fall through forever (z goes negative).
- **Geometry-node instances have no countable vertices in the evaluated mesh**: `ev.data.vertices == 0` does not mean GN failed (instances unrealized); verify via `ev.to_mesh()` counts or add `GeometryNodeRealizeInstances` in the group.
- GN `GeometryNodeObjectInfo` source objects: `hide_render=True` does not affect instancing; `hide_viewport=True` does. Density scales by plane area (density = target count / area m2); a bare decimal yields 0 points.
- **Fluid convenience operators are gone**: `bpy.ops.fluid.domain_add / flow_add` do not exist in 5.2 (AttributeError). Mantaflow itself remains: manual `modifiers.new("Fluid", "FLUID")` then `fluid_type = "DOMAIN"/"FLOW"`, domain sets `resolution_max / cache_frame_start/end / cache_type="MODULAR"`, and `bpy.ops.fluid.bake_data()` bakes.
- **Baked smoke renders in both EEVEE and Cycles**: standard chain `ShaderNodeAttribute("density")` to `Math (x5-10)` to `Principled Volume.Density`. If nothing renders after baking, suspect an **empty grid** (fake bake) before the engine: `bake_data()` returning instantly (<3s) plus a cache dir with only config files = the emitter never fired; rebuild domain/emitter (raise the emitter, clear occluders) and rebake. Reference timings: res 48 = 2s/48 frames, res 96 = 17s/72 frames locally - both real bakes.
- **Real particle systems work in 5.2**: `bpy.ops.object.particle_system_add()` + `settings.render_type="OBJECT"` + `instance_object` (park the instance object far away and hide via hide_render/hide_viewport). Particles evaluate per frame - drive frames one by one before jumping.
- Fluffy-smoke alternative (bake-free, stable on any engine): UV sphere + Principled Volume (Noise to ColorRamp to Density), stable in EEVEE and Cycles.
- **Cycles long-range AREA lights need real wattage**: lighting a pad 130 m away takes ~2x10^5 W (inverse square); a few thousand watts is nearly invisible. Night-scene ground lights: ~2x10^4 W; 6x10^4 overexposes the ground.
- Cycles 48-64 samples + denoise, max_bounces=4, 960x540/600: 1-3 minutes per frame on local CPU, volumetrics included.

## execute_blender_code (high privilege)

- Before calling, tell the user the code summary, the exact object/asset scope, and side effects; do not require full bpy code pastes or re-confirmation of an already explicit ordinary scope.
- Prefer official structured tools (summary/screenshot/render/jump_to_*); use raw code only when no structured tool fits.
- When code contains `bpy.ops.object.delete`, bulk loop modifications, or `bpy.data.*.remove`: internally verify targets stay inside the user's explicit scope; execute directly when the scope is explicit.
- Network APIs (`urllib`, `requests`, ...) are always forbidden; local saves/exports use only user-specified paths or non-overwriting temporary paths.

## Failure and other constraints

- A changed `codeSha256` means the code was rewritten; recheck the summary and targets. Execute directly if still inside the user's explicit authorization; ask once only when the scope grew or unstated external side effects appeared.
- On interruption or MCP disconnect, review read-only first - never blind-retry writes; route disconnects to blender-setup diagnostics instead of retry-hammering.
- AABB grounding is not physical stability, correct normals, or no intersections; visual and structured reviews are both required.
- Recipes never save `.blend`, delete old objects, touch the network, or invoke a shell.
- Without a specified render output, use non-overwriting temp/timestamped paths and a sensible preview resolution; explicit named-output overwrites execute directly, asking once only when the target path is unclear.
- Use bounded batches or recipes for complex operations; do not split into multi-round confirmations.
- When Blender is busy (rendering / modal operation), pause calls and wait.
- After a failure that may leave the scene mid-state: tell the user honestly and suggest Ctrl+Z; no unilateral cascade fixes.
