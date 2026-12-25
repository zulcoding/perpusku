import { expect, test } from 'bun:test';
import { activeCustomPackage, applyBuiltin, applyDraft, packageDigest, proposeDraft, rollbackRevision, sanitizeDrafts, MAX_THEME_DRAFTS } from '../src/themes/drafts.js';
import { themeForConfig } from '../src/themes/index.js';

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

test('propose pins digest, dedupes, caps, and rejects invalid packages', () => {
  const cfg = { theme: 'editorial' };
  const bad = senja(); bad.css = 'body{display:none}';
  expect(proposeDraft(cfg, bad, { by: 'admin' }).ok).toBe(false);
  const first = proposeDraft(cfg, senja(), { by: 'admin', id: 'd1' });
  expect(first.ok).toBe(true);
  expect(first.draft.digest).toBe(packageDigest(senja()));
  const withDraft = { ...cfg, ...first.fields };
  const dupe = proposeDraft(withDraft, senja(), { by: 'admin', id: 'd2' });
  expect(dupe.duplicate).toBe(true);
  expect(dupe.fields).toBeNull();
  let full = { theme: 'editorial', themeDrafts: [] };
  for (let i = 0; i < MAX_THEME_DRAFTS; i++) {
    const pkg = senja(); pkg.id = `senja-${i}`; pkg.name = `Senja ${i}`;
    full = { ...full, ...proposeDraft(full, pkg, { by: 'admin', id: `d${i}` }).fields };
  }
  const over = senja(); over.id = 'senja-lebih';
  expect(proposeDraft(full, over, { by: 'admin' }).errors[0].code).toBe('too_many');
});

test('apply is CAS-bound to revision + digest; rollback and builtin share the ledger', () => {
  let cfg = { theme: 'editorial' };
  cfg = { ...cfg, ...proposeDraft(cfg, senja(), { by: 'admin', id: 'd1' }).fields };
  const digest = packageDigest(senja());
  expect(applyDraft(cfg, { draftId: 'd1', digest, expectedRevision: 7, by: 'admin' }).code).toBe('STALE_REVISION');
  expect(applyDraft(cfg, { draftId: 'd1', digest: 'f'.repeat(64), expectedRevision: 0, by: 'admin' }).code).toBe('DRAFT_NOT_FOUND');
  const applied = applyDraft(cfg, { draftId: 'd1', digest, expectedRevision: 0, by: 'admin' });
  expect(applied.ok).toBe(true);
  cfg = { ...cfg, ...applied.fields };
  expect(cfg.theme).toBe('senja-pustaka');
  expect(cfg.themeRevision).toBe(1);
  expect(themeForConfig(cfg).id).toBe('senja-pustaka');
  // A second approval from the same stale page cannot apply again.
  expect(applyDraft(cfg, { draftId: 'd1', digest, expectedRevision: 0, by: 'admin' }).code).toBe('STALE_REVISION');
  cfg = { ...cfg, ...applyBuiltin(cfg, 'lontar', { by: 'admin' }).fields };
  expect(cfg.theme).toBe('lontar');
  expect(cfg.activeThemePackage).toBeNull();
  expect(cfg.themeRevision).toBe(2);
  const rolled = rollbackRevision(cfg, { revision: 1, expectedRevision: 2, by: 'admin' });
  expect(rolled.ok).toBe(true);
  cfg = { ...cfg, ...rolled.fields };
  expect(cfg.theme).toBe('senja-pustaka');
  expect(cfg.themeRevision).toBe(3);
  expect(cfg.themeRevisions.map(r => r.action)).toEqual(['apply', 'apply-builtin', 'rollback']);
});

test('tampered stored theme state never renders or applies', () => {
  const pkg = senja();
  const cfg = {
    theme: 'senja-pustaka',
    activeThemePackage: { ...pkg, name: 'x"><script>alert(1)</script>' },
    activeThemeDigest: packageDigest(pkg),
    themeDrafts: [{ id: 'evil', digest: packageDigest(pkg), package: { ...pkg, css: '</style><script>alert(2)</script>' }, by: 'x', at: '2026-12-25', rendererVersion: 1 }],
  };
  expect(activeCustomPackage(cfg)).toBeNull();
  expect(themeForConfig(cfg).id).toBe('editorial');
  expect(sanitizeDrafts(cfg)).toEqual([]);
  expect(applyDraft(cfg, { draftId: 'evil', digest: packageDigest(pkg), expectedRevision: 0, by: 'admin' }).code).toBe('DRAFT_NOT_FOUND');
});

test('admin draft flow: propose, preview, apply, builtin, rollback through routes', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createApp } = await import('../src/app.js');
  const { FileStore } = await import('../src/store.js');
  const dir = await mkdtemp(join(tmpdir(), 'pk-drafts-'));
  try {
    const store = new FileStore(dir);
    const app = createApp(store, {});
    const form = (values, cookie) => ({
      method: 'POST',
      headers: { 'x-pustakaku-client': '1', 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(values),
    });
    await app.request('/install', form({
      libraryName: 'Perpustakaan Draf', profile: 'school', adminName: 'Admin',
      username: 'admin', password: 'password123', password2: 'password123',
    }));
    // Unauthenticated propose never reaches the store.
    expect((await app.request('/pengaturan/tema/draf', form({ package: JSON.stringify(senja()) }))).headers.get('location')).toBe('/login');
    const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    const auth = { headers: { cookie } };
    const invalid = senja(); invalid.css = 'x{}';
    expect((await app.request('/pengaturan/tema/draf', form({ package: JSON.stringify(invalid) }, cookie))).status).toBe(422);
    expect((await app.request('/pengaturan/tema/draf', form({ package: 'bukan json' }, cookie))).status).toBe(400);
    expect((await app.request('/pengaturan/tema/draf', form({ package: JSON.stringify(senja()) }, cookie))).status).toBe(302);
    // Propose alone does not change the public theme.
    expect(await (await app.request('/')).text()).toContain('data-theme="editorial"');
    const pengaturan = await (await app.request('/pengaturan', auth)).text();
    expect(pengaturan).toContain('Senja Pustaka');
    expect(pengaturan).toContain('Draf Tema (MCP)');
    const draft = sanitizeDrafts(await store.getConfig())[0];
    const preview = await app.request(`/pengaturan/pratinjau-tema/render?draft=${draft.id}&surface=landing`, auth);
    expect(preview.status).toBe(200);
    expect(await preview.text()).toContain('data-theme="senja-pustaka"');
    const stale = await app.request('/pengaturan/tema/draf/terapkan', form({ draftId: draft.id, digest: draft.digest, expectedRevision: '9' }, cookie));
    expect(stale.status).toBe(409);
    const applied = await app.request('/pengaturan/tema/draf/terapkan', form({ draftId: draft.id, digest: draft.digest, expectedRevision: '0' }, cookie));
    expect(applied.status).toBe(302);
    expect(await (await app.request('/')).text()).toContain('data-theme="senja-pustaka"');
    expect(await (await app.request('/login')).text()).toContain('data-theme="senja-pustaka"');
    // Built-in picker clears the custom package and ledgers revision 2.
    expect((await app.request('/pengaturan/tema', form({ theme: 'lontar' }, cookie))).status).toBe(302);
    expect(await (await app.request('/')).text()).toContain('data-theme="lontar"');
    // Rollback to revision 1 restores the custom theme as revision 3.
    expect((await app.request('/pengaturan/tema/rollback', form({ revision: '1', expectedRevision: '2' }, cookie))).status).toBe(302);
    expect(await (await app.request('/')).text()).toContain('data-theme="senja-pustaka"');
    const config = await store.getConfig();
    expect(config.themeRevision).toBe(3);
    expect(config.themeRevisions).toHaveLength(3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('concurrent approvals: exactly one wins, ledger intact; concurrent proposes lose nothing (Dot PR#35 P1)', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { FileStore } = await import('../src/store.js');
  const dir = await mkdtemp(join(tmpdir(), 'pk-cas-'));
  try {
    const store = new FileStore(dir);
    await store.install(
      { installed: true, theme: 'editorial', libraryName: 'Perpus CAS', profile: 'school', appSecret: 'x'.repeat(32), sessionEpoch: 'epoch-1' },
      'admin', `scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}`, { title: 'Demo', author: 'Demo', kind: 'demo' },
    );
    const fence = { gen: 0, sessionEpoch: 'epoch-1' };
    const pkgA = senja();
    const pkgB = senja(); pkgB.id = 'senja-dua'; pkgB.name = 'Senja Dua';
    // Barrier-synchronized concurrent proposes: both drafts survive.
    const [pa, pb] = await Promise.all([
      store.transitionConfig(cfg => proposeDraft(cfg, pkgA, { by: 'admin', id: 'da' }), fence, 'school'),
      store.transitionConfig(cfg => proposeDraft(cfg, pkgB, { by: 'admin', id: 'db' }), fence, 'school'),
    ]);
    expect(pa.ok && pb.ok).toBe(true);
    expect(sanitizeDrafts(await store.getConfig()).map(d => d.id).sort()).toEqual(['da', 'db']);
    // Two approvals of different drafts at the same expectedRevision:
    // exactly one applies, the other gets STALE_REVISION, one ledger entry.
    const results = await Promise.all([
      store.transitionConfig(cfg => applyDraft(cfg, { draftId: 'da', digest: pa.draft.digest, expectedRevision: 0, by: 'admin' }), fence, 'school'),
      store.transitionConfig(cfg => applyDraft(cfg, { draftId: 'db', digest: pb.draft.digest, expectedRevision: 0, by: 'admin' }), fence, 'school'),
    ]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.filter(r => r.code === 'STALE_REVISION')).toHaveLength(1);
    const config = await store.getConfig();
    expect(config.themeRevision).toBe(1);
    expect(config.themeRevisions).toHaveLength(1);
    expect(config.theme).toBe(config.themeRevisions[0].themeId);
    expect(themeForConfig(config).id).toBe(config.theme);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('malformed restored revision metadata is dropped, settings never crash (Dot PR#35 P2)', async () => {
  const { sanitizeRevisions } = await import('../src/themes/drafts.js');
  const malformed = {
    themeRevisions: [
      { revision: 1, themeId: 'lontar', package: null, digest: { evil: true }, by: 'x', at: '2026-12-25', action: 'apply-builtin' },
      { revision: 2, themeId: 'bukan-tema', package: null, digest: null, by: 'x', at: '2026-12-25', action: 'apply-builtin' },
      { revision: 3, themeId: 'lontar', package: null, digest: null, by: 'x', at: '2026-12-25', action: 'rm -rf' },
      { revision: 4, themeId: 'senja-pustaka', package: senja(), digest: 42, by: 'x', at: '2026-12-25', action: 'apply' },
      { revision: 5, themeId: 'arunika', package: null, digest: null, by: 'admin', at: '2026-12-25', action: 'apply-builtin' },
    ],
  };
  expect(sanitizeRevisions(malformed).map(r => r.revision)).toEqual([5]);
  expect(rollbackRevision({ ...malformed, themeRevision: 5 }, { revision: 1, expectedRevision: 5, by: 'admin' }).code).toBe('REVISION_NOT_FOUND');
});
