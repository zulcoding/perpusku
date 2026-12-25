import { THEMES } from './themes/index.js';
import { compileThemeTokens } from './themes/package.js';
import { BASE_CSS } from './ui-css/base.js';
import { COMPONENTS_CSS } from './ui-css/components.js';
import { LAYOUT_CSS, NAV_CSS, SIDEBAR_CSS, TOPBAR_CSS } from './ui-css/layouts.js';
import { RESPONSIVE_CSS } from './ui-css/responsive.js';
import { PRINT_AND_A11Y_CSS } from './ui-css/print.js';

const layouts = Object.freeze({ sidebar: SIDEBAR_CSS, topbar: TOPBAR_CSS });
export const LAYOUT_VARIANTS = Object.freeze(Object.keys(layouts));

// One bundle builder for registered and ephemeral (preview) themes alike:
// token CSS comes only from the validated package, layout from its nav
// variant enum, overrides only from built-in code (never from a package).
export function cssForTheme(theme) {
  return [
    BASE_CSS, compileThemeTokens(theme.package), COMPONENTS_CSS, LAYOUT_CSS, NAV_CSS,
    layouts[theme.layout] ?? '', RESPONSIVE_CSS, theme.overrides ?? '', PRINT_AND_A11Y_CSS,
  ].join('').trim();
}

const styles = new Map(THEMES.map(theme => [theme, cssForTheme(theme)]));

// Registered themes serve the cached bundle; an ephemeral preview theme is
// built per render (bounded package, no unbounded cache growth).
export const cssForResolvedTheme = theme => styles.get(theme) ?? cssForTheme(theme);
