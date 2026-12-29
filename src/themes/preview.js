import { catalogView, publicCatalog } from '../catalog-ui.js';
import { landingPage } from '../landing-ui.js';
import { loginPage } from '../login-ui.js';
import { ephemeralTheme, THEMES } from './index.js';
import { validateThemePackage } from './package.js';

// MCP slice 2 (design v2.3 §6): preview renderer. A validated package renders
// the real landing/katalog/login surfaces through the same code paths as an
// installed theme, but ephemerally — nothing is stored or applied. Fixture
// mode uses only the sample data below (no production session or secret);
// the admin side-by-side passes the installation's real cfg/items instead.
// Draft storage and approval are slice 3; MCP transport is slice 4.

export const PREVIEW_SURFACES = Object.freeze(['landing', 'katalog', 'login']);
export const PREVIEW_MAX_BYTES = 512 * 1024;
// Deterministic bound for the katalog surface: same first page (title
// order) for active and candidate, true totals reported in the page, so
// a multi-thousand-title real catalog still previews under the byte cap
// instead of 422ing both frames (Dot PR#34 P2). Cap itself unchanged.
export const PREVIEW_CATALOG_LIMIT = 48;

const FIXTURE_BOOKS = [
  ['Laskar Pelangi', 'Andrea Hirata', 'Bentang Pustaka', 2005, '813'],
  ['Bumi Manusia', 'Pramoedya Ananta Toer', 'Hasta Mitra', 1980, '813'],
  ['Negeri 5 Menara', 'Ahmad Fuadi', 'Gramedia Pustaka Utama', 2009, '813'],
  ['Sapiens: Riwayat Singkat Umat Manusia', 'Yuval Noah Harari', 'KPG', 2017, '900'],
  ['Filosofi Teras', 'Henry Manampiring', 'Penerbit Buku Kompas', 2018, '100'],
  ['Atomic Habits', 'James Clear', 'Gramedia Pustaka Utama', 2019, '158'],
  ['Ensiklopedia Anak: Alam Semesta', 'Tim Redaksi', 'Erlangga', 2021, '500'],
  ['Kamus Besar Bahasa Indonesia', 'Badan Bahasa', 'Balai Pustaka', 2016, '499'],
];

export const PREVIEW_FIXTURE = Object.freeze({
  cfg: Object.freeze({
    installed: true, libraryName: 'Perpustakaan Contoh', profile: 'pemda',
    address: 'Jl. Merdeka No. 1', hours: 'Senin–Sabtu 08.00–16.00',
    phone: '(021) 555-0100', email: 'halo@perpustakaan-contoh.id',
    // Fixture-only key for public detail ids; never an installation secret.
    appSecret: 'perpusku-preview-fixture',
  }),
  profileLabel: 'Pemda / Dinas',
  memberCount: 128,
  items: Object.freeze(FIXTURE_BOOKS.map(([title, author, publisher, year, classification], i) => Object.freeze({
    record: Object.freeze({
      id: `fixture-${i + 1}`, title, author, publisher, year, classification,
      isbn: '', kind: 'book', copies: 3,
    }),
    active: Object.freeze([]), copies: 3, available: i % 4 === 3 ? 0 : 2,
  }))),
});

// Renders one surface for a package. Returns { ok:false, errors } for an
// invalid package (never half-renders), otherwise { ok:true, html, bytes }.
// `data` defaults to the fixture; the admin preview passes real cfg/items.
export function renderThemePreview(pkg, { surface = 'landing', mode = 'light', data = PREVIEW_FIXTURE } = {}) {
  if (!PREVIEW_SURFACES.includes(surface)) {
    return { ok: false, errors: [{ path: 'surface', code: 'enum', message: `surface must be one of ${PREVIEW_SURFACES.join(', ')}` }] };
  }
  if (mode !== 'light' && mode !== 'dark') {
    return { ok: false, errors: [{ path: 'mode', code: 'enum', message: 'mode must be light or dark' }] };
  }
  // A registered built-in package validates as built-in; identity check, so
  // a user package merely claiming a built-in id still hits reserved_id.
  const registered = THEMES.find(theme => theme.package === pkg);
  const { ok, errors } = validateThemePackage(pkg, { builtin: Boolean(registered) });
  if (!ok) return { ok: false, errors };
  // Exact registered package renders through its registry id so built-in
  // overrides are included, byte-identical to installed. A package merely
  // claiming a built-in id was rejected above (reserved_id); custom packages
  // stay ephemeral and can never carry raw CSS.
  const cfg = { ...data.cfg, theme: registered ? registered.id : ephemeralTheme(pkg) };
  let html;
  if (surface === 'landing') html = landingPage(cfg, data.profileLabel, data.items, data.memberCount);
  else if (surface === 'katalog') html = publicCatalog(cfg, catalogView(data.items, {}, false, cfg.appSecret, { previewLimit: PREVIEW_CATALOG_LIMIT }));
  else html = loginPage(cfg);
  // The requested preview mode wins over the browser's pk-theme preference:
  // pin the attribute and swap the shell script for a toggle-only variant
  // that neither reads nor writes localStorage, so previewing Terang/Gelap
  // never flips the admin's saved preference.
  html = html.replace('data-color-mode="light"', `data-color-mode="${mode}"`)
    .replace(/<script>try\{if\(localStorage\.getItem\('pk-theme'\).*?<\/script>/,
      `<script>function pkTheme(){const root=document.documentElement;root.dataset.colorMode=root.dataset.colorMode==='dark'?'light':'dark'}</script>`);
  const bytes = new TextEncoder().encode(html).length;
  if (bytes > PREVIEW_MAX_BYTES) {
    return { ok: false, errors: [{ path: 'preview', code: 'too_large', message: `preview is ${bytes} bytes, cap is ${PREVIEW_MAX_BYTES}` }] };
  }
  return { ok: true, html, bytes, surface, mode, themeId: pkg.id };
}

// All surfaces × modes for screenshot tooling; stops at the first failure so
// an invalid package yields errors, not a partial set.
export function renderThemePreviewSet(pkg, { data = PREVIEW_FIXTURE } = {}) {
  const renders = [];
  for (const surface of PREVIEW_SURFACES) {
    for (const mode of ['light', 'dark']) {
      const render = renderThemePreview(pkg, { surface, mode, data });
      if (!render.ok) return { ok: false, errors: render.errors, renders: [] };
      renders.push(render);
    }
  }
  return { ok: true, renders };
}
