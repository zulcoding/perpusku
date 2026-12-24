# ADR-0012: Declarative theme packages as the MCP redesign boundary

- Status: Accepted
- Date: 2026-12-24
- Design: MCP design v2.3, sha256
  `f5f44514d0347cde5bfc891c2397cd1f1799dc82b42b174ce0b8f4be5fedfc6b`
  (Dot R4 100/100, Neon High 98/100, Gemini mailbox default 99/100 on the
  exact hash; gate 95)

## Context

Rizky direction 2026-12-24: a library admin redesigns PerpusKu with their
own model through MCP, and all dashboard features are eventually available
through the same MCP server. Built-in themes (Editorial Klasik default,
Lontar, Arunika) are currently hand-written CSS strings selected by theme
ID in `landing-ui.js`, so a user theme cannot match their expressive power
through data alone, and letting a model emit CSS/HTML/JS would hand it the
trusted login/approval surfaces.

## Decision

The model proposes; the system validates and previews; the admin approves
in the dashboard. The model never applies, never rolls back, never sees
credentials, and never emits CSS/HTML/JS/URLs.

1. A theme is a declarative package (`perpusku-theme/1`): color tokens for
   light and dark, typography/shape enums and bounded numbers, section
   blocks, a canonical `order` list, and component variants. There is no
   `css` field. The schema is closed (`additionalProperties: false` at
   every level), packages are capped at 64 KB, and metadata strings are
   length-capped and escaped on render.
2. `blocks.nav` is fixed, non-orderable chrome (variant `topbar|sidebar`
   only): always rendered, never listed in `order`, never hideable. `order`
   is the single presence + sequence list for content blocks; hero is
   first, stats and featured are required, optional blocks are present iff
   listed, order entries are unique, and a defined-but-unlisted block is a
   validator error rather than silently ignored.
3. The validator enforces the renderer-defined contrast pair map in both
   modes (text pairs ≥ 4.5:1, accent focus/control indicator ≥ 3:1) and
   returns machine-readable `errors[]` with path and fix hint. Semantic
   alert surfaces keep a fixed internal palette isolated from theme
   tokens; there are deliberately no danger/warn theme tokens. Login,
   approval, security and recovery screens are trusted structure: tokens
   may recolor them, layout blocks never restructure them.
4. Built-ins are expressed in the same schema (dogfood) in
   `src/themes/builtins.js`; user packages may not shadow built-in ids.
   `compileThemePackage` compiles CSS custom properties internally from
   validated hex colors, slugs, bounded integers and internal enum maps
   only. Schema and renderer versions are recorded with every draft/apply
   (slice 3); a package targeting a newer schema is rejected, never
   half-rendered.
5. Later slices build on this boundary without widening it: preview
   renderer (2), immutable draft → digest-bound admin approve/apply with
   compare-and-swap in one serialized store mutation (3), MCP stdio theme
   tools with pairing/token lifecycle (4), then read/write domain tools
   mirroring the dashboard (5–8). There is no `theme:apply` scope and no
   delete book/member MCP tool at any slice; deletion stays dashboard +
   admin only.

## Consequences

- Slice 1 is additive: schema, validator, contrast map, compiler and
  built-in packages land with contract tests; existing rendering is
  unchanged until the renderer consumes packages, so no visual regression
  can ride in on this slice. Landing layout selection by theme ID remains
  until the block renderer replaces it in a later slice, and is recorded
  as such rather than claimed decoupled.
- A user theme's expressive power is bounded by blocks + tokens by
  design; new variants are renderer changes reviewed like code, not
  package data.
- Validation is pure and dependency-free, so the same core library backs
  the dashboard paste-JSON path (slice 3) and the MCP wrapper (slice 4)
  with no logic fork.

## Verification

- `test/theme-package.test.js`: built-ins validate in the user schema,
  schema example validates, `order:["nav",...]` and unlisted `visit`
  reject, duplicate order entries reject, required blocks cannot be
  hidden, closed schema rejects `css`/unknown keys/URLs/newer schema,
  contrast failures name the pair and ratio in both modes, compiler
  output contains no `@import`/`url()`/markup, metadata and size caps
  reject.
- Required-element fixture (search form, katalog link, Masuk Petugas /
  Keluar, real stats, featured books, no demo record publicly, trusted
  login structure) remains covered by `test/themes.test.js` per theme.
- Deploy stays a separate Rizky approval; this ADR does not authorize
  deploy, publish, or MCP exposure.
