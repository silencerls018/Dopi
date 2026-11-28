---
name: blender-scene-assets
description: Blender scene building, local-asset takeover, and delivery export. Use when the user says "build an X scene", "studio lighting", "bulk rename", asks to import local models/textures/HDRIs with normalized scale and grounding, or wants camera composition, turntable animation, or named-object export to GLB/glTF/FBX/USD. Injects the Blender mental model and translates requests into numbered playbooks and bounded plans; execution follows the blender-ops contract.
---

# Blender Scene & Assets: Playbooks, Asset Takeover, and Delivery

> **Working directory**: every `scripts/...` path below lives inside the `blender-core` skill (installed as `<skills root>/blender-core/scripts/...`, see its Base directory); run them via that absolute path.

This skill only translates and plans: it turns fuzzy requests into numbered playbooks and bounded plans, handing execution to the `blender-ops` contract. When unsure about an API, query the official `get_python_api_docs` instead of inventing bpy calls from memory.

## Part 1: Blender mental model (binding for every translation)

### Coordinates - opposite of Unity/UE, the top error source

- **Right-handed, Z-up**: +X right, +Y inward (away from the viewer), **+Z up**. The ground is the XY plane (z=0).
- Rotations are radians (`math.radians`); aim cameras/lights with a `Track To` constraint or hand-computed Euler angles.
- Units default to meters; a person is ~1.8, a door ~2.

### Objects and data

- Object (scene instance) and Data (mesh/material datablocks) are separate; one Data can be shared by many Objects - editing Data changes every instance.
- Create primitives with `bpy.ops.mesh.primitive_*_add(location=(x, y, z))`; **z is height**.
- Naming: playbook products share the `BP_` prefix for easy select/undo/cleanup.

### Materials

- Node materials: after `mat.use_nodes = True`, locate the node via `next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")`; never index by English display name or `.get()` nodes - display names change with UI language. Prefer stable socket `identifier`s (Base Color / Metallic / Roughness).
- Assign with `obj.data.materials.append(mat)`; confirm the object has data (empties do not).

### Lights and cameras

- Three-light setup: key (Area, large soft) + fill (Area, weak) + rim (Spot/Area from behind).
- Studio feel: dark-gray world background + a large top-down Area light.
- Standard camera aiming: `Track To` constraint pointed at an empty.

### Review loop

- Every playbook ends with: read-only enumeration of new objects + an available visual tool for the user. If the official v1.0.0 `get_screenshot_of_*_as_image` returns a JSON parse error, switch to `render_viewport_to_path`; never hammer the same broken tool.
- When the visual is off, retune and re-shoot first; no cascading rewrites.

## Part 2: Scene playbooks

### Playbook format

```text
PB-<number> <name>
Goal: <the final frame in one sentence>
Steps:
[1] <intent> -> bpy code draft -> expected result
[2] ...
Closing review:
- get_objects_summary confirms the object list
- select/focus the main changed object, then the agent takes one updated preview and reviews it (use render_viewport_to_path when the v1.0.0 image screenshot fails) without waiting for user confirmation
```

Writing rules: 5-10 steps per playbook; concrete numbers everywhere; consistent `BP_` prefix; deletion steps flagged separately.

### Built-in templates (numbers are starting points; the user may change them)

**PB-01 Basic scene (ground plane + light + camera)**

- [1] Optional scene reset: on an explicit clear/rebuild request delete the default Cube and keep or rebuild Camera/Light; if keeping existing objects is unstated, ask once first
- [2] Ground: `primitive_plane_add(size=20, location=(0,0,0))`, named `BP_Ground`
- [3] Key light: no ops for lights - `bpy.data.lights.new("BP_Key", 'AREA')`, energy=1000, on an object at (4,-4,6)
- [4] Camera: aim at the origin (Track To pointing at a `BP_Focus` empty), position (8,-8,5)
- [5] Review: screenshot

**PB-02 Low-poly scene (island / vignette)**

- [1] Run PB-01 as the base
- [2] Island: `primitive_ico_sphere_add(subdivisions=2)` flattened (scale z=0.4), `BP_Island`
- [3] Vegetation: 3-6 `primitive_cone_add` (green material), staggered, z resting on the island surface
- [4] Water: large plane + blue Principled (roughness=0.1), z slightly below the island surface
- [5] All materials flat low-saturation colors; closing screenshot

**PB-03 Studio lighting**

- [1] Confirm the subject (selection or named object)
- [2] World: background strength 0.1
- [3] Three lights: Key Area(1000, front 45 deg) / Fill Area(400, other side) / Rim Area(800, high rear angle)
- [4] Camera aimed at the subject center (Track To)
- [5] `render_viewport_to_path` preview (timestamped path, never overwriting)

**PB-04 Bulk datablock rename**

- [1] Read-only listing of every object to be renamed (count + before/after table); execute directly on an explicit batch request, ask once when count or scope is unclear or exceeds the original request
- [2] Generate the rename mapping (prefix, typo fixes) and apply `obj.name = ...` one by one
- [3] Review: re-enumerate and check the table item by item

## Part 3: Local-asset import takeover

This is the local-asset workflow on the official MCP, not a second MCP server. The connector offers no remote asset search, generation, or download, and accepts no third-party service credentials.

### Input boundary

Only user-provided local absolute paths:

- Models: `.glb/.gltf/.fbx/.obj/.usd/.usda/.usdc/.abc`
- Images and textures: `.png/.jpg/.jpeg/.tif/.tiff/.exr/.hdr/.webp`
- `.blend` files need Link vs Append stated first.

Stop when the path is missing, not a regular file, or unsupported, or no target file was specified; never search for substitutes or make network requests inside Blender Python.

### Pre-import snapshot

Record with live read-only tools first:

- object names, types, and counts from `get_objects_summary`
- current active object, mode, collections, and scene units
- missing external files from `get_blendfile_summary_missing_files`
- one usable view preview (use `render_viewport_to_path` when the image screenshot is broken; never misread a tool fault as a scene fault).

This before-state identifies new objects precisely; "looks newest in the scene" is not a scope.

### Bounded import

Once the user gives the absolute path and target collection, plan first, then enter `blender-ops`.

For model formats, prefer `blender-ops`'s `scripts/blender_recipe.py import-takeover`: it runs the object identity diff, shared Empty container, combined world AABB, uniform scaling, XY centering, and Z grounding on the official `execute_blender_code`; do not hand-write the same import code again.

- `.blend`: state Link or Append
- `.glb/.gltf`, `.fbx`, `.obj`: state the import operator
- images/HDRI: state whether it becomes an Image, a material texture, or the World Environment
- never overwrite same-named datablocks; give the naming strategy up front.

When the official server has no structured import tool, `execute_blender_code` is fine - describe the code summary, targets, and side effects; the code reads only validated local paths. Prefer `blender-ops` `pbr-material` for local PBR binding and `assign-material` for single-object overrides on existing materials.

### Take over the diff only

Re-read the object list after importing; the new set is `after object names - before object names`. If the importer reused old names, reloaded the whole file, or the diff is empty, stop and ask the user to specify objects/collections; never expand to the whole scene.

For each new mesh compute the world-space AABB (8 `bound_box` corners times `matrix_world`) and record min/max, dimensions, center, lowest Z; object scale, rotation, parent, collection; shared mesh/material datablocks; missing files, texture color spaces, and material slots.

### Scale, grounding, and spatial relations

With a target real-world size given, scale uniformly by "target longest edge / current longest edge"; without one, and when task semantics cannot infer it reliably, ask once - never guess from object names. For multi-object assets move the shared parent or a temporary root to preserve internal relations.

Ground by aligning the world-AABB lowest Z to the target ground Z; that is bounding-box alignment, not collision, cloth, or rigid-body solving. Then check: AABBs of objects meant to be separate do not intersect; touching objects do not visibly float; camera near/far clip suits the asset scale; rotation, origins, and normals fit later editing.

Record before/after numbers for every transform write; explicit named, bounded transforms execute directly, asking once only when the scope is unclear or must grow.

### Double acceptance

1. Numeric review: re-read new objects, AABB, transforms, material slots, and missing files;
2. Visual review: render a preview from an angle covering the asset and its surroundings;
3. Takeover receipt: local source file, created objects, final dimensions, moves/scales, and unverified items;
4. Saving `.blend` is a separate high-impact step - stay dirty unless explicitly requested; never auto-save.

## Part 4: Cameras, turntables, and delivery export

Read the scene, exact object names, cameras, animation, and output state first, then use the deterministic recipes; execution still follows `blender-ops`. Recipes only generate complete `bpy` code and never connect to Blender.

### Camera composition

```bash
python3 scripts/blender_recipe.py camera-shot \
  --camera Camera --target Product --location 4 -4 3 --lens 55
```

- Operates only on an existing Camera-type object; never implicitly creates or replaces cameras.
- Position is explicit world coordinates; the lens aims along local `-Z` at the target object origin with `Y` up.
- After writing, read back camera transform/lens and check cropping, occlusion, and margins via the camera view or a render.
- "Aimed at" is not "fills the frame". For very different target volumes read world bounds first; with an explicit composition intent compute the position and execute, asking once only when the composition goal is unclear.

### Turntable animation

```bash
python3 scripts/blender_recipe.py turntable \
  --object Product --axis Z --start-frame 1 --end-frame 121 --degrees 360
```

- Refuses targets that already have an Action; never merges or overwrites user animation.
- Creates exactly two linear rotation keyframes, 3600 deg max; never changes scene FPS or frame range.
- Review Action/FCurve afterwards and inspect start, middle, and end frames.
- A 360 deg loop starts and ends identically; render `start..end-1` for production loops to avoid the duplicate frame.

Complex rigs, NLA blending, constraint baking, and physics caches are out of recipe scope; plan first and use official live tools or the manual editor route - never stuff them into one arbitrary code call.

### Multi-shot cut on one timeline (previz)

Author the action once, then cut it with markers; retime per shot when a shot must be 升格 (slow motion).

- One continuous action curve on a master Empty; car, crew and props all parent to it, so the action can never drift apart between angles.
- One camera per shot, bound with `marker = scene.timeline_markers.new(name, frame=start); marker.camera = cam`. Frame changes then switch the active camera by themselves, so the whole cut renders, plays and scrubs from one file and one timeline. Verify by setting each shot's start frame and reading `scene.camera` back - never assume the binding took, and re-check after renaming any camera, because a shot with no marker silently keeps the previous shot's camera.
- Custom rigs beat constraints for moving cameras: compute the look-at euler in the parent's local space and key it directly for car-mounted and crane shots; reserve `Track To` for static cameras following a target.
- **Slow motion is a time warp, not an fps change.** Define the action against a physical time base, then lay each shot on the output timeline with its own mapping `phys = pf0 + (frame - start) / len * (pf1 - pf0)`; screen length divided by action covered IS the slow-motion factor. Keep the physical windows contiguous and increasing or the cut breaks continuity, and re-key every animated channel by sampling the physical state at each output frame.
- Airborne action is short: dividing a ~2.5 s flight among four shots forces 3-5x slow motion. Either accept it as the stunt-jump language or enlarge the set piece (wider chasm / higher launch) so the flight itself lasts longer - say which, because the difference is a 4x slowdown vs a real throw.
- Aim the camera, not the subject: a self-aiming rig keeps a fast subject centred, but for a "subject against the cliff" shot aim BELOW the subject, otherwise the frame is pure sky.
- Give wheels and cogs an asymmetric marker (a lug, a spoke, a painted stripe). A uniform cylinder reads as a static disc, so rotation - and lock-up during a skid - is invisible without one.

### Named-object export

```bash
python3 scripts/blender_recipe.py export-selection \
  --object Product --object ProductStand \
  --path "/absolute/output/product.glb"
```

- Supports `.glb/.gltf/.fbx/.usd/.usda/.usdc`.
- Exports only objects named one by one, 64 at most; never the current selection or wildcard expansion.
- The output parent directory must exist and the target file must not - never overwrite.
- Selection/active object are temporarily changed and restored; `.blend` is not saved.
- Export success requires the file to exist and be non-empty, then re-import into an empty scene to verify hierarchy, materials, units, orientation, and animation. Export success does not guarantee correct display in downstream engines.

### Fixed execution loop

1. Confirm objects, cameras, actions, frame ranges, and missing files with official read-only tools;
2. Generate the recipe JSON; show `summary`, `payload`, the full `code`, and `codeSha256`;
3. Explicit shot, turntable, export, or named-output overwrite requests call `execute_blender_code` exactly once; ask once only when the target or scope is unclear;
4. Require the single structured `HUB_BLENDER_RESULT=` line;
5. Do the numeric review and the visual review;
6. Saving `.blend`, rendering animation, and overwriting old exports are each new, separate decisions.

## Division of labor

| Stage | Skill |
|---|---|
| Request -> playbook/plan | blender-scene-assets (this skill) |
| Playbook -> execution -> review (explicit requests run directly) | blender-ops |
| Unsure about an API | official get_python_api_docs |
| Channel broken | blender-setup |

The workflow ideas for import diffs, hierarchical world bounds, normalize/ground, PBR channel conventions, and visual verification reference AhujaSid/blender-mcp; at runtime only the Blender Lab official MCP and this connector's local recipes are used.
