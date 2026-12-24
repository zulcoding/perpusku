import { arunika } from './arunika.js';
import { BUILTIN_PACKAGES, resolveThemePackage } from './builtins.js';
import { editorial } from './editorial.js';
import { lontar } from './lontar.js';

export const DEFAULT_THEME = editorial;
export const THEMES = Object.freeze([editorial, lontar, arunika]);

// Installation config (including restored backups) is data, never a CSS/HTML source.
export function resolveTheme(id) {
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}

// ADR-0012 slice 1: built-ins also exist as declarative theme packages in
// the same schema user themes use. Rendering still uses the CSS themes
// above until the block renderer consumes packages in a later slice.
export { BUILTIN_PACKAGES, resolveThemePackage };
