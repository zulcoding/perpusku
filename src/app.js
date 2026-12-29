import { bodyLimit } from 'hono/body-limit';
import { groupItems, hasItemCodes } from './item-import.js';
import { importPanel, importReport, templateCsv } from './import-ui.js';
import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { circulationRevision, hashPw, verifyPw, makeStore, PROFILES, recordEditVersion } from './store.js';
import { parseImport, normalizeBook, SAMPLE_BOOKS, IMPORT_LIMIT_BYTES, IMPORT_CHUNK_SIZE } from './book-import.js';
import { COPY_STATUSES, copiesOf, isActive, LOAN_DAYS } from './circulation.js';
import { INSTALL_DEMO, isDemoRecord } from './demo-record.js';
import { registerBackupRoutes } from './backup-routes.js';
import { registerCirculationRoutes } from './circulation-routes.js';
import { addBookPanel, bookDetail, bookEditView, catalogSnapshot, catalogView, publicCatalog, publicIdFor, publicItems } from './catalog-ui.js';
import { ddcClassOf } from './ddc-ui.js';
import { landingPage } from './landing-ui.js';
import { loginError, loginPage } from './login-ui.js';
import { DEFAULT_THEME, resolveTheme, THEMES, withConfigTheme } from './themes/index.js';
import { applyBuiltin, applyDraft, deleteDraft, proposeDraft, rollbackRevision, sanitizeDrafts, sanitizeRevisions, themeRevisionOf } from './themes/drafts.js';
import { createToken, revokeToken, sanitizeTokens } from './mcp/tokens.js';
import { PREVIEW_SURFACES, renderThemePreview } from './themes/preview.js';
import { dashboardView, reportsView } from './staff-ui.js';
import { copyLabelsView, memberCardsView } from './print-ui.js';
import { esc, icon, initials, shell, staffLayout, themeButton } from './ui.js';

const PROFILE_LOCKED = 'Jenis perpustakaan terkunci. Gunakan Reset Jenis Perpustakaan di Pengaturan untuk mengubahnya.';
const STALE_CONFIG = 'Sesi atau pengaturan telah berubah. Muat ulang halaman dan coba lagi.';
const PROFILE_LABEL = { pemda: 'Pemda / Dinas', school: 'Sekolah', small: 'Kecil / Desa' };
const PROFILE_DESC = {
  pemda: 'Untuk perpustakaan daerah, dinas, dan umum. Anggota: ASN, mahasiswa, masyarakat umum.',
  school: 'Untuk SD, SMP, SMA/SMK. Anggota: siswa, guru, tata usaha. Kategori buku pelajaran.',
  small: 'Untuk perpustakaan desa, kelurahan, dan komunitas. Anggota: warga, anak, remaja, PKK.'
};
const PROFILE_TAGS = {
  pemda: ['Koleksi umum', 'Rekap sirkulasi', 'Kartu anggota'],
  school: ['Buku pelajaran', 'Kartu siswa', 'Label eksemplar'],
  small: ['Koleksi ringan', 'Dongeng & keterampilan', 'Mudah dirawat']
};

const layout = (cfg, user, active, title, subtitle, content) => staffLayout(cfg, user, active, title, subtitle, content, PROFILE_LABEL[cfg.profile], PROFILE_LOCKED);
const profileCards = selected => `<div class="profilecards">${PROFILES.map(p => `<label class="profile-option"><input type="radio" name="profile" value="${p}"${p === selected ? ' checked' : ''}><span><strong>${PROFILE_LABEL[p]}</strong><p>${PROFILE_DESC[p]}</p><span class="chips" style="margin-top:9px">${PROFILE_TAGS[p].map(t => `<span class="badge">${t}</span>`).join('')}</span></span></label>`).join('')}</div>`;

const themePicker = cfg => `<form class="card theme-picker" method="post" action="/pengaturan/tema"><fieldset><legend>Tema Tampilan</legend><p class="hint">Tema berlaku untuk seluruh instalasi. Data perpustakaan tidak berubah.</p>${THEMES.map(theme => `<label class="profile-option"><input type="radio" name="theme" value="${theme.id}"${theme === resolveTheme(cfg.theme) ? ' checked' : ''} required><span><strong>${theme.name}</strong><span class="hint theme-description">${theme.description}</span></span></label>`).join('')}</fieldset><button class="primary">Simpan Tema</button> <a class="btn ghost" href="/pengaturan/pratinjau-tema">Pratinjau Tema</a></form>`;

// Slice 3 draft approval panel: paste-JSON propose (proves the MCP flow
// before transport), immutable drafts pinned by digest, apply/rollback
// bound to the theme revision shown here (CAS in drafts.js).
const themeDraftsPanel = cfg => {
  const revision = themeRevisionOf(cfg);
  const drafts = sanitizeDrafts(cfg);
  const revisions = sanitizeRevisions(cfg).slice().reverse();
  const draftRows = drafts.map(d => `<div class="switch-row"><span><strong>${esc(d.package.name)}</strong><small>${esc(d.package.id)} · digest ${esc(d.digest.slice(0, 12))}… · oleh ${esc(d.by)} · ${esc(d.at.slice(0, 10))}</small></span><span class="action-row"><a class="btn ghost" href="/pengaturan/pratinjau-tema?draft=${encodeURIComponent(d.id)}">Pratinjau</a><form method="post" action="/pengaturan/tema/draf/terapkan"><input type="hidden" name="draftId" value="${esc(d.id)}"><input type="hidden" name="digest" value="${esc(d.digest)}"><input type="hidden" name="expectedRevision" value="${revision}"><button class="primary">Terapkan</button></form><form method="post" action="/pengaturan/tema/draf/hapus"><input type="hidden" name="draftId" value="${esc(d.id)}"><button class="ghost">Hapus</button></form></span></div>`).join('');
  const revisionRows = revisions.map(r => `<div class="switch-row"><span><strong>Revisi ${r.revision}: ${esc(r.themeId)}</strong><small>${esc(r.action)} · oleh ${esc(r.by)} · ${esc(r.at.slice(0, 10))}${r.digest ? ` · digest ${esc(r.digest.slice(0, 12))}…` : ''}</small></span>${r.revision === revision ? '<span class="badge">Aktif</span>' : `<form method="post" action="/pengaturan/tema/rollback"><input type="hidden" name="revision" value="${r.revision}"><input type="hidden" name="expectedRevision" value="${revision}"><button class="ghost">Kembali ke revisi ini</button></form>`}</div>`).join('');
  return `<div class="card" style="margin-top:18px"><div class="section-head"><h3>Draf Tema (MCP)</h3></div><p class="hint">Tempel paket tema <span class="mono">perpusku-theme/1</span> dari model/AI. Draf tidak mengubah tampilan sampai admin menerapkannya. Revisi tema saat ini: ${revision}.</p><form method="post" action="/pengaturan/tema/draf"><div class="field"><label for="themePackage">Paket tema (JSON)</label><textarea id="themePackage" name="package" rows="6" required maxlength="70000" placeholder='{"schema":"perpusku-theme/1",...}'></textarea></div><button class="primary">Simpan sebagai Draf</button></form>${drafts.length ? `<div style="margin-top:18px">${draftRows}</div>` : '<p class="hint" style="margin-top:12px">Belum ada draf tema.</p>'}${revisions.length ? `<div style="margin-top:18px"><p class="hint">Riwayat revisi tema</p>${revisionRows}</div>` : ''}</div>`;
};

// Slice 4 pairing tokens: plaintext shown once at creation, only the hash
// is stored. Default scope theme:read + theme:propose; no apply scope
// exists. Revocation is immediate (checked on every MCP call).
const mcpTokensPanel = cfg => {
  const tokens = sanitizeTokens(cfg);
  const rows = tokens.map(t => `<div class="switch-row"><span><strong>${esc(t.label)}</strong><small>${esc(t.scopes.join(' + '))} · dibuat ${esc(t.createdAt.slice(0, 10))} · kedaluwarsa ${esc(t.expiresAt.slice(0, 10))}${t.lastUsedAt ? ` · terakhir dipakai ${esc(t.lastUsedAt.slice(0, 10))}` : ''}${t.revokedAt ? ' · DICABUT' : ''}</small></span>${t.revokedAt ? '<span class="badge warn">Dicabut</span>' : `<span class="action-row"><form method="post" action="/pengaturan/mcp/token/cabut"><input type="hidden" name="tokenId" value="${esc(t.id)}"><button class="ghost">Cabut</button></form></span>`}</div>`).join('');
  return `<div class="card" style="margin-top:18px"><div class="section-head"><h3>Token MCP</h3></div><p class="hint">Token pasangan untuk model AI lewat MCP stdio: model bisa membaca konteks desain, memvalidasi, pratinjau, dan mengusulkan draf tema. Model tidak bisa menerapkan tema — persetujuan tetap di panel Draf Tema. Token hanya ditampilkan sekali saat dibuat. MCP stdio memerlukan backend MariaDB (DATABASE_URL); instalasi FileStore tidak didukung untuk MCP.</p><form method="post" action="/pengaturan/mcp/token"><div class="field"><label for="mcpLabel">Label</label><input id="mcpLabel" name="label" maxlength="80" placeholder="mis. Claude di laptop admin"></div><div class="form-grid"><div class="field"><label for="mcpScope">Izin</label><select id="mcpScope" name="scope"><option value="propose" selected>Tema: baca + usulkan draf</option><option value="read">Tema: baca saja</option><option value="catalog">Katalog + laporan (baca)</option><option value="full">Tema + katalog + laporan</option><option value="circulation">Sirkulasi (pinjam/kembali)</option></select></div><div class="field"><label for="mcpTtl">Berlaku</label><select id="mcpTtl" name="ttlDays"><option value="1">1 hari</option><option value="7">7 hari</option><option value="30" selected>30 hari</option><option value="90">90 hari</option></select></div></div><button class="primary">Buat Token MCP</button></form>${tokens.length ? `<div style="margin-top:18px">${rows}</div>` : '<p class="hint" style="margin-top:12px">Belum ada token MCP.</p>'}</div>`;
};

function trustedPost(c, publicOrigin) {
  const site = c.req.header('sec-fetch-site');
  if (site !== undefined && site !== 'same-origin') return false;
  const origin = c.req.header('origin');
  if (origin !== undefined) return origin === (publicOrigin || new URL(c.req.url).origin);
  // A plain browser form cannot set a custom header. A cross-origin script
  // would need a successful CORS preflight, which this app does not grant.
  return site === 'same-origin' || c.req.header('x-pustakaku-client') === '1';
}

export function createApp(store = makeStore(), env = process.env) {
  const app = new Hono();
  const publicOrigin = env.PUBLIC_ORIGIN;
  const production = env.NODE_ENV === 'production';
  const sessionCookie = c => ({ path: '/', httpOnly: true, sameSite: 'Lax', secure: new URL(publicOrigin || c.req.url).protocol === 'https:' });
  if (publicOrigin !== undefined && (!/^https?:\/\//.test(publicOrigin) || new URL(publicOrigin).origin !== publicOrigin)) {
    throw new Error('PUBLIC_ORIGIN must be an exact HTTP(S) origin without a trailing slash');
  }
  app.onError((e, c) => c.json({ ok: false, error: 'storage error' }, 500));
  // Register before all routes, including login/install and circulation.
  // SameSite=Lax cookies still accompany same-site, cross-origin form posts.
  app.use('*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    c.header('X-Frame-Options', 'SAMEORIGIN');
    c.header('Cache-Control', 'no-store');
    if (c.req.method === 'POST' && !trustedPost(c, publicOrigin)) {
      return c.text('Forbidden', 403, { 'Cache-Control': 'no-store' });
    }
    await next();
  });
  if (production) {
    const limit = maxSize => bodyLimit({ maxSize, onError: c => c.text('Berkas atau formulir terlalu besar.', 413) });
    const normal = limit(2 * 1024 * 1024);
    const upload = limit(IMPORT_LIMIT_BYTES + 65536);
    app.use('*', (c, next) => {
      // Recovery routes have a separate streaming limit after the staff guard.
      if (c.req.method !== 'POST' || c.req.path.startsWith('/cadangan/') || c.req.path === '/api/restore') return next();
      return (c.req.path === '/api/books/import' ? upload : normal)(c, next);
    });
  }
  const sign = (secret, v) => createHmac('sha256', secret).update(v).digest('hex');
  const matchesSignature = (sig, expect) => typeof sig === 'string' && /^[a-f0-9]{64}$/.test(sig) && timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
  // A hosted session lasts at most one working day, including when a
  // browser restores tabs after a restart. Local demos keep legacy cookies.
  const sessionSeconds = 12 * 60 * 60;
  const signSession = (cfg, user, expiry) => {
    if (production) return sign(cfg.appSecret, JSON.stringify(['staff-v2', cfg.sessionEpoch, user, expiry]));
    return sign(cfg.appSecret, cfg.sessionEpoch === undefined ? user : JSON.stringify(['staff-session', cfg.sessionEpoch, user]));
  };
  function userForConfig(c, cfg) {
    if (!cfg.installed) return null;
    const parts = (getCookie(c, 'session') || '').split('.');
    const [enc, sig, expiry] = parts;
    if (parts.length !== (production ? 3 : 2) || !/^[A-Za-z0-9_-]+$/.test(enc)) return null;
    if (production && !(Number(expiry) > Date.now())) return null;
    const user = Buffer.from(enc, 'base64url').toString();
    return matchesSignature(sig, signSession(cfg, user, expiry)) ? user : null;
  }
  async function sessionUser(c) { return userForConfig(c, await store.getConfig()); }
  async function sessionSnapshot(c) {
    const { config, gen } = await store.getConfigSnapshot();
    return { cfg: withConfigTheme(config), user: userForConfig(c, config), fence: { gen, sessionEpoch: config.sessionEpoch } };
  }
  async function guard(c) {
    const g = await sessionSnapshot(c);
    if (!g.cfg.installed) return { redirect: c.redirect('/install') };
    if (!g.user) return { redirect: c.redirect('/login') };
    return g;
  }
  registerCirculationRoutes(app, { store, guard, layout, sign, matchesSignature });
  app.get('/health', async c => {
    const installed = production && store.installationStatus ? await store.installationStatus() : !!(await store.getConfig()).installed;
    if (production && !installed && !env.BOOTSTRAP_SECRET) return c.json({ ok: false }, 503);
    return c.json({ ok: true, installed, runtime: typeof Bun !== 'undefined' ? 'bun' : 'node' });
  });
  app.use('/install', async (c, next) => {
    if (production && !env.BOOTSTRAP_SECRET && !(await store.getConfig()).installed)
      return c.text('Instalasi dinonaktifkan. Periksa database dan konfigurasi layanan.', 503);
    return next();
  });
  app.get('/install', async c => {
    const cfg = await store.getConfig();
    if (cfg.installed) return c.html(shell('Sudah terpasang', `<div class="install-page"><div class="card" style="max-width:520px;text-align:center"><span class="logo-mark" style="margin:auto">${icon('library')}</span><h1>Sudah terpasang</h1><p class="text2">Installer terkunci untuk melindungi data perpustakaan.</p><a class="btn primary" href="/login">Masuk ke PustakaKu ${icon('arrow')}</a></div></div>`, cfg.theme), 403);
    return c.html(shell('Pasang Perpustakaan', `<div class="install-page"><div class="installer">
      <aside class="install-aside"><div><div class="logo"><span class="logo-mark">${icon('library')}</span><span class="brand">PustakaKu<small>Sistem Perpustakaan</small></span></div><h1>Selamat datang di PustakaKu</h1><p>Panduan cepat untuk menyiapkan perpustakaan Anda. Cukup 3 langkah, langsung bisa digunakan untuk peminjaman, katalog, dan laporan.</p><div class="benefits">
      <div class="benefit"><span class="icon-box">${icon('scan')}</span><span><strong>Sirkulasi cepat</strong><small>Pindai barcode, selesai dalam hitungan detik.</small></span></div><div class="benefit"><span class="icon-box">${icon('users')}</span><span><strong>Mudah untuk semua staf</strong><small>Tombol besar, bahasa sederhana, tanpa istilah teknis.</small></span></div><div class="benefit"><span class="icon-box">${icon('report')}</span><span><strong>Laporan otomatis</strong><small>Ringkasan transaksi yang siap dicetak.</small></span></div></div></div></aside>
      <section class="install-main"><div class="install-title"><div><p class="eyebrow">Instalasi Pertama</p><h2 id="installTitle">Data Perpustakaan</h2></div>${themeButton}</div>
      <div class="steps"><span class="step-wrap"><b class="step-dot on" id="dot1">1</b><span>Perpustakaan</span></span><i class="step-line" id="line1"></i><span class="step-wrap"><b class="step-dot" id="dot2">2</b><span>Jenis Perpustakaan</span></span><i class="step-line" id="line2"></i><span class="step-wrap"><b class="step-dot" id="dot3">3</b><span>Akun Admin</span></span></div>
      <form method="post" action="/install" id="installForm">
        <section data-step="1"><div class="field"><label>Nama Perpustakaan <span class="required">*</span></label><input name="libraryName" required maxlength="160" placeholder="Perpustakaan Umum Daerah Kota Bandung"><p class="hint">Nama ini akan tampil di kop laporan dan layar utama.</p></div><div class="form-grid"><div class="field"><label>Alamat</label><input name="address" maxlength="240" placeholder="Jl. Kawaluyaan No. 12, Bandung"></div><div class="field"><label>Jam Operasional</label><input name="hours" maxlength="120" placeholder="Senin–Jumat 08.00–16.00"></div><div class="field"><label>Nomor Telepon</label><input name="phone" maxlength="60" placeholder="(022) 750-1234"></div><div class="field"><label>Email Perpustakaan</label><input name="email" type="email" maxlength="160" placeholder="perpusda@example.org"></div></div></section>
        <section data-step="2" hidden><p class="text2" style="font-size:12px;line-height:1.6;margin-top:0">Pilih jenis perpustakaan. Jenis ini terkunci setelah pemasangan. Admin hanya dapat mengubahnya lewat Reset Jenis Perpustakaan di Pengaturan dengan kata sandi dan konfirmasi.</p>${profileCards('pemda')}</section>
        <section data-step="3" hidden><p class="text2" style="font-size:12px;margin-top:0">Buat akun admin untuk masuk dan mengelola data. Simpan kata sandi dengan aman.</p><div class="form-grid"><div class="field"><label>Nama Lengkap Admin <span class="required">*</span></label><input name="adminName" required maxlength="120" placeholder="Ratna Dewi"></div><div class="field"><label>Jabatan</label><input name="adminRole" maxlength="120" placeholder="Kepala Perpustakaan"></div></div><div class="field"><label>Email Admin</label><input name="adminEmail" type="email" maxlength="160" placeholder="ratna.dewi@example.org"></div><div class="form-grid"><div class="field"><label>Nama Pengguna <span class="required">*</span></label><input name="username" required maxlength="128" value="admin" autocomplete="username"></div><div class="field"><label>Kata Sandi <span class="required">*</span></label><input name="password" type="password" required minlength="8" autocomplete="new-password"></div><div class="field"><label>Ulangi Kata Sandi <span class="required">*</span></label><input name="password2" type="password" required minlength="8" autocomplete="new-password"></div>${env.BOOTSTRAP_SECRET ? '<div class="field"><label>Kode Bootstrap <span class="required">*</span></label><input name="bootstrap" type="password" required autocomplete="off"><p class="hint">Kode sekali pakai dari administrator hosting.</p></div>' : ''}</div><div class="security-note">${icon('check')}<span>Installer tetap memerlukan akun, kata sandi${env.BOOTSTRAP_SECRET ? ', dan kode bootstrap' : ''}. Data contoh tidak pernah melewati penguncian instalasi.</span></div></section>
        <div class="install-actions"><button type="button" class="ghost" id="back" onclick="pkStep(-1)" style="visibility:hidden">← Kembali</button><button type="button" class="primary" id="next" onclick="pkStep(1)">Lanjut ${icon('arrow')}</button></div>${production ? '' : `<button type="button" class="demo-fill" onclick="pkDemo()">Isi data contoh untuk mencoba →</button><p class="demo-note">Hanya mengisi formulir. Instalasi, bootstrap, dan penguncian tetap wajib.</p>`}
      </form></section></div></div>
      <script>let step=1;const titles=['','Data Perpustakaan','Pilih Jenis Perpustakaan','Buat Akun Admin'];function draw(){document.querySelectorAll('[data-step]').forEach(x=>x.hidden=+x.dataset.step!==step);document.getElementById('installTitle').textContent=titles[step];[1,2,3].forEach(n=>{const d=document.getElementById('dot'+n);d.className='step-dot '+(n===step?'on':n<step?'done':'');d.innerHTML=n<step?'✓':n});document.getElementById('line1').className='step-line'+(step>1?' on':'');document.getElementById('line2').className='step-line'+(step>2?' on':'');document.getElementById('back').style.visibility=step===1?'hidden':'visible';document.getElementById('next').innerHTML=step===3?'Selesai &amp; Buka Beranda':'Lanjut →'}function pkStep(dir){const form=document.getElementById('installForm');if(dir>0){for(const el of form.querySelectorAll(':scope > section[data-step]:not([hidden]) input'))if(!el.reportValidity())return;}if(dir>0&&step===3){if(form.password.value!==form.password2.value){form.password2.setCustomValidity('Kata sandi tidak sama');form.password2.reportValidity();form.password2.setCustomValidity('');return}form.requestSubmit();return}step=Math.max(1,Math.min(3,step+dir));draw()}function pkDemo(){const f=document.getElementById('installForm');f.libraryName.value='Perpustakaan Umum Daerah Kota Bandung';f.address.value='Jl. Kawaluyaan No. 12, Bandung';f.hours.value='Senin–Jumat 08.00–16.00';f.phone.value='(022) 750-1234';f.email.value='perpusda@example.org';f.adminName.value='Ratna Dewi';f.adminRole.value='Kepala Perpustakaan';f.adminEmail.value='ratna.dewi@example.org';f.username.value='admin';step=1;draw();f.libraryName.focus()}draw()</script>`));
  });
  app.post('/install', async c => {
    const cfg = await store.getConfig(); if (cfg.installed) return c.text('installer locked', 403);
    const f = await c.req.parseBody();
    if (env.BOOTSTRAP_SECRET && f.bootstrap !== env.BOOTSTRAP_SECRET) return c.text('bootstrap secret salah', 403);
    const value = (name, max) => String(f[name] || '').trim().slice(0, max);
    if (!value('libraryName', 160) || !PROFILES.includes(f.profile) || !value('username', 128) || String(f.password || '').length < 8 || f.password !== f.password2) return c.text('input tidak valid', 400);
    const config = { installed: true, theme: DEFAULT_THEME.id, libraryName: value('libraryName', 160), address: value('address', 240), hours: value('hours', 120), phone: value('phone', 60), email: value('email', 160), profile: f.profile, adminName: value('adminName', 120) || value('username', 128), adminRole: value('adminRole', 120) || 'Admin Perpustakaan', adminEmail: value('adminEmail', 160), appSecret: randomBytes(32).toString('hex'), sessionEpoch: randomUUID(), installedAt: new Date().toISOString() };
    const ok = await store.install(config, value('username', 128), hashPw(String(f.password)), INSTALL_DEMO);
    if (!ok) return c.text('installer locked', 403); return c.redirect('/');
  });
  app.get('/login', async c => {
    c.header('Cache-Control', 'no-store');
    const raw = await store.getConfig(); if (!raw.installed) return c.redirect('/install');
    const cfg = withConfigTheme(raw);
    const signedOut = c.req.query('keluar') === '1' && !userForConfig(c, cfg);
    return c.html(loginPage(cfg, { signedOut }));
  });
  app.post('/login', async c => {
    const f = await c.req.parseBody();
    const { config, gen } = await store.getConfigSnapshot();
    const admin = await store.findAdmin(String(f.username || ''));
    if (!config.installed || !admin || !verifyPw(String(f.password || ''), admin.passwordHash)) return loginError(c, withConfigTheme(config));
    if ((await store.getConfigSnapshot()).gen !== gen) return c.text('Pengaturan sesi berubah. Coba masuk lagi.', 409);
    const expiry = String(Date.now() + sessionSeconds * 1000);
    const value = [Buffer.from(admin.username).toString('base64url'), signSession(config, admin.username, expiry)];
    if (production) value.push(expiry);
    setCookie(c, 'session', value.join('.'), { ...sessionCookie(c), ...(production && { maxAge: sessionSeconds }) });
    return c.redirect('/');
  });
  app.get('/logout', c => c.text('Gunakan POST untuk keluar.', 405, { Allow: 'POST' }));
  app.post('/logout', async c => {
    c.header('Cache-Control', 'no-store');
    for (let attempt = 0; attempt < 3; attempt++) {
      const { cfg, user, fence } = await sessionSnapshot(c);
      if (user) {
        try { await store.updateConfigFields({ sessionEpoch: randomUUID() }, fence, cfg.profile); }
        catch (e) {
          if (e.code === 'STALE') continue; // Revalidate; a concurrent logout may already have done it.
          throw e;
        }
      }
      deleteCookie(c, 'session', sessionCookie(c));
      return c.redirect('/login?keluar=1', 303);
    }
    return c.text('Pengaturan sesi berubah. Coba keluar lagi.', 409);
  });
  // SQL can project the current catalog without downloading circulation
  // history. The in-memory demo already holds a complete snapshot.
  const readCatalog = view => store.catalogRead?.(view) ?? store.circulationSnapshot();
  app.get('/', async c => {
    c.header('Cache-Control', 'no-store');
    const raw = await store.getConfig();
    if (!raw.installed) return c.redirect('/install');
    const user = userForConfig(c, raw);
    const cfg = withConfigTheme(raw);
    const snapshot = await (user ? store.circulationSnapshot() : readCatalog('landing'));
    if (snapshot.revision !== circulationRevision(cfg)) return c.redirect('/');
    if (!user) return c.html(landingPage(cfg, PROFILE_LABEL[cfg.profile], catalogSnapshot(snapshot), snapshot.memberCount ?? snapshot.members.length));
    const greeting = String(cfg.adminName || user).trim().split(/\s+/)[0];
    return c.html(layout(cfg, user, '/', 'Ringkasan', 'Aktivitas perpustakaan hari ini', dashboardView(snapshot, greeting)));
  });
  app.get('/katalog', async c => {
    c.header('Cache-Control', 'no-store');
    const raw = await store.getConfig();
    if (!raw.installed) return c.redirect('/install');
    const user = userForConfig(c, raw);
    const cfg = withConfigTheme(raw);
    const snapshot = await readCatalog('catalog');
    if (snapshot.revision !== circulationRevision(cfg)) return c.redirect(`/katalog${new URL(c.req.url).search}`);
    const catalog = catalogView(catalogSnapshot(snapshot), c.req.query(), !!user, cfg.appSecret);
    if (!user) return c.html(publicCatalog(cfg, catalog));
    const importedParam = c.req.query('imported'); const imported = Number(importedParam); const skipped = Number(c.req.query('skipped')); const errors = Number(c.req.query('errors'));
    const notice = importedParam !== undefined && Number.isFinite(imported) ? `<div class="notice"><strong>Impor selesai.</strong><div class="report-grid"><div class="report-num"><strong>${imported}</strong><small>Disisipkan</small></div><div class="report-num"><strong>${skipped || 0}</strong><small>Dilewati</small></div><div class="report-num"><strong>${errors || 0}</strong><small>Error validasi</small></div></div>${errors || skipped ? '<span>Baris duplikat atau tidak valid tidak disimpan.</span>' : '<span>Semua baris berhasil disimpan.</span>'}</div>` : '';
    return c.html(layout(cfg, user, '/katalog', 'Koleksi', 'Kelola katalog dan lihat kode eksemplar untuk sirkulasi.', `${notice}<div class="action-row" style="margin-bottom:14px"><a class="btn ghost" href="/cetak/label">Cetak Label Eksemplar</a></div>${addBookPanel}${importPanel(c.req.query('import') === '1', production)}${catalog}`));
  });
  app.get('/katalog/:id', async c => {
    c.header('Cache-Control', 'no-store');
    const raw = await store.getConfig();
    if (!raw.installed) return c.redirect('/install');
    const user = userForConfig(c, raw);
    const cfg = withConfigTheme(raw);
    const snapshot = await readCatalog('catalog');
    if (snapshot.revision !== circulationRevision(cfg)) return c.redirect(`/katalog/${encodeURIComponent(c.req.param('id'))}`);
    const items = catalogSnapshot(snapshot);
    const item = items.find(({ record }) => publicIdFor(cfg.appSecret, record.id) === c.req.param('id'));
    // Demo records are never public; staff may open them for checking.
    if (!item || (!user && item.record.kind === INSTALL_DEMO.kind)) return c.html(shell('Tidak ditemukan', `<main class="wrap content" id="content"><div class="card"><h1>Koleksi tidak ditemukan</h1><p class="text2">Judul ini tidak ada di katalog publik.</p><a class="btn primary" href="/katalog">Kembali ke Katalog</a></div></main>`, cfg.theme), 404);
    const cls = ddcClassOf(item.record.classification || '');
    const related = cls ? publicItems(items).filter(other => other.record.id !== item.record.id && ddcClassOf(other.record.classification || '') === cls).slice(0, 4) : [];
    return c.html(bookDetail(cfg, item, related));
  });
  const editTarget = async c => {
    const g = await guard(c); if (g.redirect) return g;
    const snapshot = await store.circulationSnapshot();
    if (snapshot.revision !== circulationRevision(g.cfg)) return { redirect: c.text(STALE_CONFIG, 409) };
    const record = snapshot.records.find(r => publicIdFor(g.cfg.appSecret, r.id) === c.req.param('id'));
    // Demo placeholder is never editable: renaming a legacy demo book
    // would turn it into a public lendable record (Mia #72 P3).
    if (!record || isDemoRecord(record)) return { redirect: c.text('Koleksi tidak ditemukan', 404) };
    return { ...g, record, version: recordEditVersion(record, snapshot.revision),
      active: snapshot.loans.filter(l => l.recordId === record.id && isActive(l)) };
  };
  const renderEdit = (c, t, status = 200, message = '') => {
    if (t.redirect) return t.redirect;
    const notice = message ? `<div class="notice danger" role="alert">${esc(message)}</div>` : '';
    return c.html(layout(t.cfg, t.user, '/katalog', 'Edit Buku', t.record.title,
      notice + bookEditView(t.record, t.active, t.version)), status);
  };
  app.get('/katalog/:id/edit', async c => {
    c.header('Cache-Control', 'no-store');
    return renderEdit(c, await editTarget(c));
  });
  app.post('/katalog/:id/edit', async c => {
    c.header('Cache-Control', 'no-store');
    const t = await editTarget(c); if (t.redirect) return t.redirect;
    const form = await c.req.parseBody().catch(() => ({}));
    if (typeof form.recordVersion !== 'string' || !form.recordVersion) {
      return renderEdit(c, t, 409, 'Formulir sudah kedaluwarsa. Periksa kembali data buku sebelum menyimpan.');
    }
    const normalized = normalizeBook(form, 1);
    if (normalized.error) return renderEdit(c, t, 400, normalized.error.reason);
    const { _row, kind: _kind, ...fields } = normalized.record;
    const highestActive = t.active.reduce((max, loan) => Math.max(max, loan.copyNumber), 0);
    if (fields.copies < highestActive) return renderEdit(c, t, 400,
      `Jumlah eksemplar tidak boleh kurang dari eksemplar ${highestActive} yang sedang dipinjam.`);
    const copyStatus = {};
    for (let n = 1; n <= fields.copies; n++) {
      // A checkout may have happened after the form was opened. Let the
      // store reject a conflicting status instead of silently discarding it.
      const value = form[`status_${n}`];
      if (COPY_STATUSES.includes(value)) copyStatus[n] = value;
    }
    try {
      const updated = await store.updateRecord(t.record.id, { ...fields, copyStatus }, t.fence, form.recordVersion);
      if (!updated) return c.text('Koleksi tidak ditemukan', 404);
    } catch (e) {
      if (e.code === 'STALE') return c.text(STALE_CONFIG, 409);
      if (e.status) return renderEdit(c, e.status === 409 ? await editTarget(c) : t, e.status, e.message);
      throw e;
    }
    return c.redirect('/katalog?edited=1');
  });
  app.get('/laporan', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c); if (g.redirect) return g.redirect;
    const snapshot = await store.circulationSnapshot();
    if (snapshot.revision !== circulationRevision(g.cfg)) return c.redirect('/laporan');
    return c.html(layout(g.cfg, g.user, '/laporan', 'Laporan', 'Ringkasan dan cadangan data perpustakaan', reportsView(snapshot, g.cfg.libraryName)));
  });
  app.get('/cetak/label', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c); if (g.redirect) return g.redirect;
    const snapshot = await readCatalog('labels');
    if (snapshot.revision !== circulationRevision(g.cfg)) return c.redirect(`/cetak/label${new URL(c.req.url).search}`);
    return c.html(layout(g.cfg, g.user, '/katalog', 'Cetak Label Eksemplar', 'Tempel label barcode pada tiap eksemplar dan pindai saat sirkulasi.', copyLabelsView(g.cfg, snapshot.records, c.req.query())));
  });
  app.get('/cetak/kartu-anggota', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c); if (g.redirect) return g.redirect;
    const snapshot = await readCatalog('cards');
    if (snapshot.revision !== circulationRevision(g.cfg)) return c.redirect(`/cetak/kartu-anggota${new URL(c.req.url).search}`);
    return c.html(layout(g.cfg, g.user, '/anggota', 'Cetak Kartu Anggota', 'Kartu barcode anggota untuk dipindai di meja sirkulasi.', memberCardsView(g.cfg, snapshot.members, c.req.query())));
  });
  app.get('/pengaturan', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c); if (g.redirect) return g.redirect;
    return c.html(layout(g.cfg, g.user, '/pengaturan', 'Pengaturan & Profil', 'Ubah data perpustakaan dan lihat informasi akun admin.', `<div class="setting-grid"><div>
    <form class="card" method="post" action="/pengaturan"><div class="section-head"><h3>Profil Perpustakaan</h3></div><p class="hint">Nama dan informasi kontak berikut ditampilkan di beranda publik.</p><div class="field"><label>Nama Perpustakaan</label><input name="libraryName" required maxlength="160" value="${esc(g.cfg.libraryName)}"></div><div class="field"><label>Alamat</label><input name="address" maxlength="240" value="${esc(g.cfg.address || '')}"></div><div class="form-grid"><div class="field"><label>Telepon</label><input name="phone" maxlength="60" value="${esc(g.cfg.phone || '')}"></div><div class="field"><label>Jam Operasional</label><input name="hours" maxlength="120" value="${esc(g.cfg.hours || '')}"></div></div><div class="field"><label>Email Perpustakaan</label><input name="email" type="email" maxlength="160" value="${esc(g.cfg.email || '')}"></div><button class="primary">Simpan Perubahan</button></form>
    <div class="card" style="margin-top:18px"><div class="section-head"><h3>Jenis Perpustakaan</h3></div><strong>${PROFILE_LABEL[g.cfg.profile]}</strong><p class="hint">${PROFILE_LOCKED} Pemulihan cadangan hanya menerima jenis yang sama.</p>
    <details style="margin-top:18px"><summary>Reset Jenis Perpustakaan</summary><p class="text2">Reset hanya mengubah jenis. Koleksi, anggota, riwayat pinjaman, akun admin, dan pengaturan lainnya tetap tersimpan.</p>
    <form method="post" action="/pengaturan/reset-jenis"><div class="field"><label for="newProfile">Jenis baru</label><select id="newProfile" name="newProfile" required><option value="" selected disabled>Pilih jenis baru</option>${PROFILES.filter(p => p !== g.cfg.profile).map(p => `<option value="${p}">${PROFILE_LABEL[p]}</option>`).join('')}</select></div>
    <div class="field"><label for="resetPassword">Kata sandi admin saat ini</label><input id="resetPassword" name="password" type="password" autocomplete="current-password" required></div><div class="field"><label class="confirm-reset"><input type="checkbox" name="confirm" value="yes" required> Saya mengonfirmasi perubahan jenis perpustakaan.</label></div><button class="primary">Reset Jenis Perpustakaan</button></form></details></div></div>
    <div><section class="card"><div class="section-head"><h3>Penyimpanan data</h3></div>
      <p class="text2">${store.installationStatus ? 'Database MySQL / MariaDB tersambung.' : 'Demo lokal · Data tersimpan di berkas JSON di komputer ini.'}</p>
      <a class="btn primary" href="/cadangan">${icon('download')} Cadangkan dan Pulihkan</a>
      </section><div class="card" style="margin-top:18px"><div class="section-head"><h3>Aturan Peminjaman</h3></div><p class="text2">Masa pinjam ${LOAN_DAYS} hari. Denda dan pengingat otomatis belum tersedia.</p><div class="switch-row"><span><strong>Mode gelap</strong><small>Tampilan hitam–abu untuk ruangan redup</small></span><button type="button" class="ghost" onclick="pkTheme()">${icon('sun')} Ganti</button></div></div><div class="card" style="margin-top:18px"><div class="section-head"><h3>Akun Admin</h3></div><div class="member-cell"><span class="avatar">${esc(initials(g.cfg.adminName || g.user))}</span><span><strong>${esc(g.cfg.adminName || g.user)}</strong><small>${esc(g.cfg.adminRole || 'Admin Perpustakaan')}</small></span></div><div style="margin-top:18px"><a class="btn ghost" href="/api/backup">${icon('download')} Unduh backup lengkap</a></div></div>
      <div style="margin-top:18px">${themePicker(g.cfg)}</div>
      <details style="margin-top:18px"><summary class="btn ghost">Lanjutan · Tema dan integrasi AI</summary>${themeDraftsPanel(g.cfg)}${mcpTokensPanel(g.cfg)}</details>
    </div></div>`));
  });

  // Slice 2 admin side-by-side preview: candidate built-in rendered against
  // real installation data next to the active theme. Nothing is applied;
  // draft packages arrive with slice 3, so the candidate is a built-in id.
  app.get('/pengaturan/pratinjau-tema', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c); if (g.redirect) return g.redirect;
    const active = resolveTheme(g.cfg.theme);
    const draft = sanitizeDrafts(g.cfg).find(d => d.id === c.req.query('draft'));
    const candidate = draft ? { id: draft.package.id, name: draft.package.name, draftId: draft.id }
      : THEMES.find(theme => theme.id === c.req.query('theme')) ?? THEMES.find(theme => theme.id !== active.id) ?? active;
    const candidateQuery = candidate.draftId ? `draft=${encodeURIComponent(candidate.draftId)}` : `theme=${candidate.id}`;
    const surface = PREVIEW_SURFACES.includes(c.req.query('surface')) ? c.req.query('surface') : 'landing';
    const mode = c.req.query('mode') === 'dark' ? 'dark' : 'light';
    const surfaceLabel = { landing: 'Beranda', katalog: 'Katalog', login: 'Masuk Petugas' };
    const links = THEMES.map(theme => `<a class="btn ${theme.id === candidate.id ? 'primary' : 'ghost'}" href="/pengaturan/pratinjau-tema?theme=${theme.id}&surface=${surface}&mode=${mode}">${esc(theme.name)}</a>`).join(' ');
    const surfaces = PREVIEW_SURFACES.map(name => `<a class="btn ${name === surface ? 'primary' : 'ghost'}" href="/pengaturan/pratinjau-tema?${candidateQuery}&surface=${name}&mode=${mode}">${surfaceLabel[name]}</a>`).join(' ');
    const frame = (theme, label, query) => `<section class="card"><h3>${label}: ${esc(theme.name)}</h3><iframe title="Pratinjau ${esc(theme.name)}" src="/pengaturan/pratinjau-tema/render?${query}&surface=${surface}&mode=${mode}" style="width:100%;height:720px;border:1px solid var(--border);border-radius:var(--radius);background:var(--bg)"></iframe></section>`;
    return c.html(layout(g.cfg, g.user, '/pengaturan', 'Pratinjau Tema', 'Bandingkan tema aktif dan calon tema dengan data asli perpustakaan ini. Pratinjau tidak menerapkan tema.', `<div class="card" style="margin-bottom:18px"><p class="hint">Calon tema</p><div class="action-row">${links}</div><p class="hint" style="margin-top:12px">Halaman</p><div class="action-row">${surfaces}</div><p class="hint" style="margin-top:12px">Mode</p><div class="action-row"><a class="btn ${mode === 'light' ? 'primary' : 'ghost'}" href="/pengaturan/pratinjau-tema?${candidateQuery}&surface=${surface}&mode=light">Terang</a> <a class="btn ${mode === 'dark' ? 'primary' : 'ghost'}" href="/pengaturan/pratinjau-tema?${candidateQuery}&surface=${surface}&mode=dark">Gelap</a></div></div><div class="grid2">${frame(active, 'Aktif', active.package && !THEMES.some(t => t.id === active.id) ? 'active=1' : `theme=${active.id}`)}${frame(candidate, 'Calon', candidateQuery)}</div>`));
  });
  app.get('/pengaturan/pratinjau-tema/render', async c => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Frame-Options', 'SAMEORIGIN');
    const g = await guard(c); if (g.redirect) return g.redirect;
    const draft = sanitizeDrafts(g.cfg).find(d => d.id === c.req.query('draft'));
    const theme = draft ? { id: draft.package.id, package: draft.package }
      : c.req.query('active') === '1' ? resolveTheme(g.cfg.theme)
      : THEMES.find(entry => entry.id === c.req.query('theme'));
    if (!theme) return c.text('Tema tidak valid.', 400);
    const snapshot = await store.circulationSnapshot();
    if (snapshot.revision !== circulationRevision(g.cfg)) return c.redirect(`/pengaturan/pratinjau-tema/render?${draft ? `draft=${encodeURIComponent(draft.id)}` : c.req.query('active') === '1' ? 'active=1' : `theme=${theme.id}`}&surface=${encodeURIComponent(c.req.query('surface') || 'landing')}&mode=${encodeURIComponent(c.req.query('mode') || 'light')}`);
    const render = renderThemePreview(theme.package, {
      surface: c.req.query('surface') || 'landing',
      mode: c.req.query('mode') || 'light',
      data: { cfg: g.cfg, profileLabel: PROFILE_LABEL[g.cfg.profile], items: catalogSnapshot(snapshot), memberCount: snapshot.members.length },
    });
    if (!render.ok) return c.text('Pratinjau tidak dapat dirender.', 422);
    return c.html(render.html);
  });
  async function saveConfig(c, fields, { fence, cfg }) {
    try { await store.updateConfigFields(fields, fence, cfg.profile); }
    catch (e) {
      if (e.code === 'PROFILE_LOCKED') return c.text(PROFILE_LOCKED, 409);
      if (e.code === 'STALE') return c.text(STALE_CONFIG, 409);
      throw e;
    }
    return c.redirect('/pengaturan');
  }
  // Theme transitions run inside the store's atomic config lock against
  // the current raw config (Dot PR#35 P1): checking expectedRevision on
  // the guard snapshot alone let two concurrent approvals both win.
  async function saveTransition(c, transition, { fence, cfg }) {
    try { return await store.transitionConfig(transition, fence, cfg.profile); }
    catch (e) {
      if (e.code === 'PROFILE_LOCKED') return { error: c.text(PROFILE_LOCKED, 409) };
      if (e.code === 'STALE') return { error: c.text(STALE_CONFIG, 409) };
      throw e;
    }
  }
  app.post('/pengaturan', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true });
    if (Object.hasOwn(f, 'profile') && f.profile !== g.cfg.profile) return c.text(PROFILE_LOCKED, 409);
    const fields = {};
    for (const [key, max] of Object.entries({ libraryName: 160, address: 240, phone: 60, hours: 120, email: 160 })) {
      if (!Object.hasOwn(f, key)) continue;
      if (typeof f[key] !== 'string') return c.text('Input tidak valid.', 400);
      fields[key] = f[key].trim().slice(0, max);
    }
    if (!fields.libraryName) return c.text('Nama perpustakaan wajib diisi.', 400);
    return saveConfig(c, fields, g);
  });
  app.post('/pengaturan/tema', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    const theme = THEMES.find(theme => theme.id === f?.theme);
    if (!theme) return c.text('Tema tidak valid.', 400);
    const result = await saveTransition(c, cfg => applyBuiltin(cfg, theme.id, { by: g.user }), g);
    return result.error ?? c.redirect('/pengaturan');
  });
  // Slice 3: draft propose/apply/delete/rollback. All admin-guarded and
  // behind the CSRF middleware; apply/rollback are CAS-bound to the theme
  // revision the admin saw, so a stale page gets 409 instead of applying
  // over a newer decision. The model never reaches these routes (slice 4
  // MCP gets propose-only); approval is always a human admin POST.
  app.post('/pengaturan/tema/draf', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    if (typeof f?.package !== 'string' || f.package.length > 70000) return c.text('Paket tema tidak valid.', 400);
    let pkg;
    try { pkg = JSON.parse(f.package); } catch { return c.text('Paket tema bukan JSON yang valid.', 400); }
    const result = await saveTransition(c, cfg => proposeDraft(cfg, pkg, { by: g.user }), g);
    if (result.error) return result.error;
    if (!result.ok) return c.text(`Paket tema ditolak: ${result.errors.slice(0, 8).map(e => `${e.path} (${e.code})`).join(', ')}`, 422);
    return c.redirect('/pengaturan');
  });
  app.post('/pengaturan/tema/draf/terapkan', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    const result = await saveTransition(c, cfg => applyDraft(cfg, { draftId: f?.draftId, digest: f?.digest, expectedRevision: Number(f?.expectedRevision), by: g.user }), g);
    if (result.error) return result.error;
    if (!result.ok) return c.text(result.code === 'STALE_REVISION' ? STALE_CONFIG : 'Draf tema tidak ditemukan atau berubah.', result.code === 'STALE_REVISION' ? 409 : 404);
    return c.redirect('/pengaturan');
  });
  app.post('/pengaturan/tema/draf/hapus', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    const result = await saveTransition(c, cfg => deleteDraft(cfg, f?.draftId), g);
    if (result.error) return result.error;
    if (!result.ok) return c.text('Draf tema tidak ditemukan.', 404);
    return c.redirect('/pengaturan');
  });
  app.post('/pengaturan/tema/rollback', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    const result = await saveTransition(c, cfg => rollbackRevision(cfg, { revision: Number(f?.revision), expectedRevision: Number(f?.expectedRevision), by: g.user }), g);
    if (result.error) return result.error;
    if (!result.ok) return c.text(result.code === 'STALE_REVISION' ? STALE_CONFIG : 'Revisi tema tidak ditemukan.', result.code === 'STALE_REVISION' ? 409 : 404);
    return c.redirect('/pengaturan');
  });
  app.post('/pengaturan/mcp/token', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    c.header('Cache-Control', 'no-store');
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    const scopes = {
      read: ['theme:read'],
      catalog: ['catalog:read', 'reports:read'],
      full: ['theme:read', 'theme:propose', 'catalog:read', 'reports:read'],
      circulation: ['catalog:read', 'circulation:write'],
    }[f?.scope] ?? ['theme:read', 'theme:propose'];
    const result = await saveTransition(c, cfg => createToken(cfg, {
      label: typeof f?.label === 'string' ? f.label : '', scopes, ttlDays: Number(f?.ttlDays),
    }), g);
    if (result.error) return result.error;
    if (!result.ok) return c.text(result.message, 422);
    // Plaintext exactly once, in this no-store response; config holds only
    // the hash. Never put the token in a redirect URL or log.
    return c.html(layout(g.cfg, g.user, '/pengaturan', 'Token MCP Dibuat', 'Salin token ini sekarang; token tidak akan ditampilkan lagi.', `<div class="card"><p class="hint">Label: ${esc(result.entry.label)} · izin ${esc(result.entry.scopes.join(' + '))} · kedaluwarsa ${esc(result.entry.expiresAt.slice(0, 10))}</p><div class="field"><label for="mcpPlaintext">Token MCP (sekali tampil)</label><input id="mcpPlaintext" readonly value="${esc(result.plaintext)}" onclick="this.select()"></div><p class="hint">Pasang di konfigurasi MCP client sebagai env <span class="mono">PERPUSKU_MCP_TOKEN</span> untuk <span class="mono">scripts/mcp-stdio.js</span>. Cabut kapan saja di Pengaturan; pencabutan berlaku seketika.</p><a class="btn primary" href="/pengaturan">Kembali ke Pengaturan</a></div>`));
  });
  app.post('/pengaturan/mcp/token/cabut', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true }).catch(() => null);
    const result = await saveTransition(c, cfg => revokeToken(cfg, f?.tokenId), g);
    if (result.error) return result.error;
    if (!result.ok) return c.text('Token MCP tidak ditemukan.', 404);
    return c.redirect('/pengaturan');
  });
  app.post('/pengaturan/reset-jenis', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true });
    if (f.confirm !== 'yes') return c.text('Konfirmasi perubahan jenis perpustakaan wajib dicentang.', 400);
    if (!PROFILES.includes(f.newProfile) || f.newProfile === g.cfg.profile) return c.text('Pilih jenis perpustakaan baru yang berbeda.', 400);
    const admin = await store.findAdmin(g.user);
    if (!admin || typeof f.password !== 'string' || !verifyPw(f.password, admin.passwordHash)) return c.text('Kata sandi admin salah.', 403);
    return saveConfig(c, { profile: f.newProfile }, g);
  });
  for (const name of ['judul', 'eksemplar']) {
    app.get('/impor/' + name + '.csv', async c => {
      const g = await guard(c); if (g.redirect) return g.redirect;
      c.header('Content-Disposition', 'attachment; filename="perpusku-' + name + '.csv"');
      return c.body(templateCsv(name === 'eksemplar'), 200, { 'Content-Type': 'text/csv; charset=utf-8' });
    });
  }
  async function importBooks(c, rows, { cfg, fence, user }) {
    const redirect = c.req.query('redirect') === '1';
    const summary = (title, message, issues = [], status = 200) =>
      c.html(layout(cfg, user, '/katalog', 'Impor Koleksi', title, importReport(title, message, issues)), status);
    if (hasItemCodes(rows)) {
      try {
        const groups = groupItems(rows);
        const { inserted, skipped } = await store.importItems(groups, fence);
        const copies = rows.length - skipped;
        if (redirect) return summary('Impor eksemplar selesai', `${inserted} judul baru dan ${copies} eksemplar disimpan. ${skipped} eksemplar sudah terdaftar.`);
        return c.json({ total: rows.length, inserted, copies, skipped, errors: 0 });
      } catch (e) {
        if (e.code === 'STALE') return c.text(STALE_CONFIG, 409);
        if (e.code !== 'ITEM_IMPORT') throw e;
        const issue = { row: e.row, reason: e.message };
        if (redirect) return summary('Impor dibatalkan', 'Tidak ada eksemplar yang disimpan. Perbaiki berkas lalu coba lagi.', [issue], 422);
        return c.json({ total: rows.length, inserted: 0, copies: 0, errors: 1, details: { errors: [issue] } }, 422);
      }
    }
    const errors = [], valid = [], skipped = [];
    rows.forEach((row, index) => { const normalized = normalizeBook(row, row?._row || index + 1); if (normalized.error) errors.push(normalized.error); else valid.push(normalized.record); });
    let inserted = 0, stale = false;
    try {
      for (let offset = 0; offset < valid.length; offset += IMPORT_CHUNK_SIZE) {
        const result = await store.importRecords(valid.slice(offset, offset + IMPORT_CHUNK_SIZE), fence);
        inserted += result.inserted; skipped.push(...result.skipped);
      }
    } catch (e) {
      if (e.code !== 'STALE') throw e;
      stale = true;
    }
    const report = { total: rows.length, valid: valid.length, inserted, skipped: skipped.length, errors: errors.length, details: { skipped: skipped.slice(0, 100), errors: errors.slice(0, 100) } };
    if (stale) {
      const unprocessed = valid.length - inserted - skipped.length;
      const error = 'Impor dihentikan karena sesi atau pengaturan berubah.';
      c.header('Cache-Control', 'no-store');
      // A redirect could hide the report now that the uploading session is no longer staff.
      if (redirect) return c.html(shell('Impor dihentikan', `<main class="wrap content" id="content"><div class="card"><h1>Impor dihentikan</h1><p>${error}</p><p>${inserted} baris disimpan sebelum impor dihentikan; ${unprocessed} baris valid belum diproses.</p><p>${skipped.length} duplikat dilewati; ${errors.length} baris tidak valid.</p><a class="btn primary" href="/katalog?import=1">Kembali ke Koleksi</a></div></main>`, cfg.theme), 409);
      return c.json({ ...report, code: 'STALE', error, unprocessed }, 409);
    }
    if (redirect && (errors.length || skipped.length)) return summary('Hasil impor',
      `${inserted} judul disimpan. ${skipped.length} duplikat dilewati dan ${errors.length} baris tidak valid.`,
      [...report.details.errors, ...report.details.skipped]);
    if (redirect) return c.redirect(`/katalog?imported=${inserted}&skipped=${skipped.length}&errors=${errors.length}&import=1`);
    return c.json(report, errors.length && !inserted ? 422 : 200);
  }
  app.post('/api/books/import', async c => {
    const session = await sessionSnapshot(c);
    if (!session.user) return c.text('unauthorized', 401);
    const problem = (message, status) => c.req.query('redirect') === '1'
      ? c.html(layout(session.cfg, session.user, '/katalog', 'Impor Koleksi', 'Periksa berkas',
        importReport('Berkas belum diimpor', message)), status)
      : c.json({ error: message }, status);
    const overhead = c.req.header('content-type')?.includes('multipart/form-data') ? 65536 : 0;
    const declaredSize = Number(c.req.header('content-length') || 0); if (declaredSize > IMPORT_LIMIT_BYTES + overhead) return problem('berkas terlalu besar (maks. 2 MB)', 413);
    const type = c.req.header('content-type') || ''; let content = '', format = '';
    if (type.includes('multipart/form-data')) {
      const form = await c.req.formData().catch(() => null); const file = form?.get('file');
      if (!file || typeof file === 'string') return problem('berkas CSV/JSON wajib diunggah', 400);
      if (file.size > IMPORT_LIMIT_BYTES) return problem('berkas terlalu besar (maks. 2 MB)', 413);
      content = await file.text(); format = `${file.name} ${file.type}`;
    } else {
      content = await c.req.text(); if (Buffer.byteLength(content) > IMPORT_LIMIT_BYTES) return problem('berkas terlalu besar (maks. 2 MB)', 413); format = type;
    }
    let rows; try { rows = parseImport(content, format); }
    catch (e) { return problem(e instanceof SyntaxError ? 'JSON tidak valid' : e.message, 400); }
    return importBooks(c, rows, session);
  });
  app.post('/api/books/seed', async c => {
    const session = await sessionSnapshot(c);
    if (!session.user) return c.text('unauthorized', 401);
    if (production) return c.text('Data contoh hanya tersedia dalam mode demo.', 403);
    return importBooks(c, SAMPLE_BOOKS, session);
  });
  app.get('/api/records', async c => await sessionUser(c) ? c.json(await store.listRecords()) : c.text('unauthorized', 401));
  app.post('/api/records', async c => {
    const { user, fence } = await sessionSnapshot(c);
    if (!user) return c.text('unauthorized', 401);
    const b = await c.req.json().catch(() => null);
    if (!b || typeof b.title !== 'string' || !b.title.trim() || typeof b.author !== 'string' || !b.author.trim()) return c.text('invalid', 400);
    const normalized = normalizeBook(b, 1);
    if (normalized.error) return c.text(normalized.error.reason, 400);
    const { _row, ...record } = normalized.record;
    // Preserve caller kind (Majalah, Referensi, ...); demo kind is reserved.
    if (b.kind !== undefined) {
      if (typeof b.kind !== 'string' || !b.kind.trim() || b.kind.trim() === INSTALL_DEMO.kind) return c.text('jenis koleksi tidak valid', 400);
      record.kind = b.kind.trim().slice(0, 64);
    }
    try { return c.json(await store.addRecord(record, fence), 201); }
    catch (e) { if (e.code === 'STALE') return c.text('stale generation', 409); throw e; }
  });
  registerBackupRoutes(app, { store, guard, sessionSnapshot, sessionCookie, layout, sign, matchesSignature, production });
  return app;
}
