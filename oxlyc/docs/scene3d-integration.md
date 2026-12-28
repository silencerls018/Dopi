# 3D scene replacement boundary

The original scene editor, mannequin assets, staging builders, trajectory renderer and automatic capture hosts have been removed. Manual creation menus no longer offer `scene3d`. The separate `model3d` generator and viewer and the interactive panorama viewer have also been removed.

Existing `model3d` nodes still allow users to save the original file. Existing `panorama` nodes show the original image as a flat preview. Both types retain their saved identifiers, connections, metadata and history. Creation tools exclude both types. Previously submitted tasks may retrieve their results without starting a new generation.

Existing `scene3d` nodes, metadata, results and history remain valid project data. The fallback node displays an existing image/thumbnail and an unavailable message. Loading a project never consumes legacy capture flags or rewrites its scene state.

The replacement entry point is `src/workbench/generationCanvas/integrations/scene3d/provider.ts`. Register a `Scene3DProvider` during integration setup; its disposer unregisters that instance. A provider supplies:

- `Editor`: the node editor, receiving the original node, dimensions and read-only flag.
- `createStagingReference`: the existing staging request contract plus target node and synchronous mutation context.
- `createCameraMove`: the existing camera request contract with the same context.

Request types live in `contracts.ts`. Existing persisted scene metadata stays opaque; unused editor-only type declarations have been removed without rewriting saved data. Providers must honor read-only mode, preserve unrecognized legacy data, and make their own rendering/completion lifecycle explicit. Wrap synchronous canvas mutations with `context.inContext` to preserve agent gesture attribution.

Without a provider, rendering requests reject with `scene3d_provider_unavailable` before creating nodes. Existing `customBlocking` and `customMove` text-only prompt operations still work. The desktop `scene3d.framesToVideo` bridge and its IPC channel remain available as a generic frame encoding interface.
