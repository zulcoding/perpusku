import { createHash } from 'node:crypto';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { backupVersion, circulationRevision, validateBackup, verifyPw } from './store.js';
import { backupHome, backupPreview } from './backup-ui.js';
import { esc, shell } from './ui.js';

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
const MULTIPART_OVERHEAD = 64 * 1024;
const VALID_FOR = 15 * 60;
const RECEIPT = 'perpusku_backup';
const TOO_LARGE = 'Berkas cadangan terlalu besar. Ukuran maksimal 10 MiB.';
const PROFILE = 'Jenis perpustakaan pada cadangan berbeda. Pemulihan hanya menerima cadangan dengan jenis yang sama.';
const STALE = 'Berkas atau data berubah, atau pratinjau kedaluwarsa. Unduh data terbaru dan ulangi pratinjau.';

// Bound the actual stream as well as Content-Length before parsing JSON or multipart.
async function readLimited(req, limit) {
  if (Number(req.headers.get('content-length')) > limit) return null;
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

function parseBackup(bytes) {
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const data = validateBackup(body?.data ?? body);
  return { body, data, legacy: !Object.hasOwn(data, 'members') };
}

export function registerBackupRoutes(app, { store, guard, sessionSnapshot, sessionCookie, layout, sign, matchesSignature, production }) {
  const cookieOptions = c => ({
    ...sessionCookie(c), path: '/cadangan', sameSite: 'Strict',
  });
  const page = (c, g, content, status = 200) => c.html(layout(g.cfg, g.user, '/pengaturan',
    'Cadangan dan pemulihan', 'Simpan salinan data perpustakaan atau pulihkan cadangan yang sudah ada.',
    `<div id="recovery" tabindex="-1">${content}</div>`), status);
  const error = (c, g, message, status) => page(c, g, `<p class="notice danger" role="alert">${esc(message)}</p>
    <a class="btn ghost" href="/cadangan">Kembali ke cadangan</a>`, status);

  // Proofs contain only an expiry and a signature. No file or personal data
  // goes into a URL, hidden form, temporary file or process-local cache.
  const signature = (g, expiry, purpose, version, digest) => sign(g.cfg.appSecret, JSON.stringify([
    'backup', purpose, g.user, g.fence, circulationRevision(g.cfg), expiry, version, digest,
  ]));
  function issue(g, purpose, version, digest) {
    const expiry = String(Date.now() + VALID_FOR * 1000);
    return `${expiry}.${signature(g, expiry, purpose, version, digest)}`;
  }
  function valid(proof, g, purpose, version, digest) {
    if (typeof proof !== 'string' || proof.length > 100) return false;
    const [expiry, sig, extra] = proof.split('.');
    return extra === undefined && Number(expiry) > Date.now() &&
      matchesSignature(sig, signature(g, expiry, purpose, version, digest));
  }
  async function currentExport(g) {
    const data = await store.exportAll();
    // The export omits the live epoch. Re-check the session fence after reading.
    if (data.config.appSecret !== g.cfg.appSecret || (await store.getConfigSnapshot()).gen !== g.fence.gen) return null;
    return data;
  }
  const encode = data => JSON.stringify({ exportedAt: new Date().toISOString(), data });

  app.get('/api/backup', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await sessionSnapshot(c);
    const data = g.user && await currentExport(g);
    if (!data) return c.text('unauthorized', 401);
    const body = encode(data);
    if (c.req.method === 'GET' && Buffer.byteLength(body) <= MAX_BACKUP_BYTES) {
      setCookie(c, RECEIPT, issue(g, 'download', backupVersion(data)), { ...cookieOptions(c), maxAge: VALID_FOR });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    c.header('Content-Disposition', `attachment; filename="perpusku-${stamp}.json"`);
    c.header('Content-Type', 'application/json; charset=UTF-8');
    return c.body(body);
  });
  app.post('/api/restore', async c => {
    c.header('Cache-Control', 'no-store');
    const { user, fence } = await sessionSnapshot(c);
    if (!user) return c.text('unauthorized', 401);
    const bytes = await readLimited(c.req.raw, MAX_BACKUP_BYTES);
    if (!bytes) return c.text(TOO_LARGE, 413);
    let backup;
    try { backup = parseBackup(bytes); } catch { return c.text('backup tidak valid', 400); }
    const { data, legacy, body } = backup;
    if (production && legacy && !(body.data && body.confirmLegacy === true)) {
      return c.text('Cadangan lama akan menghapus seluruh anggota dan riwayat peminjaman. Kirim { data, confirmLegacy: true } untuk menyetujui.', 409);
    }
    try { await store.importAll(data, fence, { signOut: production }); }
    catch (e) {
      if (e.code === 'PROFILE_LOCKED') return c.text(PROFILE, 409);
      if (e.code === 'STALE') return c.text('Sesi atau pengaturan telah berubah. Muat ulang halaman dan coba lagi.', 409);
      throw e;
    }
    return c.json({ ok: true, records: data.records.length });
  });

  app.get('/cadangan', async c => {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c);
    return g.redirect ?? page(c, g, backupHome());
  });
  app.post('/cadangan/pratinjau', c => receive(c, false));
  app.post('/cadangan/pulihkan', c => receive(c, true));

  async function receive(c, commit) {
    c.header('Cache-Control', 'no-store');
    const g = await guard(c);
    if (g.redirect) return g.redirect;
    const fail = (message, status) => error(c, g, message, status);
    const bytes = await readLimited(c.req.raw, MAX_BACKUP_BYTES + MULTIPART_OVERHEAD);
    if (!bytes) return fail(TOO_LARGE, 413);
    const form = await new Response(bytes, { headers: { 'Content-Type': c.req.header('content-type') || '' } })
      .formData().catch(() => null);
    const field = name => form?.getAll(name).length === 1 ? form.get(name) : null;
    const file = field('file');
    if (!file || typeof file === 'string' || !file.size) return fail('Pilih satu berkas cadangan JSON.', 400);
    if (file.size > MAX_BACKUP_BYTES) return fail(TOO_LARGE, 413);
    const contents = await file.arrayBuffer();
    let backup;
    try { backup = parseBackup(contents); }
    catch { return fail('Cadangan tidak valid atau tidak lengkap. Periksa berkas JSON lalu coba lagi.', 400); }
    const { data, legacy, body } = backup;
    if (data.config.profile !== g.cfg.profile) return fail(PROFILE, 409);
    const current = await currentExport(g);
    if (!current) return fail(STALE, 409);
    if (Buffer.byteLength(encode(current)) > MAX_BACKUP_BYTES) {
      return fail('Cadangan data saat ini melebihi 10 MiB. Minta pengelola hosting membantu pemulihan agar data dapat dikembalikan bila perlu.', 413);
    }
    const version = backupVersion(current);
    const digest = createHash('sha256').update(new Uint8Array(contents)).digest('hex');
    const downloaded = valid(getCookie(c, RECEIPT), g, 'download', version);
    if (!commit) {
      return page(c, g, backupPreview({
        current, incoming: data, exportedAt: body.exportedAt, legacy, downloaded,
        preview: issue(g, 'preview', version, digest),
      }));
    }
    if (!valid(field('preview'), g, 'preview', version, digest)) return fail(STALE, 409);
    if (!downloaded || field('saved') !== 'yes') {
      return fail('Unduh dan simpan cadangan terbaru dari peramban ini sebelum memulihkan data.', 409);
    }
    if (field('confirm') !== 'yes' || (legacy && field('confirmLegacy') !== 'yes')) {
      return fail('Centang semua persetujuan untuk melanjutkan pemulihan.', 400);
    }
    const password = field('password');
    const admin = await store.findAdmin(g.user);
    if (!admin || typeof password !== 'string' || !password || !verifyPw(password, admin.passwordHash)) {
      return fail('Kata sandi admin saat ini salah.', 403);
    }
    try { await store.importAll(data, g.fence, { expectedVersion: version, signOut: true }); }
    catch (e) {
      if (e.code === 'PROFILE_LOCKED') return fail(PROFILE, 409);
      if (e.code === 'STALE') return fail(STALE, 409);
      return fail('Pemulihan gagal. Periksa penyimpanan dan data perpustakaan sebelum mencoba lagi.', 500);
    }
    deleteCookie(c, RECEIPT, cookieOptions(c));
    deleteCookie(c, 'session', sessionCookie(c));
    return c.html(shell('Pemulihan berhasil', `<main class="wrap content" id="content"><section class="card">
      <h1>Pemulihan berhasil</h1><p>Semua perangkat telah keluar. Masuk kembali dengan akun admin dari cadangan, lalu periksa koleksi, anggota, dan pinjaman aktif.</p>
      <a href="/login" class="btn primary">Masuk kembali</a></section></main>`, g.cfg.theme));
  }
}
