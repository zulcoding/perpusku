import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createApp } from '../src/app.js';
import { INSTALL_DEMO } from '../src/demo-record.js';
import { FileStore } from '../src/store.js';
import { DEFAULT_THEME, resolveTheme, THEMES } from '../src/themes/index.js';
import { shell } from '../src/ui.js';
import { cssForTheme, LAYOUT_VARIANTS } from '../src/ui-css.js';

const requiredTokens = [
  'brand', 'on-brand', 'brand-muted', 'bg', 'surface', 'surface2', 'text', 'text2', 'muted',
  'border', 'control-border', 'accent', 'accent-soft', 'accent-text', 'danger', 'danger-soft', 'warn', 'warn-soft',
  'font-body', 'font-mono', 'text-base', 'line-base', 'space-xs', 'space-sm', 'space-md',
  'radius', 'radius-sm', 'radius-lg', 'shadow',
];
const modeTokens = ['bg', 'surface', 'text', 'muted', 'border', 'accent', 'danger'];
const inlineCss = html => html.match(/<style>([\s\S]+?)<\/style>/)?.[1];
const cssDeclarations = block => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+)(?:;|$)/g)].map(([, name, value]) => [name, value.trim()]));
import { compileThemeTokens } from '../src/themes/package.js';
const paletteBlocks = theme => compileThemeTokens(theme.package).trim().split('@media screen{');
const palette = css => cssDeclarations(css.slice(css.indexOf('{') + 1, css.indexOf('}')));
const luminance = hex => {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
    const channel = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
};
const injected = `" data-injected="1"><style>@import 'https://example.invalid/theme.css';</style><script>alert(1)</script>`;
const htmlHasTheme = (html, theme) => {
  expect(html).toContain(`<html lang="id" data-theme="${theme.id}" data-color-mode="light">`);
  expect(html).toContain(`<meta name="theme-color" content="${theme.themeColor}">`);
  expect(inlineCss(html)).toBe(cssForTheme(theme));
  expect(html.match(/<style>/g)).toHaveLength(1);
};

test('static theme registry has unique IDs, valid metadata and safe, bounded light/dark CSS', () => {
  expect(DEFAULT_THEME.id).toBe('editorial');
  expect(DEFAULT_THEME.name).toBe('Editorial Klasik');
  expect(THEMES.map(({ id, layout }) => [id, layout])).toEqual([['editorial', 'topbar'], ['lontar', 'sidebar'], ['arunika', 'topbar']]);
  expect(new Set(THEMES.map(theme => theme.id)).size).toBe(THEMES.length);
  for (const theme of THEMES) {
    expect(theme.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(resolveTheme(theme.id)).toBe(theme);
    expect(theme.name.trim()).not.toBe('');
    expect(theme.description.trim()).not.toBe('');
    expect(LAYOUT_VARIANTS).toContain(theme.layout);
    expect(theme.themeColor).toMatch(/^#[0-9a-f]{6}$/i);
    const root = `html[data-theme=${theme.id}]`;
    const blocks = paletteBlocks(theme);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toStartWith(`${root}{color-scheme:light;`);
    // Dark values are screen-only; print inherits the complete light palette.
    expect(blocks[1]).toStartWith(`${root}[data-color-mode=dark]{color-scheme:dark;`);
    const [light, dark] = blocks.map(palette);
    for (const token of requiredTokens) expect(light[token], `${theme.id} light token ${token}`).toBeTruthy();
    for (const token of modeTokens) {
      expect(dark[token], `${theme.id} dark token ${token}`).toBeTruthy();
      expect(dark[token]).not.toBe(light[token]);
    }
    const css = cssForTheme(theme);
    // Cap raised 25k->27k for Astra UI/UX flagship desk CSS (editorial 26.6k).
    expect(Buffer.byteLength(css)).toBeLessThanOrEqual(27_000);
    expect(css).not.toMatch(/@import\b|\burl\s*\(|https?:|<\/?style\b/i);
    for (const inactive of THEMES.filter(entry => entry !== theme)) {
      expect(css).not.toContain(`html[data-theme=${inactive.id}]`);
      expect(css).not.toContain(inactive.overrides.trim());
    }
    expect(css).not.toMatch(/rindang|teduh|senja/i);
  }
});

test('editorial quick-action focus ring contrasts with the banner in both modes', () => {
  const theme = resolveTheme('editorial');
  const css = cssForTheme(theme);
  expect(css).toMatch(/\.quick-banner\{[^}]*background:var\(--brand\)/);
  expect(css).toContain('.quick-banner .btn:focus-visible{outline-color:var(--on-brand)}');
  for (const { brand, 'on-brand': onBrand } of paletteBlocks(theme).map(palette)) {
    const [banner, ring] = [luminance(brand), luminance(onBrand)];
    expect((Math.max(banner, ring) + 0.05) / (Math.min(banner, ring) + 0.05)).toBeGreaterThanOrEqual(3);
  }
});

test('catalog filters stack on narrow screens so 16px labels fit (visual 2026-12-30)', () => {
  // Live 390px screenshot showed "Semua kategc": the 2-column catalog form
  // leaves ~157px per select, too narrow for 16px text + .75rem padding.
  // Stacking keeps the 16px control text (no iOS focus zoom) at 320-480px.
  for (const theme of THEMES) {
    expect(cssForTheme(theme)).toContain('@media screen and (max-width:30rem){.catalog-form{grid-template-columns:minmax(0,1fr)}}');
  }
});

test('unknown, blank, non-string and markup-like theme IDs fall back without interpolation', () => {
  const fallback = shell('Judul', 'Konten', 'rindang');
  htmlHasTheme(fallback, DEFAULT_THEME);
  for (const id of [undefined, null, '', ' ', 'rindang', 'teduh', 'senja', 'Lontar', 'dark', 'toString', '__proto__', ['arunika'], {}, 1, injected]) {
    expect(resolveTheme(id)).toBe(DEFAULT_THEME);
    expect(shell('Judul', 'Konten', id)).toBe(fallback);
  }
});

test('browser mode reuses pk-theme, tolerates unavailable storage and never changes the installation theme', () => {
  const script = shell('Judul', 'Konten').match(/<script>([\s\S]+?)<\/script>/)[1];
  const run = (getItem, setItem) => {
    const dataset = { theme: 'arunika', colorMode: 'light' };
    const context = { document: { documentElement: { dataset } }, localStorage: { getItem, setItem } };
    runInNewContext(script, context);
    return { dataset, toggle: context.pkTheme };
  };
  let saved = 'dark';
  const getItem = key => { expect(key).toBe('pk-theme'); return saved; };
  const setItem = (key, value) => { expect(key).toBe('pk-theme'); saved = value; };
  const first = run(getItem, setItem);
  expect(first.dataset).toEqual({ theme: 'arunika', colorMode: 'dark' });
  first.toggle();
  expect(saved).toBe('light');
  expect(run(getItem, setItem).dataset.colorMode).toBe('light');
  first.toggle();
  expect(saved).toBe('dark');
  expect(first.dataset.theme).toBe('arunika');
  const unavailable = () => { throw new Error('storage disabled'); };
  const blocked = run(unavailable, unavailable);
  expect(blocked.dataset.colorMode).toBe('light');
  blocked.toggle();
  expect(blocked.dataset).toEqual({ theme: 'arunika', colorMode: 'dark' });
});

const installFields = { libraryName: 'Pustaka <Uji>', profile: 'school', username: 'theme-admin', password: 'test-password', password2: 'test-password', adminName: 'Petugas <P>', email: 'halo@example.invalid' };
const form = values => ({ method: 'POST', headers: { origin: 'http://localhost' }, body: new URLSearchParams(values) });
const cookieFrom = response => response.headers.get('set-cookie').split(';')[0];
const withCookie = (cookie, { headers, ...options } = {}) => ({ ...options, headers: { ...headers, cookie } });
const bookId = '00000000-0000-4000-8000-000000000001';
const memberId = '00000000-0000-4000-8000-000000000002';
const loanId = '00000000-0000-4000-8000-000000000003';
const secondMemberId = '00000000-0000-4000-8000-000000000004';
const secondLoanId = '00000000-0000-4000-8000-000000000005';
const storedDate = '2025-10-01T00:00:00.000Z';

for (const [label, themeId] of [...THEMES.map(theme => [theme.id, theme.id]), ['legacy (no ID)', undefined], ['obsolete Rindang', 'rindang'], ['unknown restored ID', injected]]) {
  test(`theme fixture ${label}: public/staff shell, visibility, real counts and escaping`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pk-theme-'));
    const store = new FileStore(dir);
    const app = createApp(store, {});
    try {
      const installer = await app.request('/install');
      expect(installer.status).toBe(200);
      htmlHasTheme(await installer.text(), DEFAULT_THEME);
      expect((await app.request('/install', form(installFields))).status).toBe(302);
      const login = await app.request('/login', form(installFields));
      expect(login.status).toBe(302);
      const auth = withCookie(cookieFrom(login));
      const data = await store.exportAll();
      expect(data.config.theme).toBe('editorial');
      if (themeId === undefined) delete data.config.theme;
      else data.config.theme = themeId;
      data.records.push({ id: bookId, title: 'Buku <img onerror=alert(7)>', author: 'A & B', kind: 'book', copies: 3 });
      const member = { id: memberId, name: 'Anggota <Rahasia>', code: 'RHS-001', createdAt: storedDate };
      data.members.push(member, { ...member, id: secondMemberId, code: 'RHS-002' });
      const loan = { id: loanId, recordId: bookId, copyNumber: 2, memberId, loanedAt: storedDate, dueAt: '2025-10-15T00:00:00.000Z', returnedAt: null };
      data.loans.push(loan, { ...loan, id: secondLoanId, memberId: secondMemberId, copyNumber: 3 });
      const restored = await app.request('/api/restore', { method: 'POST', headers: { ...auth.headers, origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify({ data }) });
      expect(restored.status).toBe(200);
      const reopened = new FileStore(dir);
      const request = createApp(reopened, {}).request;
      const theme = resolveTheme(themeId);
      const htmlAt = async (path, options) => {
        const response = await request(path, options);
        expect(response.status, path).toBe(200);
        const html = await response.text();
        htmlHasTheme(html, theme);
        expect(html).not.toContain(injected);
        return html;
      };
      const landing = await htmlAt('/');
      const catalog = await htmlAt('/katalog?kind=demo');
      const loginPage = await htmlAt('/login');
      for (const html of [landing, catalog, loginPage]) {
        expect(html).toContain('Pustaka &lt;Uji&gt;');
        expect(html).not.toContain('Pustaka <Uji>');
        expect(html).not.toContain('action="/logout"');
        for (const privateValue of [memberId, secondMemberId, loanId, secondLoanId, 'RHS-001', 'RHS-002', 'Anggota &lt;Rahasia&gt;', 'Petugas &lt;P&gt;', INSTALL_DEMO.title]) expect(html).not.toContain(privateValue);
      }
      for (const html of [landing, catalog]) {
        expect(html).toContain('Buku &lt;img onerror=alert(7)&gt;');
        expect(html).not.toContain('<img onerror=');
      }
      expect(loginPage).toContain(theme.id === 'editorial' ? '<h1>Masuk Petugas</h1>' : '<h2>Masuk Petugas</h2>');
      expect(landing).toContain(`data-landing="${theme.id}"`);
      const statsAfterFeatured = landing.indexOf('id="featured-title"') < landing.indexOf('aria-label="Statistik perpustakaan"');
      expect(statsAfterFeatured).toBe(theme.id === 'lontar');
      expect(landing).toContain(`class="${{ editorial: 'editorial-shelf', lontar: 'shelf-art', arunika: 'floating-books' }[theme.id]}"`);
      expect(landing).toContain('<div class="num">3</div><div class="lbl">Total Eksemplar</div>');
      expect(landing).toContain('<div class="num">1</div><div class="lbl">Eksemplar Tersedia</div>');
      expect(catalog).toContain('1 dari 1 judul');
      expect(catalog).not.toContain('<option value="demo"');
      expect(catalog).not.toContain('Atur ulang');
      expect(await htmlAt('/katalog?kind=demo&q=absent')).toContain('0 dari 1 judul');
      expect(await htmlAt('/katalog?kind=demo', auth)).toContain(INSTALL_DEMO.title);
      const dashboard = await htmlAt('/', auth);
      expect(dashboard).toContain('<h1>Ringkasan</h1>');
      expect(dashboard).toContain('method="post" action="/logout"');
      // Rendering an upgraded/restored install must honor a stored valid ID
      // without saving a new one, even when the picker displays a fallback.
      const settings = await htmlAt('/pengaturan', auth);
      const picker = [...settings.matchAll(/name="theme" value="([^"]+)"( checked)? required/g)];
      expect(picker.map(([, id]) => id)).toEqual(['editorial', 'lontar', 'arunika']);
      expect(picker.filter(([, , checked]) => checked).map(([, id]) => id)).toEqual([theme.id]);
      for (const [path, title] of [['/anggota', 'Anggota'], ['/sirkulasi', 'Peminjaman'], ['/laporan', 'Laporan'], ['/pengaturan', 'Pengaturan &amp; Profil']]) {
        const denied = await request(path);
        expect(denied.status).toBe(302);
        expect(denied.headers.get('location')).toBe('/login');
        const staff = await htmlAt(path, auth);
        expect(staff).toContain(`<h1>${title}</h1>`);
        expect(staff).toContain('method="post" action="/logout"');
        if (path === '/laporan') {
          expect(staff).toContain('Kode anggota: <code>RHS-001</code> · Eksemplar #2');
          expect(staff).toContain('Kode anggota: <code>RHS-002</code> · Eksemplar #3');
        }
      }
      expect(await reopened.exportAll()).toEqual(data);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
