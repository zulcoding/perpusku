import { Hono } from 'hono';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hashPw, verifyPw, makeStore, validateBackup } from './store.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PROFILES = ['pemda', 'school', 'small'];
const PROFILE_LABEL = { pemda: 'Pemda / Dinas', school: 'Sekolah', small: 'Kecil / Desa' };
const PROFILE_DESC = { pemda: 'ASN, mahasiswa, masyarakat umum', school: 'Siswa, guru, tata usaha', small: 'Warga, anak, remaja, PKK' };

// --- Demo seed data (clearly demo; no circulation/member backend yet) ---
const DEMO_OVERDUE = [
  { name: 'Budi Santoso', title: 'Laskar Pelangi', days: 4 },
  { name: 'Sari Wulandari', title: 'Bumi Manusia', days: 3 },
  { name: 'Andi Pratama', title: 'Atomic Habits', days: 2 },
];
const DEMO_LOANS = [
  { name: 'Rina Amelia', title: 'Bumi Manusia', member: 'AG-101', time: '09.12', status: 'Dipinjam' },
  { name: 'Dewi Lestari', title: 'Laskar Pelangi', member: 'AG-103', time: '08.47', status: 'Dikembalikan' },
  { name: 'Rizky Ramadhan', title: 'Atomic Habits', member: 'AG-107', time: '08.30', status: 'Dipinjam' },
  { name: 'Fitri Handayani', title: 'Filosofi Teras', member: 'AG-112', time: 'Kemarin', status: 'Dipinjam' },
];
const DEMO_BOOKS = [
  { code: 'BK-001', title: 'Bumi Manusia', author: 'Pramoedya Ananta Toer', cat: 'Fiksi', shelf: 'Rak A3', stock: '3/5' },
  { code: 'BK-014', title: 'Laskar Pelangi', author: 'Andrea Hirata', cat: 'Fiksi', shelf: 'Rak A1', stock: '2/6' },
  { code: 'BK-027', title: 'Atomic Habits', author: 'James Clear', cat: 'Non-Fiksi', shelf: 'Rak B2', stock: '4/4' },
  { code: 'BK-033', title: 'Filosofi Teras', author: 'Henry Manampiring', cat: 'Non-Fiksi', shelf: 'Rak B4', stock: '1/3' },
];
const DEMO_MEMBERS = [
  { id: 'AG-101', name: 'Rina Amelia', type: 'ASN', loans: 2, status: 'Aktif' },
  { id: 'AG-102', name: 'Budi Santoso', type: 'ASN', loans: 1, status: 'Terlambat' },
  { id: 'AG-103', name: 'Dewi Lestari', type: 'Mahasiswa', loans: 3, status: 'Aktif' },
  { id: 'AG-104', name: 'Sari Wulandari', type: 'Siswa', loans: 1, status: 'Terlambat' },
];
const DEMO_CATEGORIES = [['Fiksi', 412], ['Non-Fiksi', 318], ['Referensi', 204], ['Anak', 189], ['Majalah', 124]];

const CSS = `
:root{--bg:#f7f2ea;--surface:#fffdf8;--surface2:#efe6d8;--text:#2e2620;--muted:#7a6a5c;--border:#e2d5c3;--accent:#8a5a33;--on-accent:#fff8f0;--danger:#b3402e;--warn:#a86a12;--radius:14px}
html[data-theme=dark]{--bg:#0c0c0d;--surface:#171719;--surface2:#222225;--text:#ececec;--muted:#a3a3a8;--border:#2e2e33;--accent:#c9c9cf;--on-accent:#111113;--danger:#e07a63;--warn:#d9a84e}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
a{color:inherit;text-decoration:none}button,.btn{background:var(--accent);color:var(--on-accent);border:0;border-radius:10px;padding:.65rem 1.1rem;font:inherit;font-weight:600;cursor:pointer;display:inline-block}
button.ghost,.btn.ghost{background:var(--surface2);color:var(--text)}
input,select{font:inherit;padding:.65rem .8rem;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text);width:100%}
label{display:block;font-weight:600;margin:.8rem 0 .3rem}
.layout{display:flex;min-height:100vh}
.sidebar{width:238px;flex:0 0 238px;background:var(--surface);border-right:1px solid var(--border);padding:1.2rem 1rem;display:flex;flex-direction:column;gap:.25rem;position:sticky;top:0;height:100vh}
.brand{font-size:1.35rem;font-weight:800;margin-bottom:.2rem}.brand small{display:block;font-size:.78rem;color:var(--muted);font-weight:500}
.navlabel{font-size:.72rem;letter-spacing:.08em;color:var(--muted);margin:1rem 0 .3rem;text-transform:uppercase}
.nav a{display:flex;justify-content:space-between;align-items:center;padding:.6rem .75rem;border-radius:10px;font-weight:550}
.nav a:hover{background:var(--surface2)}.nav a.active{background:var(--accent);color:var(--on-accent)}
.badge{font-size:.68rem;background:var(--surface2);color:var(--text);border-radius:99px;padding:.1rem .5rem}
.nav a.active .badge{background:rgba(127,127,127,.35)}
.sidefoot{margin-top:auto;border-top:1px solid var(--border);padding-top:.8rem;font-size:.88rem}
.avatar{display:inline-flex;width:34px;height:34px;border-radius:50%;background:var(--accent);color:var(--on-accent);align-items:center;justify-content:center;font-weight:700;margin-right:.5rem;vertical-align:middle}
main{flex:1;padding:1.4rem;max-width:1180px;margin:0 auto;width:100%}
.topbar{display:flex;flex-wrap:wrap;gap:.8rem;align-items:center;justify-content:space-between;margin-bottom:1.2rem}
.topbar h1{margin:0;font-size:1.5rem}.muted{color:var(--muted)}.demo{font-size:.72rem;border:1px dashed var(--warn);color:var(--warn);border-radius:99px;padding:.1rem .55rem;vertical-align:middle}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:1rem;margin-bottom:1rem}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:1.1rem}
.card .num{font-size:1.9rem;font-weight:800}.card .lbl{color:var(--muted);font-size:.88rem}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:1rem}
table{width:100%;border-collapse:collapse;font-size:.93rem}th,td{text-align:left;padding:.55rem .4rem;border-bottom:1px solid var(--border)}
.pill{font-size:.75rem;border-radius:99px;padding:.12rem .6rem;background:var(--surface2)}
.pill.danger{color:var(--danger);font-weight:700}
.scan{font-size:1.25rem;padding:1rem 1.1rem;border:2px solid var(--accent)}
.toggle{display:flex;gap:.5rem;margin:1rem 0}.toggle button{flex:1;padding:.9rem;font-size:1.05rem;background:var(--surface2);color:var(--text)}
.toggle button.on{background:var(--accent);color:var(--on-accent)}
.chips{display:flex;gap:.5rem;flex-wrap:wrap;margin:.7rem 0}.chip{background:var(--surface2);border-radius:99px;padding:.3rem .8rem;font-family:ui-monospace,monospace;cursor:pointer;border:1px solid var(--border);color:var(--text)}
.bookgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:1rem}
.cover{height:86px;border-radius:10px;background:var(--surface2);display:flex;align-items:center;justify-content:center;font-size:2rem;font-weight:800;color:var(--accent);margin-bottom:.7rem}
.bar-row{display:grid;grid-template-columns:110px 1fr 48px;gap:.7rem;align-items:center;margin:.45rem 0}
.bar{height:16px;background:var(--surface2);border-radius:99px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}
.center{max-width:560px;margin:4vh auto;padding:0 1rem}
.steps{display:flex;gap:.5rem;margin:1rem 0}.step{flex:1;text-align:center;padding:.55rem;border-radius:10px;background:var(--surface2);color:var(--muted);font-size:.85rem;font-weight:600}
.step.on{background:var(--accent);color:var(--on-accent)}
.profilecards{display:grid;gap:.7rem}.profilecards label{margin:0;border:1px solid var(--border);border-radius:var(--radius);padding:.9rem;background:var(--surface);cursor:pointer;font-weight:500}
.profilecards input{width:auto;margin-right:.5rem}
.bottomnav{display:none}
@media(max-width:760px){.sidebar{display:none}main{padding:1rem 1rem 5.5rem}
.bottomnav{display:flex;position:fixed;bottom:0;left:0;right:0;background:var(--surface);border-top:1px solid var(--border);z-index:10}
.bottomnav a{flex:1;text-align:center;padding:.65rem .1rem;font-size:.72rem;font-weight:600;color:var(--muted)}
.bottomnav a.active{color:var(--text);border-top:3px solid var(--accent)}}
`;
const THEME_JS = `<script>document.documentElement.dataset.theme=localStorage.getItem('pk-theme')||'light';function pkTheme(){var t=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=t;localStorage.setItem('pk-theme',t)}</script>`;
const shell = (title, body) => `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — PustakaKu</title><style>${CSS}</style>${THEME_JS}</head><body>${body}</body></html>`;

const NAV = [['/', 'Dashboard', 'Beranda'], ['/sirkulasi', 'Sirkulasi', 'Sirkulasi'], ['/katalog', 'Katalog & OPAC', 'Katalog'], ['/anggota', 'Anggota', 'Anggota'], ['/laporan', 'Laporan', 'Laporan'], ['/pengaturan', 'Pengaturan & Profil', 'Atur']];
function layout(cfg, user, active, title, content) {
  const initials = esc(user.slice(0, 2).toUpperCase());
  const date = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return shell(title, `<div class="layout">
  <aside class="sidebar"><div class="brand">PustakaKu<small>${esc(cfg.libraryName)}</small></div>
  <div class="navlabel">Menu Utama</div><nav class="nav">${NAV.slice(0, 5).map(([href, label]) => `<a href="${href}" class="${active === href ? 'active' : ''}">${label}${href === '/sirkulasi' ? '<span class="badge">Scan</span>' : ''}</a>`).join('')}</nav>
  <div class="navlabel">Lainnya</div><nav class="nav"><a href="/pengaturan" class="${active === '/pengaturan' ? 'active' : ''}">Pengaturan &amp; Profil</a></nav>
  <div class="sidefoot"><span class="avatar">${initials}</span><strong>${esc(user)}</strong><br><span class="muted">Admin perpustakaan</span></div></aside>
  <main><div class="topbar"><div><h1>${esc(title)}</h1><span class="muted">${esc(date)}</span></div>
  <div style="display:flex;gap:.5rem;align-items:center"><select aria-label="Profil perpustakaan" onchange="location.href='/pengaturan'" style="width:auto">${PROFILES.map(p => `<option value="${p}"${p === cfg.profile ? ' selected' : ''}>${PROFILE_LABEL[p]}</option>`).join('')}</select>
  <button class="ghost" onclick="pkTheme()" title="Ganti tema">◐ Tema</button><span class="avatar">${initials}</span></div></div>
  ${content}</main></div>
  <nav class="bottomnav">${NAV.map(([href, , short]) => `<a href="${href}" class="${active === href ? 'active' : ''}">${short}</a>`).join('')}</nav>`);
}
const demoTag = '<span class="demo">data demo</span>';

export function createApp(store = makeStore(), env = process.env) {
  const app = new Hono();
  app.onError((e, c) => c.json({ ok: false, error: 'storage error' }, 500));
  const sign = (secret, v) => createHmac('sha256', secret).update(v).digest('hex');
  async function sessionUser(c) {
    const cfg = await store.getConfig(); if (!cfg.installed) return null;
    const cookie = c.req.header('cookie') || ''; const m = cookie.match(/session=([^;]+)/); if (!m) return null;
    const [enc, sig] = decodeURIComponent(m[1]).split('.'); if (!enc || !sig) return null; const user = Buffer.from(enc, 'base64url').toString();
    const expect = sign(cfg.appSecret, user);
    return sig.length === expect.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expect)) ? user : null;
  }
  async function guard(c) {
    const cfg = await store.getConfig(); if (!cfg.installed) return { redirect: c.redirect('/install') };
    const user = await sessionUser(c); if (!user) return { redirect: c.redirect('/login') };
    return { cfg, user };
  }
  app.get('/health', async c => { const cfg = await store.getConfig(); return c.json({ ok: true, installed: !!cfg.installed, runtime: typeof Bun !== 'undefined' ? 'bun' : 'node' }); });
  app.get('/install', async c => {
    const cfg = await store.getConfig();
    if (cfg.installed) return c.html(shell('Sudah terpasang', '<div class="center"><div class="card"><h1>Sudah terpasang</h1><p>Installer terkunci.</p><p><a class="btn" href="/login">Masuk</a></p></div></div>'), 403);
    return c.html(shell('Pasang Perpustakaan', `<div class="center"><div class="brand" style="font-size:1.8rem">PustakaKu</div>
    <p class="muted">INSTALASI PERTAMA · Selamat datang di PustakaKu</p>
    <p class="muted">Preflight: runtime ${typeof Bun !== 'undefined' ? 'Bun' : 'Node'} ${esc(process.version)}, database ${env.DATABASE_URL ? 'MySQL' : 'file lokal (simulasi)'}.</p>
    <div class="steps"><div class="step on" id="st1">1 Perpustakaan</div><div class="step" id="st2">2 Jenis Perpustakaan</div><div class="step" id="st3">3 Akun Admin</div></div>
    <form method="post" action="/install" class="card">
    <section data-step="1"><label>Nama perpustakaan <input name="libraryName" required placeholder="cth. Perpustakaan Umum Daerah"></label>
    <p><button type="button" onclick="pkStep(2)">Lanjut</button></p></section>
    <section data-step="2" hidden><p><strong>Jenis Perpustakaan</strong></p><div class="profilecards">
    ${PROFILES.map((p, i) => `<label><input type="radio" name="profile" value="${p}"${i === 0 ? ' checked' : ''}><strong>${PROFILE_LABEL[p]}</strong><br><span class="muted">${PROFILE_DESC[p]}</span></label>`).join('')}
    </div><p><button type="button" class="ghost" onclick="pkStep(1)">Kembali</button> <button type="button" onclick="pkStep(3)">Lanjut</button></p></section>
    <section data-step="3" hidden><label>Admin <input name="username" required autocomplete="username"></label>
    <label>Password <input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
    ${env.BOOTSTRAP_SECRET ? '<label>Kode bootstrap <input name="bootstrap" type="password" required></label>' : ''}
    <p><button type="button" class="ghost" onclick="pkStep(2)">Kembali</button> <button>Pasang</button></p></section>
    </form></div>
    <script>function pkStep(n){document.querySelectorAll('[data-step]').forEach(function(s){s.hidden=+s.dataset.step!==n});[1,2,3].forEach(function(i){document.getElementById('st'+i).className='step'+(i===n?' on':'')})}</script>`));
  });
  app.post('/install', async c => {
    const cfg = await store.getConfig();
    if (cfg.installed) return c.text('installer locked', 403);
    const f = await c.req.parseBody();
    if (env.BOOTSTRAP_SECRET && f.bootstrap !== env.BOOTSTRAP_SECRET) return c.text('bootstrap secret salah', 403);
    if (!String(f.libraryName || '').trim() || !PROFILES.includes(f.profile) || !String(f.username || '').trim() || String(f.password || '').length < 8) return c.text('input tidak valid', 400);
    const config = { installed: true, libraryName: String(f.libraryName).trim(), profile: f.profile, appSecret: randomBytes(32).toString('hex'), installedAt: new Date().toISOString() };
    const ok = await store.install(config, String(f.username).trim(), hashPw(String(f.password)), { title: 'Contoh Buku Demo', author: 'Tim Perpustakaan', kind: 'book' });
    if (!ok) return c.text('installer locked', 403);
    return c.redirect('/login');
  });
  app.get('/login', c => c.html(shell('Masuk', `<div class="center"><div class="brand" style="font-size:1.8rem">PustakaKu</div>
    <form method="post" action="/login" class="card"><h1 style="margin-top:0">Masuk</h1>
    <label>Admin <input name="username" required autocomplete="username"></label>
    <label>Password <input name="password" type="password" required autocomplete="current-password"></label>
    <p><button style="width:100%">Masuk</button></p></form></div>`)));
  app.post('/login', async c => {
    const f = await c.req.parseBody(); const admin = await store.findAdmin(String(f.username || ''));
    if (!admin || !verifyPw(String(f.password || ''), admin.passwordHash)) return c.text('login gagal', 401);
    const cfg = await store.getConfig();
    c.header('Set-Cookie', `session=${encodeURIComponent(Buffer.from(admin.username).toString('base64url') + '.' + sign(cfg.appSecret, admin.username))}; HttpOnly; Path=/; SameSite=Lax`);
    return c.redirect('/');
  });
  app.get('/', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const records = await store.listRecords();
    return c.html(layout(g.cfg, g.user, '/', 'Dashboard', `
    <div class="cards">
      <div class="card"><div class="num">${records.length}</div><div class="lbl">Total Koleksi (data nyata)</div></div>
      <div class="card"><div class="num">186</div><div class="lbl">Dipinjam ${demoTag}</div></div>
      <div class="card"><div class="num">42</div><div class="lbl">Kembali Hari Ini ${demoTag}</div></div>
      <div class="card"><div class="num" style="color:var(--danger)">${DEMO_OVERDUE.length * 5 + 2}</div><div class="lbl">Terlambat ${demoTag}</div></div>
    </div>
    <div class="grid2">
      <div class="card"><h2>Peringatan Keterlambatan ${demoTag}</h2><table>${DEMO_OVERDUE.map(o => `<tr><td><strong>${esc(o.name)}</strong><br><span class="muted">${esc(o.title)}</span></td><td><span class="pill danger">${o.days} hari</span></td><td><button class="ghost">Ingatkan</button></td></tr>`).join('')}</table></div>
      <div class="card"><h2>Peminjaman Terbaru ${demoTag}</h2><table><tr><th>Anggota</th><th>Buku</th><th>Waktu</th><th>Status</th></tr>
      ${DEMO_LOANS.map(l => `<tr><td>${esc(l.name)}<br><span class="muted">${esc(l.member)}</span></td><td>${esc(l.title)}</td><td>${esc(l.time)}</td><td><span class="pill">${esc(l.status)}</span></td></tr>`).join('')}</table></div>
    </div>
    <p><a class="btn ghost" href="/api/backup">Unduh backup</a></p>`));
  });
  app.get('/sirkulasi', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    return c.html(layout(g.cfg, g.user, '/sirkulasi', 'Sirkulasi', `
    <div class="card"><div class="toggle"><button class="on" id="tg-pinjam" onclick="pkMode('pinjam')">Peminjaman</button><button id="tg-kembali" onclick="pkMode('kembali')">Pengembalian</button></div>
    <input class="scan" id="scan" placeholder="Pindai / ketik kode buku atau anggota… (Tekan / untuk fokus)" autofocus>
    <div class="chips">${DEMO_BOOKS.map(b => `<button class="chip" onclick="document.getElementById('scan').value='${b.code}';document.getElementById('scan').focus()">${b.code}</button>`).join('')}<button class="chip" onclick="document.getElementById('scan').value='AG-102';document.getElementById('scan').focus()">AG-102</button></div>
    <p><button style="font-size:1.05rem;padding:.9rem 2rem" onclick="document.getElementById('hasil').textContent='Mode demo: sirkulasi belum terhubung backend.'">Proses</button> <span id="hasil" class="muted"></span></p>
    <p class="muted">Shortcut: <kbd>Enter</kbd> proses · <kbd>Esc</kbd> bersihkan · <kbd>/</kbd> fokus scan</p></div>
    <div class="card" style="margin-top:1rem"><h2>Sedang Dipinjam ${demoTag}</h2><table><tr><th>Anggota</th><th>Buku</th><th>Status</th></tr>
    ${DEMO_LOANS.filter(l => l.status === 'Dipinjam').map(l => `<tr><td>${esc(l.name)}</td><td>${esc(l.title)}</td><td><span class="pill">${esc(l.status)}</span></td></tr>`).join('')}
    ${DEMO_OVERDUE.map(o => `<tr><td>${esc(o.name)}</td><td>${esc(o.title)}</td><td><span class="pill danger">Terlambat ${o.days} hari</span></td></tr>`).join('')}</table></div>
    <script>function pkMode(m){document.getElementById('tg-pinjam').className=m==='pinjam'?'on':'';document.getElementById('tg-kembali').className=m==='kembali'?'on':'';document.getElementById('scan').focus()}
    document.addEventListener('keydown',function(e){var s=document.getElementById('scan');if(e.key==='/'&&document.activeElement!==s){e.preventDefault();s.focus()}if(e.key==='Escape'){s.value='';s.focus()}})</script>`));
  });
  app.get('/katalog', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const q = String(c.req.query('q') || '').toLowerCase();
    const records = await store.listRecords();
    const real = records.filter(r => !q || (r.title + r.author).toLowerCase().includes(q));
    const demo = DEMO_BOOKS.filter(b => !q || (b.title + b.author + b.cat).toLowerCase().includes(q));
    const card = (title, author, meta, tag) => `<div class="card"><div class="cover">${esc(title.slice(0, 1))}</div><strong>${esc(title)}</strong> ${tag}<br><span class="muted">${esc(author)}</span><br><span class="muted">${esc(meta)}</span></div>`;
    return c.html(layout(g.cfg, g.user, '/katalog', 'Katalog & OPAC', `
    <form method="get" action="/katalog" style="display:flex;gap:.5rem;margin-bottom:1rem"><input name="q" value="${esc(c.req.query('q') || '')}" placeholder="Cari judul, pengarang, kategori…"><button style="flex:0 0 auto">Cari</button></form>
    <div class="bookgrid">${real.map(r => card(r.title, r.author, 'Koleksi nyata · ' + r.kind, '')).join('')}${demo.map(b => card(b.title, b.author, `${b.cat} · ${b.shelf} · Tersedia ${b.stock} · ${b.code}`, demoTag)).join('')}</div>
    ${real.length + demo.length === 0 ? '<p class="muted">Tidak ada hasil.</p>' : ''}`));
  });
  app.get('/anggota', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    return c.html(layout(g.cfg, g.user, '/anggota', 'Anggota', `
    <div class="card"><h2>Daftar Anggota ${demoTag}</h2>
    <p><button onclick="document.getElementById('tambah').hidden=!document.getElementById('tambah').hidden">+ Tambah Anggota</button></p>
    <div id="tambah" hidden><label>Nama <input placeholder="Nama anggota"></label><label>Jenis <select><option>Pemda</option><option>Sekolah</option><option>Umum</option></select></label><label>Telepon <input placeholder="08…"></label><p class="muted">Mode demo: belum tersimpan ke backend.</p></div>
    <table><tr><th>ID</th><th>Nama</th><th>Jenis</th><th>Pinjaman Aktif</th><th>Status</th></tr>
    ${DEMO_MEMBERS.map(m => `<tr><td>${m.id}</td><td>${esc(m.name)}</td><td>${esc(m.type)}</td><td>${m.loans}</td><td><span class="pill${m.status === 'Terlambat' ? ' danger' : ''}">${esc(m.status)}</span></td></tr>`).join('')}</table></div>`));
  });
  app.get('/laporan', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const max = Math.max(...DEMO_CATEGORIES.map(([, n]) => n));
    return c.html(layout(g.cfg, g.user, '/laporan', 'Laporan', `
    <div class="cards">${[['Kunjungan', '3.842'], ['Peminjaman', '1.247'], ['Pengembalian', '1.189'], ['Keterlambatan', '58']].map(([l, n]) => `<div class="card"><div class="num">${n}</div><div class="lbl">${l} bulan ini ${demoTag}</div></div>`).join('')}</div>
    <div class="grid2"><div class="card"><h2>Peminjaman per Kategori ${demoTag}</h2>
    ${DEMO_CATEGORIES.map(([cat, n]) => `<div class="bar-row"><span>${esc(cat)}</span><div class="bar"><i style="width:${Math.round(n / max * 100)}%"></i></div><strong>${n}</strong></div>`).join('')}</div>
    <div class="card"><h2>Keterlambatan ${demoTag}</h2><table>${DEMO_OVERDUE.map(o => `<tr><td>${esc(o.name)}</td><td>${esc(o.title)}</td><td><span class="pill danger">${o.days} hari</span></td></tr>`).join('')}</table>
    <p><a class="btn ghost" href="/api/backup">Cadangkan (backup nyata)</a> <button class="ghost" onclick="window.print()">Cetak</button></p></div></div>`));
  });
  app.get('/pengaturan', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    return c.html(layout(g.cfg, g.user, '/pengaturan', 'Pengaturan & Profil', `
    <div class="grid2"><div class="card"><h2>Profil Perpustakaan</h2>
    <label>Nama perpustakaan <input value="${esc(g.cfg.libraryName)}" readonly></label>
    <p><strong>Jenis Perpustakaan</strong></p><div class="profilecards">
    ${PROFILES.map(p => `<label><input type="radio" name="profile" value="${p}"${p === g.cfg.profile ? ' checked' : ''} disabled><strong>${PROFILE_LABEL[p]}</strong><br><span class="muted">${PROFILE_DESC[p]}</span></label>`).join('')}
    </div><p class="muted">Profil dipilih saat instalasi; ganti profil belum diaktifkan (preset saja, data pinjaman tidak boleh hilang).</p></div>
    <div class="card"><h2>Aturan Peminjaman ${demoTag}</h2>
    <label>Masa pinjam (hari) <input type="number" value="14"></label>
    <label>Denda per hari (Rp) <input type="number" value="1000"></label>
    <label><input type="checkbox" style="width:auto" onchange="pkTheme()"> Mode gelap</label>
    <label><input type="checkbox" style="width:auto" checked> Pengingat otomatis</label>
    <h2>Akun Admin</h2><p><span class="avatar">${esc(g.user.slice(0, 2).toUpperCase())}</span><strong>${esc(g.user)}</strong></p>
    <p><a class="btn ghost" href="/api/backup">Unduh backup</a></p></div></div>`));
  });
  app.get('/api/records', async c => await sessionUser(c) ? c.json(await store.listRecords()) : c.text('unauthorized', 401));
  app.post('/api/records', async c => { if (!await sessionUser(c)) return c.text('unauthorized', 401); const gen = store.generation ?? 0;
    const b = await c.req.json().catch(() => null); if (!await sessionUser(c)) return c.text('unauthorized', 401); if (!b || typeof b.title !== 'string' || !b.title.trim() || typeof b.author !== 'string' || !b.author.trim()) return c.text('invalid', 400);
    try { return c.json(await store.addRecord({ title: b.title.trim(), author: b.author.trim(), kind: typeof b.kind === 'string' && b.kind.trim() ? b.kind : 'book' }, gen), 201); } catch (e) { return c.text(e.code === 'STALE' ? 'stale generation' : 'storage error', e.code === 'STALE' ? 409 : 500); } });
  app.get('/api/backup', async c => await sessionUser(c) ? c.json({ exportedAt: new Date().toISOString(), data: await store.exportAll() }) : c.text('unauthorized', 401));
  app.post('/api/restore', async c => { if (!await sessionUser(c)) return c.text('unauthorized', 401); const gen = store.generation ?? 0;
    const b = await c.req.json().catch(() => null); if (!await sessionUser(c)) return c.text('unauthorized', 401);
    try { validateBackup(b?.data || b); } catch { return c.text('backup tidak valid', 400); }
    try { await store.importAll(b?.data || b, gen); } catch (e) { return c.text(e.code === 'STALE' ? 'stale generation' : 'storage error', e.code === 'STALE' ? 409 : 500); }
    return c.json({ ok: true, records: (await store.listRecords()).length }); });
  return app;
}
