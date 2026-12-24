import { expect, test } from 'bun:test';
import { BUILTIN_PACKAGES, resolveThemePackage } from '../src/themes/builtins.js';
import { THEMES } from '../src/themes/index.js';
import {
  BUILTIN_THEME_IDS,
  compileThemePackage,
  contrastRatio,
  THEME_SCHEMA,
  validateThemePackage,
} from '../src/themes/package.js';

const example = () => {
  const pkg = structuredClone(BUILTIN_PACKAGES[0]);
  pkg.id = 'senja-pustaka';
  pkg.name = 'Senja Pustaka';
  return pkg;
};
const messages = result => result.errors.map(error => `${error.path}: ${error.message}`);

test('built-in Editorial/Lontar/Arunika packages validate in the user schema (dogfood)', () => {
  expect(BUILTIN_PACKAGES.map(pkg => pkg.id)).toEqual([...BUILTIN_THEME_IDS]);
  expect(BUILTIN_PACKAGES.map(pkg => pkg.id)).toEqual(THEMES.map(theme => theme.id));
  for (const pkg of BUILTIN_PACKAGES) {
    const result = validateThemePackage(pkg, { allowBuiltinIds: true });
    expect(result.errors, pkg.id).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.contrast.length).toBeGreaterThan(0);
    expect(result.contrast.every(entry => entry.ok)).toBe(true);
    expect(resolveThemePackage(pkg.id)).toBe(pkg);
  }
  expect(resolveThemePackage('tidak-ada').id).toBe('editorial');
  // A user package may not shadow a built-in id.
  const shadow = example();
  shadow.id = 'editorial';
  expect(messages(validateThemePackage(shadow)).join('\n')).toContain('built-in theme id');
});

test('schema example validates; nav in order and unlisted visit reject', () => {
  expect(validateThemePackage(example()).ok).toBe(true);

  const navInOrder = example();
  navInOrder.order = ['nav', 'hero', 'stats', 'featured', 'visit'];
  const navResult = validateThemePackage(navInOrder);
  expect(navResult.ok).toBe(false);
  expect(messages(navResult).join('\n')).toContain('nav is fixed chrome');

  const unlistedVisit = example();
  unlistedVisit.order = ['hero', 'stats', 'featured'];
  const visitResult = validateThemePackage(unlistedVisit);
  expect(visitResult.ok).toBe(false);
  expect(messages(visitResult).join('\n')).toContain('absent from order');

  const omittedVisit = example();
  delete omittedVisit.blocks.visit;
  omittedVisit.order = ['hero', 'stats', 'featured'];
  expect(validateThemePackage(omittedVisit).ok).toBe(true);
});

test('order items must be unique and required blocks cannot be hidden', () => {
  const duplicate = example();
  duplicate.order = ['hero', 'stats', 'stats', 'featured', 'visit'];
  const dupResult = validateThemePackage(duplicate);
  expect(dupResult.ok).toBe(false);
  expect(messages(dupResult).join('\n')).toContain('duplicate entry "stats"');

  const hiddenStats = example();
  delete hiddenStats.blocks.stats;
  hiddenStats.order = ['hero', 'featured', 'visit'];
  expect(messages(validateThemePackage(hiddenStats)).join('\n')).toContain('required block "stats"');

  const heroNotFirst = example();
  heroNotFirst.order = ['stats', 'hero', 'featured', 'visit'];
  expect(messages(validateThemePackage(heroNotFirst)).join('\n')).toContain('hero must be first');
});

test('closed schema rejects css/unknown keys, bad enums, URLs and newer schema', () => {
  const withCss = example();
  withCss.css = 'body{display:none}';
  expect(messages(validateThemePackage(withCss)).join('\n')).toContain('$.css: unknown key');

  const nested = example();
  nested.blocks.hero.onclick = 'alert(1)';
  expect(messages(validateThemePackage(nested)).join('\n')).toContain('$.blocks.hero.onclick: unknown key');

  const badEnum = example();
  badEnum.blocks.hero.variant = 'carousel';
  expect(messages(validateThemePackage(badEnum)).join('\n')).toContain('blocks.hero.variant');

  const urlColor = example();
  urlColor.tokens.light.bg = 'url(https://example.invalid/x.png)';
  expect(messages(validateThemePackage(urlColor)).join('\n')).toContain('hex color');

  const newer = example();
  newer.schema = 'perpusku-theme/2';
  expect(messages(validateThemePackage(newer)).join('\n')).toContain('newer than this renderer supports');
  expect(THEME_SCHEMA).toBe('perpusku-theme/1');
});

test('prototype-named blocks from parsed JSON do not bypass the closed schema', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    const base = example();
    const pkg = JSON.parse(JSON.stringify(base));
    pkg.blocks = JSON.parse(`${JSON.stringify(base.blocks).slice(0, -1)},"${name}":{"css":"anything"}}`);
    const result = validateThemePackage(pkg);
    expect(result.ok, name).toBe(false);
    expect(messages(result).join('\n')).toContain(`$.blocks.${name}: unknown block`);
  }
});

test('contrast pairs are enforced in both modes with pair and ratio in the error', () => {
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
  const washed = example();
  washed.tokens.light.ink = washed.tokens.light.bg;
  const result = validateThemePackage(washed);
  expect(result.ok).toBe(false);
  expect(messages(result).join('\n')).toContain('ink on bg contrast 1.00:1 is below 4.5:1 in light mode');
  expect(result.contrast.find(entry => entry.mode === 'light' && entry.pair === 'ink on bg').ok).toBe(false);

  const darkWashed = example();
  darkWashed.tokens.dark.muted = darkWashed.tokens.dark.surface;
  expect(messages(validateThemePackage(darkWashed)).join('\n')).toContain('in dark mode');
});

test('compiler emits only internal CSS variables from validated values', () => {
  for (const pkg of BUILTIN_PACKAGES) {
    const css = compileThemePackage(pkg);
    expect(css).toContain(`html[data-theme=${pkg.id}]{color-scheme:light;`);
    expect(css).toContain(`html[data-theme=${pkg.id}][data-color-mode=dark]{color-scheme:dark;`);
    expect(css).toContain(`--bg:${pkg.tokens.light.bg}`);
    expect(css).not.toMatch(/@import|url\s*\(|https?:|<\/style/i);
  }
  const invalid = example();
  invalid.tokens.light.brand = 'red;}</style><script>alert(1)</script>';
  expect(() => compileThemePackage(invalid)).toThrow('invalid theme package');
});

test('metadata caps and package size bound reject oversized packages', () => {
  const longName = example();
  longName.name = 'x'.repeat(65);
  expect(messages(validateThemePackage(longName)).join('\n')).toContain('$.name');

  const huge = example();
  huge.description = 'x'.repeat(70_000);
  expect(messages(validateThemePackage(huge)).join('\n')).toContain('limit is 65536');
});
