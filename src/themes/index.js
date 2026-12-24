import { rindang } from './rindang.js';

export const DEFAULT_THEME = rindang;
export const THEMES = Object.freeze([rindang]);

// Installation config (including restored backups) is data, never a CSS/HTML source.
export function resolveTheme(id) {
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}
