import { arunika } from './arunika.js';
import { editorial } from './editorial.js';
import { lontar } from './lontar.js';
import { validateThemePackage } from './package.js';

export const DEFAULT_THEME = editorial;
export const THEMES = Object.freeze([editorial, lontar, arunika]);

// Built-ins go through the same validator as model-proposed packages
// (ADR-0012 dogfood). A broken built-in fails at startup, never half-renders.
for (const theme of THEMES) {
  const { ok, errors } = validateThemePackage(theme.package, { builtin: true });
  if (!ok) throw new Error(`built-in theme ${theme.id} invalid: ${JSON.stringify(errors)}`);
  if (theme.package.id !== theme.id || theme.package.blocks.nav.variant !== theme.layout) {
    throw new Error(`built-in theme ${theme.id} package/registry mismatch`);
  }
}

// Installation config (including restored backups) is data, never a CSS/HTML source.
export function resolveTheme(id) {
  // Preview (slice 2) passes an ephemeral theme object built from a validated
  // package; installation config stays an id string resolved against built-ins.
  if (id && typeof id === 'object' && id.package) return id;
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}

// Ephemeral registry entry for a validated package that is not installed.
// Callers must validate first (preview.js does); overrides stay empty because
// a package can never carry raw CSS (ADR-0012).
export function ephemeralTheme(pkg) {
  return Object.freeze({
    id: pkg.id, name: pkg.name, description: pkg.description,
    layout: pkg.blocks.nav.variant, themeColor: pkg.tokens.light.hero,
    overrides: '', package: pkg,
  });
}

// Rendering decisions read the package, not the theme identity: a user theme
// with the same block variants renders through the same paths as a built-in.
export const heroVariant = theme => theme.package.blocks.hero.variant;
