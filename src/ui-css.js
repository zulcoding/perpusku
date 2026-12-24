import { THEMES } from './themes/index.js';
import { compileThemeTokens } from './themes/package.js';
import { BASE_CSS } from './ui-css/base.js';
import { COMPONENTS_CSS } from './ui-css/components.js';
import { LAYOUT_CSS, NAV_CSS, SIDEBAR_CSS, TOPBAR_CSS } from './ui-css/layouts.js';
import { RESPONSIVE_CSS } from './ui-css/responsive.js';
import { PRINT_AND_A11Y_CSS } from './ui-css/print.js';

const layouts = Object.freeze({ sidebar: SIDEBAR_CSS, topbar: TOPBAR_CSS });
export const LAYOUT_VARIANTS = Object.freeze(Object.keys(layouts));

const styles = new Map(THEMES.map(theme => {
  return [theme, [
    BASE_CSS, compileThemeTokens(theme.package), COMPONENTS_CSS, LAYOUT_CSS, NAV_CSS, layouts[theme.layout],
    RESPONSIVE_CSS, theme.overrides, PRINT_AND_A11Y_CSS,
  ].join('').trim()];
}));

// Only the resolved, registered theme's bundle goes into the response.
export const cssForTheme = theme => styles.get(theme);
