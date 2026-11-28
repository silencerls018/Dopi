# UX image fixtures

`reference-a.png` and `reference-b.png` are deterministic 960 × 720 geometric
test patterns. They contain no portraits or user media. Reference-picker and
canvas-layout tests reuse them with distinct URLs to keep asset identities separate.

Keep these fixtures under `tests/`; do not put test media in `public/`, where Vite
would copy it into every production build. The existing `test-upload.png` belongs
to the upload fixture and is unrelated to the reference patterns.
