// Theme package schema v1 (ADR-0012, MCP design v2.3 slice 1).
//
// A theme package is declarative data only: no CSS, selectors, HTML, JS or
// URLs. The renderer compiles CSS internally from validated tokens and enum
// variants, so a package can never inject markup or styles. Validation is
// closed-schema (unknown keys reject at every level) and every error carries
// a path plus a fix hint a model can act on.

export const THEME_SCHEMA = 'perpusku-theme/1';
export const RENDERER_VERSION = 1;
export const BUILTIN_THEME_IDS = Object.freeze(['editorial', 'lontar', 'arunika']);
export const MAX_PACKAGE_BYTES = 64 * 1024;

const COLOR_KEYS = ['bg', 'surface', 'ink', 'muted', 'border', 'brand', 'onBrand', 'brandSoft', 'accent', 'hero', 'onHero'];
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const SLUG = /^[a-z][a-z0-9-]{1,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;

// Renderer-defined foreground/background pairs actually emitted by the UI.
// Text pairs need WCAG AA 4.5:1; the accent doubles as the focus/control
// indicator and needs 3:1. Decorative borders are not indicators.
export const CONTRAST_PAIRS = Object.freeze([
  ['ink', 'bg', 4.5],
  ['ink', 'surface', 4.5],
  ['muted', 'bg', 4.5],
  ['muted', 'surface', 4.5],
  ['onBrand', 'brand', 4.5],
  ['brand', 'brandSoft', 4.5],
  ['onHero', 'hero', 4.5],
  ['accent', 'bg', 3],
  ['accent', 'surface', 3],
]);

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

const CONTENT_BLOCKS = ['hero', 'stats', 'featured', 'visit'];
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
  const [hi, lo] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

export function validateThemePackage(input, { allowBuiltinIds = false } = {}) {
  const errors = [];
  const contrast = [];
  const fail = (path, message, hint) => errors.push({ path, message, hint });

  if (!isObject(input)) {
    fail('$', 'theme package must be a JSON object', 'send the package object itself, not a string or array');
    return { ok: false, errors, contrast };
  }
  let bytes = 0;
  try {
    bytes = new TextEncoder().encode(JSON.stringify(input)).length;
  } catch {
    fail('$', 'theme package is not JSON-serializable', 'remove functions, cycles and undefined values');
    return { ok: false, errors, contrast };
  }
  if (bytes > MAX_PACKAGE_BYTES) {
    fail('$', `package is ${bytes} bytes, limit is ${MAX_PACKAGE_BYTES}`, 'trim metadata; packages are tokens and enums only');
  }

  const keys = (obj, allowed, path) => {
    if (!isObject(obj)) {
      fail(path, 'must be an object', `provide an object with keys: ${allowed.join(', ')}`);
      return false;
    }
    for (const key of Object.keys(obj)) {
      if (!allowed.includes(key)) fail(`${path}.${key}`, 'unknown key (closed schema)', `remove it; allowed keys: ${allowed.join(', ')}`);
    }
    for (const key of allowed) {
      if (!Object.hasOwn(obj, key)) fail(`${path}.${key}`, 'missing required key', `add ${key}`);
    }
    return true;
  };
  const text = (value, path, max) => {
    if (typeof value !== 'string' || !value.trim()) fail(path, 'must be a non-empty string', `provide a short label (max ${max} chars)`);
    else if (value.length > max) fail(path, `is ${value.length} chars, limit is ${max}`, 'shorten it');
  };
  const enumAt = (value, path) => {
    const allowed = ENUMS[path];
    if (!allowed.includes(value)) fail(path, `must be one of: ${allowed.join(' | ')}`, `pick one of: ${allowed.join(', ')}`);
  };
  const intRange = (value, path, min, max) => {
    if (!Number.isInteger(value) || value < min || value > max) {
      fail(path, `must be an integer between ${min} and ${max}`, `use a whole number in ${min}..${max}`);
    }
  };

  keys(input, ['schema', 'id', 'name', 'version', 'author', 'description', 'tokens', 'blocks', 'order', 'components'], '$');
  if (input.schema !== THEME_SCHEMA) {
    const newer = /^perpusku-theme\/(\d+)$/.exec(typeof input.schema === 'string' ? input.schema : '');
    fail('$.schema', newer && Number(newer[1]) > 1
      ? `schema ${input.schema} is newer than this renderer supports (${THEME_SCHEMA})`
      : `schema must be "${THEME_SCHEMA}"`,
    `target ${THEME_SCHEMA}; newer packages are rejected, never half-rendered`);
  }
  if (typeof input.id !== 'string' || !SLUG.test(input.id)) {
    fail('$.id', 'id must be a lowercase slug (a-z, 0-9, hyphen, 2-41 chars)', 'e.g. "senja-pustaka"');
  } else if (!allowBuiltinIds && BUILTIN_THEME_IDS.includes(input.id)) {
    fail('$.id', `id "${input.id}" is a built-in theme id`, 'choose a unique id; built-ins cannot be shadowed');
  }
  text(input.name, '$.name', 64);
  text(input.author, '$.author', 64);
  text(input.description, '$.description', 200);
  if (typeof input.version !== 'string' || !VERSION.test(input.version)) {
    fail('$.version', 'version must look like "1.0.0"', 'use major.minor.patch numbers');
  }

  if (keys(input.tokens, ['light', 'dark', 'typography', 'shape'], '$.tokens')) {
    for (const mode of ['light', 'dark']) {
      if (!keys(input.tokens[mode], COLOR_KEYS, `$.tokens.${mode}`)) continue;
      for (const key of COLOR_KEYS) {
        const value = input.tokens[mode][key];
        if (typeof value !== 'string' || !HEX.test(value)) {
          fail(`$.tokens.${mode}.${key}`, 'must be a hex color (#rgb or #rrggbb)', 'no named colors, rgb(), gradients or URLs');
        }
      }
      for (const [fg, bg, min] of CONTRAST_PAIRS) {
        const [f, b] = [input.tokens[mode][fg], input.tokens[mode][bg]];
        if (typeof f !== 'string' || typeof b !== 'string' || !HEX.test(f) || !HEX.test(b)) continue;
        const ratio = contrastRatio(f, b);
        contrast.push({ mode, pair: `${fg} on ${bg}`, ratio: Math.round(ratio * 100) / 100, min, ok: ratio >= min });
        if (ratio < min) {
          fail(`$.tokens.${mode}.${fg}`, `${fg} on ${bg} contrast ${ratio.toFixed(2)}:1 is below ${min}:1 in ${mode} mode`,
            `darken ${fg} or lighten ${bg} (or the reverse in dark mode) until the pair reaches ${min}:1`);
        }
      }
    }
    if (keys(input.tokens.typography, ['display', 'body', 'scale', 'headingWeight'], '$.tokens.typography')) {
      enumAt(input.tokens.typography.display, 'tokens.typography.display');
      enumAt(input.tokens.typography.body, 'tokens.typography.body');
      enumAt(input.tokens.typography.scale, 'tokens.typography.scale');
      intRange(input.tokens.typography.headingWeight, '$.tokens.typography.headingWeight', 400, 900);
    }
    if (keys(input.tokens.shape, ['radius', 'cardRadius', 'button', 'shadow', 'density'], '$.tokens.shape')) {
      intRange(input.tokens.shape.radius, '$.tokens.shape.radius', 0, 32);
      intRange(input.tokens.shape.cardRadius, '$.tokens.shape.cardRadius', 0, 40);
      enumAt(input.tokens.shape.button, 'tokens.shape.button');
      enumAt(input.tokens.shape.shadow, 'tokens.shape.shadow');
      enumAt(input.tokens.shape.density, 'tokens.shape.density');
    }
  }

  const blockKeys = {
    nav: ['variant'],
    hero: ['variant', 'art', 'align', 'search'],
    stats: ['variant'],
    featured: ['variant', 'count'],
    visit: ['variant'],
  };
  if (isObject(input.blocks)) {
    for (const key of Object.keys(input.blocks)) {
      if (!Object.hasOwn(blockKeys, key)) fail(`$.blocks.${key}`, 'unknown block', `allowed blocks: ${Object.keys(blockKeys).join(', ')}`);
    }
    for (const block of ['nav', ...REQUIRED_BLOCKS]) {
      if (!Object.hasOwn(input.blocks, block)) fail(`$.blocks.${block}`, 'missing required block', `add blocks.${block}`);
    }
    for (const [block, allowed] of Object.entries(blockKeys)) {
      if (!Object.hasOwn(input.blocks, block)) continue;
      if (!keys(input.blocks[block], allowed, `$.blocks.${block}`)) continue;
      for (const field of allowed) {
        if (field === 'count') intRange(input.blocks.featured.count, '$.blocks.featured.count', 4, 12);
        else enumAt(input.blocks[block][field], `blocks.${block}.${field}`);
      }
    }
  } else {
    fail('$.blocks', 'must be an object', 'provide nav, hero, stats and featured blocks');
  }

  // order is the single canonical presence + sequence list for orderable
  // content blocks. blocks.nav is fixed chrome: always rendered, never
  // listed in order, never hideable.
  if (!Array.isArray(input.order) || input.order.some(entry => typeof entry !== 'string')) {
    fail('$.order', 'must be an array of block names', 'e.g. ["hero","stats","featured","visit"]');
  } else {
    const seen = new Set();
    for (const entry of input.order) {
      if (seen.has(entry)) fail('$.order', `duplicate entry "${entry}" (order items must be unique)`, `list ${entry} once`);
      seen.add(entry);
      if (entry === 'nav') fail('$.order', 'nav is fixed chrome and must not appear in order', 'remove "nav" from order; set blocks.nav.variant instead');
      else if (!CONTENT_BLOCKS.includes(entry)) fail('$.order', `unknown block "${entry}"`, `orderable blocks: ${CONTENT_BLOCKS.join(', ')}`);
    }
    if (input.order[0] !== 'hero') fail('$.order', 'hero must be first', 'start order with "hero"');
    for (const block of REQUIRED_BLOCKS) {
      if (!seen.has(block)) fail('$.order', `required block "${block}" is missing from order`, `add "${block}" to order; required blocks cannot be hidden`);
    }
    if (isObject(input.blocks)) {
      for (const block of CONTENT_BLOCKS) {
        const defined = Object.hasOwn(input.blocks, block);
        const listed = seen.has(block);
        if (defined && !listed) fail(`$.blocks.${block}`, `block is defined but absent from order`, `add "${block}" to order or remove blocks.${block}; defined-but-unlisted blocks are never silently ignored`);
        if (listed && !defined) fail(`$.order`, `"${block}" is listed in order but blocks.${block} is missing`, `define blocks.${block} or remove it from order`);
      }
    }
  }

  if (keys(input.components, ['bookCard', 'badge', 'tabs'], '$.components')) {
    enumAt(input.components.bookCard, 'components.bookCard');
    enumAt(input.components.badge, 'components.badge');
    enumAt(input.components.tabs, 'components.tabs');
  }

  return { ok: errors.length === 0, errors, contrast };
}

const FONT_STACKS = {
  serif: 'Georgia,"Times New Roman",serif',
  sans: 'system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
  rounded: '"Nunito",system-ui,-apple-system,"Segoe UI",sans-serif',
};
const SHADOWS = { none: 'none', soft: '0 4px 18px #0002', lifted: '0 12px 32px #0003' };
const BUTTON_RADIUS = { pill: '999px', rounded: '10px', square: '4px' };
const SCALE = { compact: '15px', regular: '16px', large: '17px' };
const DENSITY = { compact: '.75rem', regular: '1rem', airy: '1.25rem' };

function modeVars(colors) {
  return [
    `--bg:${colors.bg}`, `--surface:${colors.surface}`, `--text:${colors.ink}`,
    `--muted:${colors.muted}`, `--border:${colors.border}`, `--brand:${colors.brand}`,
    `--on-brand:${colors.onBrand}`, `--brand-muted:${colors.brandSoft}`,
    `--accent:${colors.accent}`, `--hero-bg:${colors.hero}`, `--on-hero:${colors.onHero}`,
  ].join(';');
}

// Compile a validated package to CSS custom properties. Every interpolated
// value comes from a validated hex color, slug, bounded integer or internal
// enum map, so package data cannot break out of the declaration block.
export function compileThemePackage(pkg) {
  const { ok, errors } = validateThemePackage(pkg, { allowBuiltinIds: true });
  if (!ok) {
    throw new Error(`invalid theme package: ${errors.map(e => `${e.path}: ${e.message}`).join('; ')}`);
  }
  const { typography, shape } = pkg.tokens;
  const shared = [
    `--font-display:${FONT_STACKS[typography.display]}`,
    `--font-body:${FONT_STACKS[typography.body]}`,
    `--text-base:${SCALE[typography.scale]}`,
    `--heading-weight:${typography.headingWeight}`,
    `--radius:${shape.radius}px`,
    `--radius-lg:${shape.cardRadius}px`,
    `--button-radius:${BUTTON_RADIUS[shape.button]}`,
    `--shadow:${SHADOWS[shape.shadow]}`,
    `--space-md:${DENSITY[shape.density]}`,
  ].join(';');
  return [
    `html[data-theme=${pkg.id}]{color-scheme:light;${modeVars(pkg.tokens.light)};${shared}}`,
    `@media screen{html[data-theme=${pkg.id}][data-color-mode=dark]{color-scheme:dark;${modeVars(pkg.tokens.dark)}}}`,
  ].join('\n');
}
