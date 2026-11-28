# Oxlyc / DOPI Design System

> **当前设计入口是仓库根 [`DESIGN.md`](../DESIGN.md)**（2026-11-13 核对）。
> 本文件保留应用子目录入口与速查；组件背景见 [`docs/design/oxlyc-design-system.md`](docs/design/oxlyc-design-system.md)。
> 新入口区分实屏观察、源码定义、设计要求和待验证差异；不要沿用旧版的浅色限定或 Tabler-only 描述。

oxlyc is a dense, local-first AI video production workspace. The UI should help creators move through:

```txt
Script -> Generate -> Edit -> Preview -> Export
```

## Principles

- Light and dark themes for the main workspace; independent tools require their own theme verification.
- Preserve DOPI dot-matrix identity, neutral surfaces, restrained purple interaction accents, and user-selected canvas backgrounds.
- No fake progress or mock completion states.
- Prioritize dense, useful production surfaces over decorative marketing layout.
- Use one clear visual hierarchy: spacing, typography, and subtle surface contrast before borders.
- Keep creator control explicit; AI suggestions should not hide final user decisions.
- Keep local project and asset visibility obvious in desktop workflows.

## Tokens

- Background: `--oxlyc-bg`
- Surface: `--oxlyc-paper`
- Text: `--oxlyc-ink`
- Muted text: `--oxlyc-ink-60`
- Line: `--oxlyc-line`
- Accent: `--oxlyc-accent`
- Radius: `--oxlyc-radius-sm`, `--oxlyc-radius`, `--oxlyc-radius-lg`
