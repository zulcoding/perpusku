import { Hono } from 'hono';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hashPw, verifyPw, makeStore, validateBackup } from './store.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const page = (title, body) => `<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font-family:system-ui;max-width:720px;margin:2rem auto;padding:0 1rem"><h1>${esc(title)}</h1>${body}</body></html>`;
const PROFILES = ['pemda', 'school', 'small'];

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
  app.get('/health', async c => { const cfg = await store.getConfig(); return c.json({ ok: true, installed: !!cfg.installed, runtime: typeof Bun !== 'undefined' ? 'bun' : 'node' }); });
  app.get('/install', async c => {
    const cfg = await store.getConfig();
    if (cfg.installed) return c.html(page('Sudah terpasang', '<p>Installer terkunci.</p>'), 403);
    return c.html(page('Pasang Perpustakaan', `<p>Preflight: runtime ${typeof Bun !== 'undefined' ? 'Bun' : 'Node'} ${esc(process.version)}, database ${env.DATABASE_URL ? 'MySQL' : 'file lokal (simulasi)'}.</p>
    <form method="post" action="/install">
    <label>Nama perpustakaan <input name="libraryName" required></label><br>
    <label>Profil <select name="profile">${PROFILES.map(p => `<option>${p}</option>`).join('')}</select></label><br>
    <label>Admin <input name="username" required></label><br>
    <label>Password <input name="password" type="password" required minlength="8"></label><br>
    ${env.BOOTSTRAP_SECRET ? '<label>Kode bootstrap <input name="bootstrap" type="password" required></label><br>' : ''}
    <button>Pasang</button></form>`));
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
  app.get('/login', c => c.html(page('Masuk', '<form method="post" action="/login"><label>Admin <input name="username" required></label><br><label>Password <input name="password" type="password" required></label><br><button>Masuk</button></form>')));
  app.post('/login', async c => {
    const f = await c.req.parseBody(); const admin = await store.findAdmin(String(f.username || ''));
    if (!admin || !verifyPw(String(f.password || ''), admin.passwordHash)) return c.text('login gagal', 401);
    const cfg = await store.getConfig();
    c.header('Set-Cookie', `session=${encodeURIComponent(Buffer.from(admin.username).toString('base64url') + '.' + sign(cfg.appSecret, admin.username))}; HttpOnly; Path=/; SameSite=Lax`);
    return c.redirect('/');
  });
  app.get('/', async c => {
    const cfg = await store.getConfig(); if (!cfg.installed) return c.redirect('/install');
    const user = await sessionUser(c); if (!user) return c.redirect('/login');
    const records = await store.listRecords();
    return c.html(page(cfg.libraryName, `<p>Profil: ${esc(cfg.profile)} · Admin: ${esc(user)}</p><ul>${records.map(r => `<li>${esc(r.title)} — ${esc(r.author)}</li>`).join('')}</ul><p><a href="/api/backup">Unduh backup</a></p>`));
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
