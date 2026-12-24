# ADR-0012: Theme package schema, validator, and renderer decoupling (MCP slice 1)

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Rizky, B-bot

## Context

Rizky wants library staff to redesign their PustakaKu landing page with their
own model through MCP, and eventually every dashboard feature through the same
MCP server. Design v2.3 (`design-mcp-v2-20261224.md`, sha256
`f5f44514d0347cde5bfc891c2397cd1f1799dc82b42b174ce0b8f4be5fedfc6b`) passed
Dot 100, Gemini 99, and Neon High 98 at the exact hash. Core boundary: the
model proposes, the system validates and previews, the admin approves in the
dashboard. The model never applies, never rolls back, never sees credentials,
and never emits CSS/HTML/JS/URLs (Astra v1 P1s).

Before this slice, themes were hand-written CSS token strings selected by
theme id in `landing-ui.js`, `catalog-ui.js`, `login-ui.js`, and `ui.js`. A
user theme could not express what a built-in could, and there was no schema a
model could target.

## Decision

Slice 1 only — no MCP server, no draft store, no approval UI yet:

- `src/themes/package.js`: closed schema `perpusku-theme/1`
  (`additionalProperties: false` at every level), `validateThemePackage`
  returning machine-readable `errors[]` (`path` + `code` + fix `hint`) plus a
  contrast report, and `compileThemeTokens` compiling CSS internally from
  validated tokens and enum variants. No `css` field exists; unknown keys
  (including `css`/`url`) reject. Packages over 64 KB reject. A newer schema
  version rejects with a clear error, never half-renders.
- Contrast pair map is renderer-defined: text pairs (ink/bg, ink/surface,
  muted/bg, muted/surface, muted/brandSoft, onBrand/brand, onHero/hero,
  ink/brandSoft) need
  AA 4.5 in both modes; the brand focus/control indicator needs 3:1 on bg and
  surface. `--accent-text` compiles from brand (light) / accent (dark), so
  brand/bg, brand/surface, brand/brandSoft (light) and accent/bg,
  accent/surface, accent/brandSoft (dark) are text pairs too; accent is
  otherwise decorative. `--brand-muted` compiles from onBrand and
  hero-lead text uses onHero, covered by onBrand/brand and onHero/hero. Semantic
  danger/warn/available surfaces use a fixed internal palette isolated from
  theme tokens, so a theme can never make a login error unreadable; there are
  deliberately no danger/warn theme tokens.
- `order` is the single canonical presence + sequence list for orderable
  content blocks: hero first, stats and featured required, entries unique,
  `nav` is fixed non-orderable chrome (required, never listed, never
  hideable), and a block defined but absent from `order` rejects. There is no
  `hidden` variant anywhere.
- Built-ins Editorial Klasik, Lontar, and Arunika are expressed as packages in
  the same schema and validated at registry load (dogfood); a broken built-in
  fails startup. User packages may not squat a built-in id.
- Renderer decoupling: landing section renderers are keyed by
  `package.blocks.hero.variant`, sections render in `package.order`, featured
  count comes from the package, and catalog/login/header editorial paths key
  off the hero variant — never the theme id. Token CSS for every theme comes
  from the same compiler. Per-variant override CSS remains internal renderer
  code, not model input.
- `RENDERER_VERSION = 1` is exported for the draft/apply records in slice 3.

Known visual deltas from compiling tokens instead of hand-written strings:
derived vars (`surface2`/`accent-soft` from `brandSoft`, `brand-muted`
from `onBrand`,
`text2`/`control-border` from `muted`, `accent-text` from brand/accent,
`rule` from accent, `gold` from onHero), Lontar/Arunika dark-mode brand
lightened so the brand indicator passes 3:1 on dark bg, and shorter font
stacks to stay inside the 25 KB CSS budget.

## Alternatives considered

### Raw CSS from the model, sanitized

Rejected by Astra v1 P1 and design v2.3: sanitizers lose to creative CSS;
declarative tokens + enums make the whole surface validatable, including
contrast, before anything renders.

### Keep id-keyed rendering, add schema beside it

Rejected: built-ins would keep expressive power user themes cannot reach,
which was Rizky's explicit correction (theme is layout/character, not just
color), and every later slice would fork logic by identity.

### Ship MCP tools in the same slice

Rejected by the design's slice order: preview, draft/approval, and pairing
must exist before a model client connects; slice 4 acceptance includes the
pairing/token lifecycle.

## Consequences

### Positive

- One schema/validator/compiler path for built-ins and future user themes;
  contract tests cover the design example, all built-ins, rejection cases,
  contrast failures, and the required-element fixture (search, katalog link,
  Masuk Petugas, real stats, featured, no public demo, trusted login form).
- Slice 2 (preview renderer) and slice 3 (draft/approval) build on a frozen,
  reviewed contract instead of inventing one under MCP pressure.

### Negative and risks

- Hero variants `minimal`/`split` and several component enums validate but
  have no section renderer yet; they become renderable in slice 2 preview
  work, and nothing can apply a user theme before slice 3, so no install can
  select an unrenderable package today.
- Derived token vars shift some shades versus the hand-written palettes;
  fixture screenshots are the check, and exact shade control returns if a
  later schema version adds explicit keys through the same gate.
