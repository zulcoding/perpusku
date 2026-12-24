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
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}

// Rendering decisions read the package, not the theme identity: a user theme
// with the same block variants renders through the same paths as a built-in.
export const heroVariant = theme => theme.package.blocks.hero.variant;
