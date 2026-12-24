import { THEMES } from './themes/index.js';
import { BASE_CSS } from './ui-css/base.js';
import { COMPONENTS_CSS } from './ui-css/components.js';
import { LAYOUT_CSS, TOPBAR_CSS } from './ui-css/layouts.js';
import { RESPONSIVE_CSS, TOPBAR_RESPONSIVE_CSS } from './ui-css/responsive.js';
import { PRINT_AND_A11Y_CSS } from './ui-css/print.js';

const layouts = Object.freeze({ topbar: [TOPBAR_CSS, TOPBAR_RESPONSIVE_CSS] });
export const LAYOUT_VARIANTS = Object.freeze(Object.keys(layouts));

const styles = new Map(THEMES.map(theme => {
  const [layout, responsive] = layouts[theme.layout];
  return [theme, [
    BASE_CSS, theme.tokens, COMPONENTS_CSS, LAYOUT_CSS, layout,
    RESPONSIVE_CSS, responsive, theme.overrides, PRINT_AND_A11Y_CSS,
  ].join('').trim()];
}));

// Only the resolved, registered theme's bundle goes into the response.
export const cssForTheme = theme => styles.get(theme);
