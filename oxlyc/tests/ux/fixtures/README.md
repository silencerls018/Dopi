# UX image fixtures

`reference-a.png` and `reference-b.png` are deterministic 960 × 720 geometric
test patterns. They contain no portraits or user media. Reference-picker and
canvas-layout tests reuse them with distinct URLs to keep asset identities separate.

Keep these fixtures under `tests/`; do not put test media in `public/`, where Vite
would copy it into every production build. The existing `test-upload.png` belongs
to the upload fixture and is unrelated to the reference patterns.

## Performance fixture

`gen-perf-fixture.mjs` materializes `perf-heavy.project.json` and generates local
test media with the bundled FFmpeg. Pass a projects directory to select the
destination. The memory probe materializes the same media in its own sandbox.

The synthetic workload has 96 nodes, 156 edges, 48 current results and 56 history
entries. Its 20 timeline clips reference 14 distinct videos and 6 distinct images.
Across the project there are 21 different 720p video files and 7 different still
images. Compare performance runs using the same fixture version and machine.
