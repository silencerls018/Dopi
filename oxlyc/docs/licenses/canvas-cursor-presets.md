# Canvas cursor preset notices

These notices document the retired cursor library used in earlier builds. The current canvas selector contains the system pointer, original Dopi drawings and user uploads.

## Bibata Cursor

- Project: https://github.com/ful1e5/Bibata_Cursor
- Revision: `35ccfe209a808e40d6c2ca60a46cbe4faf68b690`
- Source: `svg/groups/modern/left_ptr.svg`
- License: GNU General Public License v3.0
- Changes in oxlyc: the documented palette placeholders are resolved to the upstream Modern Ice and Modern Classic colors; output dimensions are set to 32 × 32 for Chromium CSS cursor use. Path geometry is unchanged.

## Capitaine Cursors

- Project: https://github.com/keeferrourke/capitaine-cursors
- Revision: `06c88433662a4004cf56a6e471b523a0a8880be0`
- Sources: `src/svg/dark/default.svg`, `src/svg/light/default.svg`
- License: GNU Lesser General Public License v3.0 or later
- Copyright: © 2016 Keefer Rourke and contributors. Based on KDE Breeze cursors.
- Changes in oxlyc: XML declarations are omitted for data-URI embedding. Geometry, colors, dimensions, and upstream hotspot coordinates are unchanged.

## Catppuccin Cursors

- Project: https://github.com/catppuccin/cursors
- Revision: `a7eb08527dcce01010fa0ec46fa2bc4c3154f0d4`
- Source: `src/svgs/default.svg` and the upstream palette templates
- License: GNU General Public License v2.0
- Changes in oxlyc: the upstream pointer geometry is embedded as a Chromium data URI and generated with the project's four official flavors and sixteen official accent variants. The documented 3 × 2 hotspot is preserved.

## Apple Cursor Catppuccin

- Project: https://github.com/Syndrizzle/apple-cursor-catppuccin
- Revision: `748c767b5efa0d6262c3844aadf4ce8e26269085`
- Source: `svg/left_ptr.svg` and `build.sh`
- License: GNU General Public License v3.0
- Changes in oxlyc: the upstream pointer geometry and official black, white, and Catppuccin theme colors are embedded as Chromium data URIs. The upstream hotspot is proportionally preserved at 10 × 5 for a 32 × 32 cursor.

## Kenney Cursor Pixel Pack

- Project: https://opengameart.org/content/cursor-pixel-pack
- Retrieved: 2026-08-31
- License: CC0 1.0 Universal (public domain dedication)
- Changes in oxlyc: selected 16 × 16 role tiles are wrapped as 32 × 32 Chromium cursor data URIs with pixel interpolation disabled. The pack supplies separate default, link, text, movement, resize, wait, forbidden, zoom, grab, and crosshair roles.

## Kenney Animal Pack

- Project: https://opengameart.org/content/animal-pack
- Retrieved: 2026-08-31
- License: CC0 1.0 Universal (public domain dedication)
- Changes in oxlyc: the outlined panda, rabbit, and penguin artwork is used as a small theme marker beside the complete cursor-role glyph set. Original animal artwork is otherwise unchanged.

## Phinger Cursors

- Project: https://github.com/phisch/phinger-cursors
- Retrieved: 2026-08-31
- Sources: the 32 × 32 SVG files under `theme/dark`
- License: Creative Commons Attribution-ShareAlike 4.0 International
- Copyright: © Philipp Schwarz and contributors
- Changes in oxlyc: fifteen upstream cursor roles are embedded verbatim as Chromium data URIs; cursor hotspots are mapped to the corresponding CSS interaction roles.

## Blue Archive Cursors

- Project: https://github.com/makipom/BlueArchive-Cursors
- Retrieved: 2026-08-31
- Edition: Regular Edition v0.4.1 sources from the repository `main` branch
- License: MIT
- Changes in oxlyc: the static Windows `.cur` roles are embedded without modifying their artwork. The animated background cursor is intentionally not bundled in the renderer; the normal themed cursor is used as its stable wait-state fallback.
- Notice: this is a community fan cursor theme inspired by Blue Archive. Blue Archive names and character imagery belong to their respective owners; the preset can be permanently removed from the in-app browser by the user.
