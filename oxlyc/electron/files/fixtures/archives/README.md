These tiny decoder test archives originate from https://github.com/ofk/libarchive-wasm/tree/main/archives (retrieved 2026-11-14), under the adjacent MIT LICENSE. They are test data only and must not be included in application runtime output. They are read as bytes, never executed or extracted onto disk.

The `skill.*` files are locally generated fixtures (Windows bsdtar), each containing `SKILL.md` and `references/example.md`. The upstream TAR/7Z examples contain links intentionally and are rejection cases; the RAR samples verify actual RAR v4/v5 decoding.
