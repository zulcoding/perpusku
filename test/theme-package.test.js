import { expect, test } from 'bun:test';
import { landingPage } from '../src/landing-ui.js';
import { loginPage } from '../src/login-ui.js';
import { THEMES } from '../src/themes/index.js';
import { compileThemeTokens, contrastRatio, validateThemePackage } from '../src/themes/package.js';

// The design v2.3 schema example, with a complete dark palette.
const senja = () => ({
  schema: 'perpusku-theme/1', id: 'senja-pustaka', name: 'Senja Pustaka', version: '1.0.0',
  author: 'model/user label', description: 'Contoh dari dokumen desain.',
  tokens: {
    light: { bg: '#fbf1e7', surface: '#fffaf4', ink: '#3a2118', muted: '#7a5741', border: '#efd9c4', brand: '#a3441f', onBrand: '#fff6ec', brandSoft: '#f7e0cd', accent: '#e9a13b', hero: '#8f3c1e', onHero: '#fff3e4' },
    dark: { bg: '#241611', surface: '#312016', ink: '#f7e8da', muted: '#d8bda6', border: '#5a3d2c', brand: '#f0a878', onBrand: '#33190c', brandSoft: '#4a2c1c', accent: '#e9a13b', hero: '#3a2013', onHero: '#f7e8da' },
    typography: { display: 'serif', body: 'sans', scale: 'regular', headingWeight: 700 },
    shape: { radius: 14, cardRadius: 18, button: 'pill', shadow: 'soft', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'topbar' },
    hero: { variant: 'editorial', art: 'pattern', align: 'left', search: 'pill' },
    stats: { variant: 'cards' }, featured: { variant: 'grid', count: 8 }, visit: { variant: 'strip' },
  },
  order: ['hero', 'stats', 'featured', 'visit'],
  components: { bookCard: 'card', badge: 'soft', tabs: 'pill' },
});
const codes = result => result.errors.map(({ path, code }) => `${path}:${code}`);

test('design example and all three built-ins validate through the same schema', () => {
  const example = validateThemePackage(senja());
  expect(example.errors).toEqual([]);
  expect(example.ok).toBe(true);
  expect(example.contrast.every(pair => pair.pass)).toBe(true);
  for (const theme of THEMES) {
    const result = validateThemePackage(theme.package, { builtin: true });
    expect(result.errors, theme.id).toEqual([]);
    expect(theme.package.id).toBe(theme.id);
    // A user package may not squat a built-in id.
    expect(codes(validateThemePackage(theme.package))).toContain('id:reserved_id');
  }
});

test('closed schema rejects css, unknown keys, newer schema and oversize packages', () => {
  const withCss = senja(); withCss.css = 'body{display:none}';
  expect(codes(validateThemePackage(withCss))).toContain('css:unknown_key');
  const nested = senja(); nested.tokens.light.url = 'https://example.invalid/x.css';
  expect(codes(validateThemePackage(nested))).toContain('tokens.light.url:unknown_key');
  const newer = senja(); newer.schema = 'perpusku-theme/2';
  expect(codes(validateThemePackage(newer))).toContain('schema:unsupported_schema');
  const huge = senja(); huge.description = 'x'.repeat(70_000);
  expect(codes(validateThemePackage(huge))).toContain(':too_large');
  expect(validateThemePackage(null).ok).toBe(false);
  expect(validateThemePackage('editorial').ok).toBe(false);
});

test('order is canonical: nav unorderable, unique, hero first, required present, no unlisted blocks', () => {
  const navInOrder = senja(); navInOrder.order = ['nav', 'hero', 'stats', 'featured', 'visit'];
  expect(codes(validateThemePackage(navInOrder))).toContain('order:nav_not_orderable');
  const duplicate = senja(); duplicate.order = ['hero', 'stats', 'stats', 'featured', 'visit'];
  expect(codes(validateThemePackage(duplicate))).toContain('order:duplicate_entry');
  const unlisted = senja(); unlisted.order = ['hero', 'stats', 'featured'];
  expect(codes(validateThemePackage(unlisted))).toContain('blocks.visit:unlisted_block');
  const hiddenStats = senja(); delete hiddenStats.blocks.stats; hiddenStats.order = ['hero', 'featured', 'visit'];
  expect(codes(validateThemePackage(hiddenStats))).toContain('order:missing_required');
  const heroLate = senja(); heroLate.order = ['stats', 'hero', 'featured', 'visit'];
  expect(codes(validateThemePackage(heroLate))).toContain('order:hero_first');
  const hiddenVariant = senja(); hiddenVariant.blocks.stats.variant = 'hidden';
  expect(codes(validateThemePackage(hiddenVariant))).toContain('blocks.stats.variant:invalid_enum');
  const noNav = senja(); delete noNav.blocks.nav;
  expect(codes(validateThemePackage(noNav))).toContain('blocks.nav:missing_key');
});

test('contrast pair map rejects unreadable text, same-color badge and weak brand indicator', () => {
  const badge = senja(); badge.tokens.light.brandSoft = badge.tokens.light.ink;
  const badgeResult = validateThemePackage(badge);
  expect(codes(badgeResult)).toContain('tokens.light.ink:contrast');
  expect(badgeResult.contrast.find(pair => pair.pair === 'ink/brandSoft' && pair.mode === 'light').pass).toBe(false);
  const faint = senja(); faint.tokens.dark.muted = faint.tokens.dark.bg;
  expect(codes(validateThemePackage(faint))).toContain('tokens.dark.muted:contrast');
  const weakBrand = senja(); weakBrand.tokens.light.brand = '#e9c9a8'; weakBrand.tokens.light.onBrand = '#3a2118';
  expect(codes(validateThemePackage(weakBrand))).toContain('tokens.light.brand:contrast');
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
  const badHex = senja(); badHex.tokens.light.bg = 'red';
  expect(codes(validateThemePackage(badHex))).toContain('tokens.light.bg:invalid_color');
});

test('prototype-named blocks from parsed JSON do not bypass the closed schema', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    const base = senja();
    const pkg = JSON.parse(JSON.stringify(base));
    pkg.blocks = JSON.parse(`${JSON.stringify(base.blocks).slice(0, -1)},"${name}":{"css":"anything"}}`);
    const result = validateThemePackage(pkg);
    expect(result.ok, name).toBe(false);
    expect(codes(result)).toContain(`blocks.${name}:unknown_key`);
  }
});

test('accent-text contrast: dark accent and light brand are text, not decoration', () => {
  const darkAccent = senja(); darkAccent.tokens.dark.accent = darkAccent.tokens.dark.bg;
  const darkResult = validateThemePackage(darkAccent);
  expect(codes(darkResult)).toContain('tokens.dark.accent:contrast');
  expect(darkResult.contrast.find(pair => pair.pair === 'accent/bg' && pair.mode === 'dark').pass).toBe(false);
  // Light brand between 3:1 and 4.5:1 passes the indicator pair but must
  // fail as --accent-text on bg/surface/brandSoft.
  const weakTextBrand = senja();
  weakTextBrand.tokens.light.brand = '#bd7443';
  weakTextBrand.tokens.light.onBrand = '#241611';
  const lightResult = validateThemePackage(weakTextBrand);
  expect(lightResult.contrast.find(pair => pair.pair === 'brand/bg' && pair.mode === 'light').pass).toBe(false);
  expect(codes(lightResult)).toContain('tokens.light.brand:contrast');
  // Hero-lead and brand-muted compile from validated onHero/onBrand pairs.
  const css = compileThemeTokens(senja());
  expect(css).toContain('--brand-muted:#fff6ec');
  for (const theme of THEMES) {
    if (theme.id !== 'editorial') expect(theme.overrides).toContain('.hero-lead{');
    if (theme.id !== 'editorial') expect(theme.overrides).not.toContain('color:var(--brand-muted)');
  }
});

test('emitted contrast map closes text2-on-soft, hero search and login-art paths', () => {
  // Dot R4 fixture: muted == brandSoft passes muted/bg and ink/brandSoft
  // but .badge/.seg render text2 (=muted) on surface2/accent-soft (=brandSoft).
  const soft = senja();
  soft.tokens.light = { ...soft.tokens.light, bg: '#ffffff', surface: '#ffffff', ink: '#000000', brand: '#000000', onBrand: '#ffffff', muted: '#757575', brandSoft: '#757575' };
  const softResult = validateThemePackage(soft);
  expect(softResult.ok).toBe(false);
  expect(softResult.contrast.find(pair => pair.pair === 'muted/brandSoft' && pair.mode === 'light').pass).toBe(false);
  // Hero search buttons and login-art use validated brand/onBrand and
  // onHero/hero pairs, never fixed dark text on --gold or onBrand on hero.
  for (const theme of THEMES) {
    expect(theme.overrides, theme.id).not.toMatch(/hero-search button\.primary\{background:var\(--gold\);color:#/);
    if (theme.id !== 'editorial') {
      expect(theme.overrides).toContain('hero-search button.primary{background:var(--brand);color:var(--on-brand)');
      expect(theme.overrides).toContain('.login-art p,.login-art .brand small{color:var(--on-hero)}');
    }
  }
});

test('compiler emits only validated values plus the fixed semantic palette', () => {
  const css = compileThemeTokens(senja());
  expect(css).toContain('html[data-theme=senja-pustaka]{color-scheme:light;--bg:#fbf1e7;');
  expect(css).toContain('[data-color-mode=dark]{color-scheme:dark;--bg:#241611;');
  expect(css).toContain('--danger:#9b2d25');
  expect(css).toContain('--danger:#ffc4b9');
  expect(css).not.toMatch(/@import|url\(|https?:|<\/style/i);
  for (const theme of THEMES) {
    const compiled = compileThemeTokens(theme.package);
    expect(compiled).toContain(`html[data-theme=${theme.id}]`);
    expect(compiled).toContain(`--brand:${theme.package.tokens.light.brand}`);
  }
});

test('required-element fixture: every built-in landing keeps search, katalog, login, real stats, featured, no demo', () => {
  const items = [
    { record: { id: 'b1', title: 'Bumi Manusia', author: 'Pramoedya', kind: 'book', year: 1980 }, copies: 3, available: 2 },
    { record: { id: 'demo1', title: 'Judul Demo Rahasia', author: 'Demo', kind: 'demo', year: 2024 }, copies: 1, available: 1 },
  ];
  for (const theme of THEMES) {
    const cfg = { libraryName: 'Perpustakaan Uji', theme: theme.id, appSecret: 'fixture-secret', hours: '08.00–16.00', address: '', phone: '', email: '', installed: true };
    const landing = landingPage(cfg, 'Perpustakaan Kecil', items, 7);
    expect(landing, theme.id).toContain('<form class="hero-search" method="get" action="/katalog">');
    expect(landing).toContain('href="/katalog"');
    expect(landing).toContain('href="/login"');
    expect(landing).toContain('Masuk Petugas');
    expect(landing).toContain('Bumi Manusia');
    expect(landing).not.toContain('Judul Demo Rahasia');
    // Real stats: 1 public title (demo excluded), 7 members.
    expect(landing).toMatch(/>1</);
    expect(landing).toMatch(/>7</);
    const login = loginPage(cfg, { invalid: true });
    expect(login).toContain('method="post" action="/login"');
    expect(login).toContain('name="username"');
    expect(login).toContain('name="password"');
    // Editorial renders the invalid notice in-page; other variants keep the
    // trusted form structure and report invalid via loginError's 401 text.
    if (theme.package.blocks.hero.variant === 'editorial') expect(login).toContain('notice danger');
  }
});

test('every validator-accepted hero variant renders the landing (Astra P1)', async () => {
  const { ephemeralTheme } = await import('../src/themes/index.js');
  const items = [{ record: { id: 'b1', title: 'Bumi Manusia', author: 'Pramoedya', kind: 'book', year: 1980 }, copies: 3, available: 2 }];
  for (const variant of ['shelf', 'floating-books', 'editorial', 'minimal', 'split']) {
    const pkg = senja();
    pkg.blocks.hero.variant = variant;
    expect(validateThemePackage(pkg).ok, variant).toBe(true);
    const cfg = {
      libraryName: 'Perpustakaan Uji', theme: ephemeralTheme(pkg),
      appSecret: 'fixture-secret', hours: '', address: '', phone: '', email: '', installed: true,
    };
    const landing = landingPage(cfg, 'Perpustakaan Kecil', items, 7);
    expect(landing, variant).toContain('Bumi Manusia');
    expect(landing, variant).toContain('href="/katalog"');
    expect(landing, variant).toContain('href="/login"');
  }
});
