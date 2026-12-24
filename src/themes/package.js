// Theme package schema v1 (MCP design v2.3, ADR-0012).
// Declarative only: no css/html/js/url fields anywhere. The model proposes a
// package, this validator rejects anything outside the closed schema, and the
// renderer compiles CSS internally from validated tokens + enum variants.
export const THEME_SCHEMA = 'perpusku-theme/1';
export const RENDERER_VERSION = 1;
export const BUILTIN_THEME_IDS = Object.freeze(['editorial', 'lontar', 'arunika']);
const MAX_PACKAGE_BYTES = 65_536;

const COLOR_KEYS = ['bg', 'surface', 'ink', 'muted', 'border', 'brand', 'onBrand', 'brandSoft', 'accent', 'hero', 'onHero'];
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const SLUG = /^[a-z][a-z0-9-]{1,47}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;

// Renderer-defined contrast pair map: every foreground/background pair the
// renderer can emit from theme tokens. Text pairs need AA 4.5, the brand
// focus/control indicator needs 3. --accent-text compiles from brand in
// light mode and accent in dark mode (links, eyebrows, badges, stats), so
// both carry text pairs against bg/surface/brandSoft in their mode; accent
// itself is otherwise decorative. --brand-muted compiles from onBrand and
// hero-lead text uses onHero, so those paths are covered by onBrand/brand
// and onHero/hero. Semantic danger/warn/available surfaces are a fixed
// internal palette below, never theme-controlled.
const TEXT_PAIRS = [
  ['ink', 'bg'], ['ink', 'surface'], ['muted', 'bg'], ['muted', 'surface'],
  ['onBrand', 'brand'], ['onHero', 'hero'], ['ink', 'brandSoft'], ['muted', 'brandSoft'],
];
const TEXT_PAIRS_BY_MODE = {
  light: [['brand', 'bg'], ['brand', 'surface'], ['brand', 'brandSoft']],
  dark: [['accent', 'bg'], ['accent', 'surface'], ['accent', 'brandSoft']],
};
const NON_TEXT_PAIRS = [['brand', 'bg'], ['brand', 'surface']];

const ENUMS = {
  'tokens.typography.display': ['serif', 'sans', 'rounded'],
  'tokens.typography.body': ['sans', 'serif'],
  'tokens.typography.scale': ['compact', 'regular', 'large'],
  'tokens.shape.button': ['pill', 'rounded', 'square'],
  'tokens.shape.shadow': ['none', 'soft', 'lifted'],
  'tokens.shape.density': ['compact', 'regular', 'airy'],
  'blocks.nav.variant': ['topbar', 'sidebar'],
  'blocks.hero.variant': ['shelf', 'floating-books', 'editorial', 'minimal', 'split'],
  'blocks.hero.art': ['books-shelf', 'books-floating', 'pattern', 'none'],
  'blocks.hero.align': ['left', 'center'],
  'blocks.hero.search': ['box', 'pill', 'underline'],
  'blocks.stats.variant': ['strip', 'overlap', 'cards'],
  'blocks.featured.variant': ['grid', 'grid-cover', 'list'],
  'blocks.visit.variant': ['card', 'strip'],
  'components.bookCard': ['row', 'card', 'cover-first'],
  'components.badge': ['soft', 'outline', 'solid'],
  'components.tabs': ['pill', 'underline', 'boxed'],
};
const ORDERABLE = ['hero', 'stats', 'featured', 'visit'];
const REQUIRED_BLOCKS = ['hero', 'stats', 'featured'];

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function luminance(hex) {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map(ch => ch + ch).join('')}` : hex;
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const channel = parseInt(full.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
}
export function contrastRatio(foreground, background) {
  const [a, b] = [luminance(foreground), luminance(background)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Returns { ok, errors: [{ path, code, hint }], contrast: [{ mode, pair, ratio, required, pass }] }.
// Never throws on model-supplied input; every rejection is machine-readable.
export function validateThemePackage(pkg, { builtin = false } = {}) {
  const errors = [];
  const contrast = [];
  const fail = (path, code, hint) => errors.push({ path, code, hint });
  if (!isObject(pkg)) {
    fail('', 'not_object', 'package must be a JSON object');
    return { ok: false, errors, contrast };
  }
  let bytes = 0;
  try { bytes = new TextEncoder().encode(JSON.stringify(pkg)).length; } catch { fail('', 'not_serializable', 'package must be plain JSON data'); }
  if (bytes > MAX_PACKAGE_BYTES) fail('', 'too_large', `package must be <= ${MAX_PACKAGE_BYTES} bytes`);

  const closed = (obj, path, keys) => {
    if (!isObject(obj)) { fail(path, 'not_object', `${path || 'package'} must be an object`); return false; }
    for (const key of Object.keys(obj)) {
      if (!keys.includes(key)) fail(path ? `${path}.${key}` : key, 'unknown_key', `remove ${key}; allowed: ${keys.join(', ')}`);
    }
    for (const key of keys) {
      if (!Object.hasOwn(obj, key)) fail(path ? `${path}.${key}` : key, 'missing_key', `${key} is required`);
    }
    return true;
  };
  const string = (value, path, max) => {
    if (typeof value !== 'string' || !value.trim()) fail(path, 'invalid_string', `${path} must be a non-empty string`);
    else if (value.length > max) fail(path, 'too_long', `${path} must be <= ${max} chars`);
  };
  const number = (value, path, min, max) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      fail(path, 'out_of_range', `${path} must be a number ${min}..${max}`);
    }
  };
  const at = path => path.split('.').reduce((obj, key) => (isObject(obj) ? obj[key] : undefined), pkg);

  closed(pkg, '', ['schema', 'id', 'name', 'version', 'author', 'description', 'tokens', 'blocks', 'order', 'components']);
  if (pkg.schema !== THEME_SCHEMA) {
    fail('schema', 'unsupported_schema', `schema must be "${THEME_SCHEMA}"; newer schemas are rejected, never half-rendered`);
  }
  if (typeof pkg.id !== 'string' || !SLUG.test(pkg.id)) fail('id', 'invalid_id', 'id must be a lowercase slug, 2..48 chars');
  else if (!builtin && BUILTIN_THEME_IDS.includes(pkg.id)) fail('id', 'reserved_id', `id must not be a built-in: ${BUILTIN_THEME_IDS.join(', ')}`);
  string(pkg.name, 'name', 64);
  if (typeof pkg.version !== 'string' || !SEMVER.test(pkg.version)) fail('version', 'invalid_version', 'version must be semver like 1.0.0');
  string(pkg.author, 'author', 64);
  string(pkg.description, 'description', 200);

  if (closed(pkg.tokens, 'tokens', ['light', 'dark', 'typography', 'shape'])) {
    for (const mode of ['light', 'dark']) {
      if (!closed(pkg.tokens[mode], `tokens.${mode}`, COLOR_KEYS)) continue;
      for (const key of COLOR_KEYS) {
        const value = pkg.tokens[mode][key];
        if (typeof value !== 'string' || !HEX.test(value)) fail(`tokens.${mode}.${key}`, 'invalid_color', 'hex color only, #rgb or #rrggbb');
      }
      for (const [pairs, required] of [[TEXT_PAIRS, 4.5], [TEXT_PAIRS_BY_MODE[mode], 4.5], [NON_TEXT_PAIRS, 3]]) {
        for (const [fg, bg] of pairs) {
          const [f, b] = [pkg.tokens[mode][fg], pkg.tokens[mode][bg]];
          if (typeof f !== 'string' || typeof b !== 'string' || !HEX.test(f) || !HEX.test(b)) continue;
          const ratio = contrastRatio(f, b);
          const pass = ratio >= required;
          contrast.push({ mode, pair: `${fg}/${bg}`, ratio: Number(ratio.toFixed(2)), required, pass });
          if (!pass) fail(`tokens.${mode}.${fg}`, 'contrast', `${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs >= ${required}:1`);
        }
      }
    }
    if (closed(pkg.tokens.typography, 'tokens.typography', ['display', 'body', 'scale', 'headingWeight'])) {
      number(pkg.tokens.typography.headingWeight, 'tokens.typography.headingWeight', 400, 900);
    }
    if (closed(pkg.tokens.shape, 'tokens.shape', ['radius', 'cardRadius', 'button', 'shadow', 'density'])) {
      number(pkg.tokens.shape.radius, 'tokens.shape.radius', 0, 32);
      number(pkg.tokens.shape.cardRadius, 'tokens.shape.cardRadius', 0, 40);
    }
  }

  const blockKeys = { nav: ['variant'], hero: ['variant', 'art', 'align', 'search'], stats: ['variant'], featured: ['variant', 'count'], visit: ['variant'] };
  if (isObject(pkg.blocks)) {
    for (const key of Object.keys(pkg.blocks)) {
      if (!Object.hasOwn(blockKeys, key)) fail(`blocks.${key}`, 'unknown_key', `allowed blocks: ${Object.keys(blockKeys).join(', ')}`);
    }
    for (const key of ['nav', ...REQUIRED_BLOCKS]) {
      if (!Object.hasOwn(pkg.blocks, key)) fail(`blocks.${key}`, 'missing_key', `blocks.${key} is required${key === 'nav' ? ' (fixed chrome, always rendered)' : ''}`);
    }
    for (const [key, keys] of Object.entries(blockKeys)) {
      if (Object.hasOwn(pkg.blocks, key) && closed(pkg.blocks[key], `blocks.${key}`, keys) && key === 'featured') {
        const count = pkg.blocks.featured.count;
        if (!Number.isInteger(count) || count < 4 || count > 12) fail('blocks.featured.count', 'out_of_range', 'count must be an integer 4..12');
      }
    }
  } else fail('blocks', 'not_object', 'blocks must be an object');

  if (!Array.isArray(pkg.order) || pkg.order.some(entry => typeof entry !== 'string')) {
    fail('order', 'invalid_order', `order must be an array of: ${ORDERABLE.join(', ')}`);
  } else {
    if (new Set(pkg.order).size !== pkg.order.length) fail('order', 'duplicate_entry', 'order entries must be unique (uniqueItems)');
    for (const entry of pkg.order) {
      if (entry === 'nav') fail('order', 'nav_not_orderable', 'nav is fixed chrome; never list it in order');
      else if (!ORDERABLE.includes(entry)) fail('order', 'unknown_block', `unknown block "${entry}"; allowed: ${ORDERABLE.join(', ')}`);
    }
    if (pkg.order[0] !== 'hero') fail('order', 'hero_first', 'order must start with hero');
    for (const key of REQUIRED_BLOCKS) {
      if (!pkg.order.includes(key)) fail('order', 'missing_required', `${key} is required and cannot be hidden`);
    }
    if (isObject(pkg.blocks)) {
      for (const key of ORDERABLE) {
        if (Object.hasOwn(pkg.blocks, key) && !pkg.order.includes(key)) {
          fail(`blocks.${key}`, 'unlisted_block', `${key} is defined but absent from order; list it or remove the block`);
        }
        if (!Object.hasOwn(pkg.blocks, key) && pkg.order.includes(key)) {
          fail(`blocks.${key}`, 'missing_key', `order lists ${key} but blocks.${key} is not defined`);
        }
      }
    }
  }

  closed(pkg.components, 'components', ['bookCard', 'badge', 'tabs']);
  for (const [path, allowed] of Object.entries(ENUMS)) {
    const value = at(path);
    if (value !== undefined && !allowed.includes(value)) {
      fail(path, 'invalid_enum', `${path} must be one of: ${allowed.join(' | ')}`);
    }
  }
  return { ok: errors.length === 0, errors, contrast };
}

const FONTS = {
  serif: 'Georgia,serif',
  sans: 'system-ui,"Segoe UI",sans-serif',
  rounded: 'ui-rounded,system-ui,sans-serif',
};
const SCALES = { compact: '15px', regular: '16px', large: '17px' };
const SHADOWS = { none: 'none', soft: '0 10px 30px #0002', lifted: '0 18px 44px #0003' };
const DENSITY = {
  compact: '--space-xs:.4rem;--space-sm:.6rem;--space-md:.85rem',
  regular: '--space-xs:.5rem;--space-sm:.75rem;--space-md:1rem',
  airy: '--space-xs:.65rem;--space-sm:1rem;--space-md:1.35rem',
};
// Fixed internal semantic palette (design v2.3): alert/available surfaces are
// renderer-owned so a theme can never make a login error unreadable.
const SEMANTIC = {
  light: '--danger:#9b2d25;--danger-soft:#fae8e3;--warn:#814719;--warn-soft:#f8e6cb;--available:#315c47;--available-soft:#e7efe1',
  dark: '--danger:#ffc4b9;--danger-soft:#4b2b24;--warn:#ffce98;--warn-soft:#4c3422;--available:#c4e7ce;--available-soft:#2b4033',
};

function modeVars(colors, mode) {
  return `--bg:${colors.bg};--surface:${colors.surface};--surface2:${colors.brandSoft};--text:${colors.ink};--text2:${colors.muted};--muted:${colors.muted};--border:${colors.border};--control-border:${colors.muted};--brand:${colors.brand};--on-brand:${colors.onBrand};--brand-muted:${colors.onBrand};--accent:${colors.accent};--accent-soft:${colors.brandSoft};--accent-text:${mode === 'dark' ? colors.accent : colors.brand};--rule:${colors.accent};--shelf:${colors.hero};--hero-bg:${colors.hero};--on-hero:${colors.onHero};--gold:${colors.onHero};${SEMANTIC[mode]}`;
}

// Compiles a validated package to token CSS. Callers must validate first;
// built-ins are validated at registry load. Output contains only values from
// the closed schema (hex colors, enums, bounded numbers) — never raw strings.
export function compileThemeTokens(pkg) {
  const { typography, shape } = pkg.tokens;
  const shared = `--font-body:${FONTS[typography.body]};--font-display:${FONTS[typography.display]};--font-mono:ui-monospace,monospace;--text-base:${SCALES[typography.scale]};--line-base:1.55;${DENSITY[shape.density]};--radius:${shape.radius}px;--radius-sm:${Math.round(shape.radius * 0.7)}px;--radius-lg:${shape.cardRadius}px;--shadow:${SHADOWS[shape.shadow]}`;
  return `html[data-theme=${pkg.id}]{color-scheme:light;${modeVars(pkg.tokens.light, 'light')};${shared}}@media screen{html[data-theme=${pkg.id}][data-color-mode=dark]{color-scheme:dark;${modeVars(pkg.tokens.dark, 'dark')}}}`;
}
