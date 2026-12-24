import { activeLoan, CirculationError, isActive, memberCode, newLoanId, resolveCopy } from './circulation.js';
import { circulationView, membersView } from './circulation-ui.js';
import { circulationRevision } from './store.js';

const modeOf = value => value === 'kembali' ? 'kembali' : 'pinjam';
const scanPath = (mode, member) => `/sirkulasi?mode=${mode}${member ? `&member=${encodeURIComponent(member.code)}` : ''}`;
const safeValue = value => typeof value === 'string' ? value.slice(0, 120) : '';
const rescanPreview = () => new CirculationError(409, 'Konfirmasi kedaluwarsa atau data berubah. Pindai ulang buku.');

export function registerCirculationRoutes(app, { store, guard, layout, sign, matchesSignature }) {
  const csrfToken = g => sign(g.cfg.appSecret, JSON.stringify(['circulation-form', g.user, g.fence.sessionEpoch, circulationRevision(g.cfg)]));
  const signPreview = (g, payload) => sign(g.cfg.appSecret, JSON.stringify(['circulation-preview', g.user, g.fence.sessionEpoch, payload]));
  const stale = c => c.text('Sesi atau data berubah. Buka kembali halaman.', 409);
  async function formContext(c) {
    const g = await guard(c);
    if (g.redirect) return g;
    const form = await c.req.parseBody({ all: true }).catch(() => ({}));
    return { g, revision: circulationRevision(g.cfg), form };
  }
  const matchesMember = (snapshot, input) => snapshot.members.find(m => m.code === memberCode(input));
  function renderDesk(c, g, snapshot, opts = {}, status = 200) {
    c.header('Cache-Control', 'no-store');
    if (snapshot.revision !== circulationRevision(g.cfg)) return stale(c);
    return c.html(layout(g.cfg, g.user, '/sirkulasi', 'Peminjaman', 'Catat peminjaman dan pengembalian buku', circulationView({ snapshot, mode: 'pinjam', csrf: csrfToken(g), ...opts })), status);
  }
  async function renderMembers(c, g, opts = {}, status = 200) {
    c.header('Cache-Control', 'no-store');
    const snapshot = await store.circulationSnapshot();
    if (snapshot.revision !== circulationRevision(g.cfg)) return stale(c);
    const added = snapshot.members.find(m => m.id === c.req.query('added'));
    return c.html(layout(g.cfg, g.user, '/anggota', 'Anggota', 'Kelola data anggota perpustakaan', membersView({ snapshot, q: safeValue(c.req.query('q')), csrf: csrfToken(g), added, ...opts })), status);
  }
  function makePreview(g, revision, details) {
    const payload = Buffer.from(JSON.stringify({ ...details, revision, expires: Date.now() + 5 * 60_000 })).toString('base64url');
    return `${payload}.${signPreview(g, payload)}`;
  }
  function readPreview(g, revision, input) {
    if (typeof input !== 'string' || input.length > 1024) throw new CirculationError(403, 'Konfirmasi tidak valid. Pindai ulang buku.');
    const [payload, sig, extra] = input.split('.');
    if (extra !== undefined || !matchesSignature(sig, signPreview(g, payload))) {
      throw new CirculationError(403, 'Konfirmasi tidak valid. Pindai ulang buku.');
    }
    const details = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (details.revision !== revision) throw rescanPreview();
    return details;
  }
  function deskFailure(c, g, snapshot, opts, e) {
    if (!(e instanceof CirculationError)) throw e;
    return renderDesk(c, g, snapshot, { ...opts, error: e.message }, e.status);
  }
  app.get('/sirkulasi', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const snapshot = await store.circulationSnapshot();
    const mode = modeOf(c.req.query('mode'));
    const member = mode === 'pinjam' && matchesMember(snapshot, c.req.query('member'));
    const result = snapshot.loans.find(l => l.id === c.req.query('transaksi') && (mode === 'kembali' ? l.returnedAt !== null : l.memberId === member?.id));
    const notFound = mode === 'pinjam' && c.req.query('member') && !member;
    const overdueOnly = c.req.query('filter') === 'terlambat';
    const returnId = c.req.query('pinjaman');
    if (mode === 'kembali' && returnId) {
      const loan = snapshot.loans.find(l => l.id === returnId && isActive(l));
      const record = loan && snapshot.records.find(r => r.id === loan.recordId);
      if (!record) return renderDesk(c, g, snapshot, { mode, error: 'Pinjaman aktif tidak ditemukan. Muat ulang daftar pinjaman.' }, 404);
      // Select the listed loan, not whatever loan may now use its copy code.
      const token = makePreview(g, snapshot.revision, { mode, loanId: loan.id });
      return renderDesk(c, g, snapshot, { mode, preview: { record, copyNumber: loan.copyNumber, loan }, token });
    }
    return renderDesk(c, g, snapshot, { mode, member, result, overdueOnly, error: notFound ? 'Anggota tidak ditemukan.' : '' }, notFound ? 404 : 200);
  });
  app.post('/sirkulasi/pindai', async c => {
    const { g, revision, form, redirect } = await formContext(c); if (redirect) return redirect;
    if (!matchesSignature(form.csrf, csrfToken(g))) return c.text('Permintaan tidak valid. Buka kembali halaman.', 403);
    if (!['pinjam', 'kembali'].includes(form.mode)) return c.text('Jenis transaksi tidak valid.', 400);
    const mode = form.mode;
    const snapshot = await store.circulationSnapshot();
    if (snapshot.revision !== revision) return stale(c);
    const member = mode === 'pinjam' && matchesMember(snapshot, form.member);
    try {
      if (mode === 'pinjam' && !member) throw new CirculationError(404, 'Anggota tidak ditemukan.');
      if (mode === 'pinjam' && form.book === undefined) return c.redirect(scanPath(mode, member), 303);
      const { record, copyNumber } = resolveCopy(snapshot.records, form.book, { returning: mode === 'kembali' });
      const active = activeLoan(snapshot.loans, record.id, copyNumber);
      if (mode === 'pinjam' && active) throw new CirculationError(409, 'Eksemplar ini sedang dipinjam.');
      if (mode === 'kembali' && !active) throw new CirculationError(409, 'Tidak ada pinjaman aktif untuk eksemplar ini.');
      const copyVersion = snapshot.loans.filter(l => l.recordId === record.id && l.copyNumber === copyNumber).length;
      const token = makePreview(g, revision, mode === 'pinjam' ? { mode, loanId: newLoanId(), memberId: member.id, memberCode: member.code, recordId: record.id, copyNumber, copyVersion } : { mode, loanId: active.id });
      return renderDesk(c, g, snapshot, { mode, member, preview: { record, copyNumber, loan: active }, token });
    } catch (e) { return deskFailure(c, g, snapshot, { mode, member }, e); }
  });
  app.post('/sirkulasi', async c => {
    const { g, revision, form, redirect } = await formContext(c); if (redirect) return redirect;
    let details;
    try {
      details = readPreview(g, revision, form.preview);
      // Keep verified scan context on expiry, but require a fresh confirmation to write.
      if (details.expires <= Date.now()) throw rescanPreview();
      const checkout = details.mode === 'pinjam';
      const loan = checkout ? await store.checkout(details, revision, g.fence) : await store.checkin(details.loanId, revision, g.fence);
      return c.redirect(`${scanPath(details.mode, checkout && { code: details.memberCode })}&transaksi=${encodeURIComponent(loan.id)}`, 303);
    } catch (e) {
      if (e.code === 'STALE') return stale(c);
      const snapshot = await store.circulationSnapshot();
      const member = snapshot.members.find(m => m.id === details?.memberId);
      return deskFailure(c, g, snapshot, { mode: details?.mode || 'pinjam', member }, e);
    }
  });
  app.get('/anggota', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    return renderMembers(c, g);
  });
  app.post('/anggota', async c => {
    const { g, revision, form, redirect } = await formContext(c); if (redirect) return redirect;
    if (!matchesSignature(form.csrf, csrfToken(g))) return c.text('Permintaan tidak valid. Buka kembali halaman.', 403);
    try {
      const member = await store.createMember(form, revision, g.fence);
      return c.redirect(`/anggota?added=${encodeURIComponent(member.id)}`, 303);
    } catch (e) {
      if (e.code === 'STALE') return stale(c);
      if (!(e instanceof CirculationError)) throw e;
      return renderMembers(c, g, { error: e.message, input: { code: safeValue(form.code), name: safeValue(form.name) } }, e.status);
    }
  });
}
