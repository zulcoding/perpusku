import { expect, test } from 'bun:test';
import { THEMES } from '../src/themes/index.js';
import { PREVIEW_FIXTURE, PREVIEW_MAX_BYTES, renderThemePreview, renderThemePreviewSet } from '../src/themes/preview.js';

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

test('fixture preview renders all surfaces and modes for built-ins and a user package', () => {
  for (const pkg of [...THEMES.map(theme => theme.package), senja()]) {
    const set = renderThemePreviewSet(pkg);
    expect(set.ok).toBe(true);
    expect(set.renders).toHaveLength(6);
    for (const render of set.renders) {
      expect(render.bytes).toBeLessThanOrEqual(PREVIEW_MAX_BYTES);
      expect(render.html).toContain(`data-theme="${pkg.id}"`);
      expect(render.html).toContain(`data-color-mode="${render.mode}"`);
      // Token CSS is compiled from the package, scoped to its id.
      expect(render.html).toContain(`html[data-theme=${pkg.id}]`);
      expect(render.html).toContain(PREVIEW_FIXTURE.cfg.libraryName);
    }
    const landing = set.renders.find(r => r.surface === 'landing' && r.mode === 'light');
    expect(landing.html).toContain('Ensiklopedia Anak');
    const katalog = set.renders.find(r => r.surface === 'katalog' && r.mode === 'light');
    expect(katalog.html).toContain('catalog-search');
    expect(katalog.html).toContain('Laskar Pelangi');
    const login = set.renders.find(r => r.surface === 'login' && r.mode === 'light');
    expect(login.html).toContain('login-password');
  }
});

test('invalid package, surface, and mode never half-render', () => {
  const broken = senja();
  broken.tokens.light.brand = 'red; } body { display:none';
  const invalid = renderThemePreview(broken);
  expect(invalid.ok).toBe(false);
  expect(invalid.html).toBeUndefined();
  expect(renderThemePreview(senja(), { surface: 'admin' }).ok).toBe(false);
  expect(renderThemePreview(senja(), { mode: 'sepia' }).ok).toBe(false);
  expect(renderThemePreviewSet(broken).renders).toEqual([]);
});

test('real-data preview uses caller cfg/items and does not mutate them', () => {
  const cfg = { ...PREVIEW_FIXTURE.cfg, libraryName: 'Perpustakaan Nyata', theme: 'editorial', appSecret: 'real-secret-value' };
  const data = { cfg, profileLabel: 'Sekolah', memberCount: 7, items: PREVIEW_FIXTURE.items.slice(0, 2) };
  const render = renderThemePreview(senja(), { data });
  expect(render.ok).toBe(true);
  expect(render.html).toContain('Perpustakaan Nyata');
  expect(render.html).toContain('data-theme="senja-pustaka"');
  expect(render.html).not.toContain('real-secret-value');
  expect(cfg.theme).toBe('editorial');
});

test('admin side-by-side preview is guarded and renders real data without applying', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createApp } = await import('../src/app.js');
  const { FileStore } = await import('../src/store.js');
  const dir = await mkdtemp(join(tmpdir(), 'pk-preview-'));
  try {
    const store = new FileStore(dir);
    const app = createApp(store, {});
    const form = values => ({
      method: 'POST',
      headers: { 'x-pustakaku-client': '1', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(values),
    });
    await app.request('/install', form({
      libraryName: 'Perpustakaan Pratinjau', profile: 'school', adminName: 'Admin',
      username: 'admin', password: 'password123', password2: 'password123',
    }));
    // Unauthenticated: both the page and the render frame redirect to login.
    expect((await app.request('/pengaturan/pratinjau-tema')).headers.get('location')).toBe('/login');
    expect((await app.request('/pengaturan/pratinjau-tema/render?theme=lontar')).headers.get('location')).toBe('/login');
    const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    const auth = { headers: { cookie } };
    const page = await app.request('/pengaturan/pratinjau-tema?theme=lontar&surface=katalog', auth);
    expect(page.status).toBe(200);
    const pageHtml = await page.text();
    expect(pageHtml).toContain('Aktif: Editorial Klasik');
    expect(pageHtml).toContain('Calon: Lontar');
    expect(pageHtml).toContain('/pengaturan/pratinjau-tema/render?theme=lontar&surface=katalog&mode=light');
    expect(pageHtml).toContain('>Terang</a>');
    expect(pageHtml).toContain('mode=dark">Gelap</a>');
    expect(pageHtml).toContain('Keluar dari semua perangkat');
    const render = await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&surface=landing', auth);
    expect(render.status).toBe(200);
    expect(render.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    const renderHtml = await render.text();
    expect(renderHtml).toContain('data-theme="lontar"');
    expect(renderHtml).toContain('Perpustakaan Pratinjau');
    const dark = await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&surface=landing&mode=dark', auth);
    expect(await dark.text()).toContain('data-color-mode="dark"');
    expect((await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&mode=sepia', auth)).status).toBe(422);
    expect((await app.request('/pengaturan/pratinjau-tema/render?theme=bukan-tema', auth)).status).toBe(400);
    expect((await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&surface=admin', auth)).status).toBe(422);
    // Revision-mismatch redirect preserves mode (Astra #73 P2): Gelap must
    // not silently become Terang, and an invalid mode must still reach
    // validation (422) after the redirect instead of bypassing it.
    const snapshot = store.circulationSnapshot.bind(store);
    store.circulationSnapshot = async () => ({ ...(await snapshot()), revision: 'stale-revision' });
    let staleDarkLocation; let staleInvalidLocation;
    try {
      const staleDark = await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&surface=katalog&mode=dark', auth);
      expect(staleDark.status).toBe(302);
      staleDarkLocation = staleDark.headers.get('location');
      expect(staleDarkLocation).toBe('/pengaturan/pratinjau-tema/render?theme=lontar&surface=katalog&mode=dark');
      const staleActive = await app.request('/pengaturan/pratinjau-tema/render?active=1&surface=login&mode=dark', auth);
      expect(staleActive.headers.get('location')).toBe('/pengaturan/pratinjau-tema/render?active=1&surface=login&mode=dark');
      const staleInvalid = await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&surface=landing&mode=sepia', auth);
      staleInvalidLocation = staleInvalid.headers.get('location');
      expect(staleInvalidLocation).toBe('/pengaturan/pratinjau-tema/render?theme=lontar&surface=landing&mode=sepia');
      const staleDefault = await app.request('/pengaturan/pratinjau-tema/render?theme=lontar&surface=landing', auth);
      expect(staleDefault.headers.get('location')).toBe('/pengaturan/pratinjau-tema/render?theme=lontar&surface=landing&mode=light');
    } finally {
      store.circulationSnapshot = snapshot;
    }
    const followedDark = await app.request(staleDarkLocation, auth);
    expect(followedDark.status).toBe(200);
    expect(await followedDark.text()).toContain('data-color-mode="dark"');
    expect((await app.request(staleInvalidLocation, auth)).status).toBe(422);
    // Preview never applies: active theme is still the installed default.
    expect((await store.getConfig()).theme).toBe('editorial');
    const pengaturan = await (await app.request('/pengaturan', auth)).text();
    expect(pengaturan).toContain('/pengaturan/pratinjau-tema');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('user package claiming a built-in id is still rejected', () => {
  const impostor = { ...senja(), id: 'lontar' };
  const render = renderThemePreview(impostor);
  expect(render.ok).toBe(false);
  expect(render.errors.map(e => e.code)).toContain('reserved_id');
});

test('restored config theme object can never become a theme (Mia PR#34 P1)', async () => {
  const { resolveTheme, DEFAULT_THEME } = await import('../src/themes/index.js');
  const { shell } = await import('../src/ui.js');
  const { validateBackup } = await import('../src/store.js');
  const payload = { id: 'x"><script>alert(1)</script>', themeColor: 'red"><script>alert(2)</script>', layout: 'topbar', overrides: '</style><script>alert(3)</script>', package: senja() };
  expect(resolveTheme(payload)).toBe(DEFAULT_THEME);
  expect(resolveTheme('tidak-ada')).toBe(DEFAULT_THEME);
  expect(resolveTheme(undefined)).toBe(DEFAULT_THEME);
  const html = shell('Uji', '<main>isi</main>', payload);
  expect(html).not.toContain('<script>alert');
  expect(html).toContain(`data-theme="${DEFAULT_THEME.id}"`);
  const backup = {
    config: { installed: true, libraryName: 'Perpus', profile: 'school', appSecret: 'x'.repeat(32), theme: payload },
    admins: [{ id: 'a1', username: 'admin', passwordHash: `scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}` }],
    records: [], members: [], loans: [],
  };
  expect(() => validateBackup(backup)).toThrow('invalid backup config field');
  backup.config.theme = 'lontar';
  expect(validateBackup(backup)).toBe(backup);
});

test('katalog preview bounds a multi-thousand-title catalog under the byte cap (Dot PR#34 P2)', () => {
  const items = Array.from({ length: 2000 }, (_, i) => ({
    record: {
      id: `big-${i}`, title: `Judul ${String(i).padStart(4, '0')}`, author: `Pengarang ${i}`,
      publisher: 'Penerbit Contoh', year: 2020, classification: `${100 + (i % 800)}`,
      isbn: '', kind: 'book', copies: 2,
    },
    active: [], copies: 2, available: 2,
  }));
  const data = { cfg: { ...PREVIEW_FIXTURE.cfg, libraryName: 'Perpustakaan Besar' }, profileLabel: 'Pemda / Dinas', memberCount: 500, items };
  const render = renderThemePreview(senja(), { surface: 'katalog', data });
  expect(render.ok).toBe(true);
  expect(render.bytes).toBeLessThanOrEqual(PREVIEW_MAX_BYTES);
  expect(render.html).toContain('Pratinjau menampilkan 48 dari 2.000 judul (total katalog 2.000)');
  expect(render.html).toContain('Judul 0000');
  expect(render.html).not.toContain('Judul 1999');
  // Same deterministic first page for a different theme.
  const other = renderThemePreview(THEMES[0].package, { surface: 'katalog', data });
  expect(other.ok).toBe(true);
  expect(other.html).toContain('Judul 0000');
  expect(other.html).not.toContain('Judul 1999');
});

test('built-in preview CSS bundle is byte-identical to installed, mode pinned (issue #59)', async () => {
  const { cssForResolvedTheme } = await import('../src/ui-css.js');
  for (const theme of THEMES) {
    for (const mode of ['light', 'dark']) {
      const render = renderThemePreview(theme.package, { mode });
      expect(render.ok).toBe(true);
      const style = render.html.match(/<style>([\s\S]*?)<\/style>/)[1];
      expect(style).toBe(cssForResolvedTheme(theme));
      expect(render.html).toContain(`data-color-mode="${mode}"`);
      // Preview must not read/write the saved pk-theme preference.
      expect(render.html).not.toContain("localStorage.getItem('pk-theme')");
      expect(render.html).not.toContain("localStorage.setItem('pk-theme'");
      expect(render.html).toContain('function pkTheme()');
    }
  }
  const custom = renderThemePreview(senja(), { mode: 'dark' });
  expect(custom.html).toContain('data-color-mode="dark"');
  expect(custom.html).not.toContain('pk-theme');
});
