import { copyCode, labelCode, copiesOf, copyStatusOf, isActive, LOAN_DAYS } from './circulation.js';
import { ITEM_CODE_PATTERN } from './item-import.js';
import { isDemoRecord } from './demo-record.js';
import { dateLabel, esc, icon, numberLabel } from './ui.js';

export function circulationView({ snapshot, mode, member, preview, token, csrf, error, result, overdueOnly }) {
  const { records, members, loans } = snapshot;
  const byBook = new Map(records.map(r => [r.id, r]));
  const byMember = new Map(members.map(m => [m.id, m]));
  const checkout = mode === 'pinjam';
  const modeHref = `/sirkulasi?mode=${mode}`;
  const showScan = !checkout || member;
  const person = member || (preview?.loan && byMember.get(preview.loan.memberId));
  const resultMember = result && byMember.get(result.memberId);
  const active = loans.filter(isActive).sort((a, b) => b.loanedAt.localeCompare(a.loanedAt));
  const now = new Date().toISOString();
  const overdue = active.filter(l => l.dueAt < now);
  const listHref = `${modeHref}${member ? `&amp;member=${encodeURIComponent(member.code)}` : ''}`;
  const recentReturns = loans.filter(l => !isActive(l) && (!checkout || !member || l.memberId === member.id))
    .sort((a, b) => b.returnedAt.localeCompare(a.returnedAt)).slice(0, 20);
  const row = (l, withAction) => {
    const borrower = byMember.get(l.memberId);
    const status = !isActive(l) ? `<span class="badge">Kembali ${dateLabel(l.returnedAt)} WIB</span>` : l.dueAt < now ? '<span class="badge warn">Terlambat</span>' : '<span class="badge accent">Dipinjam</span>';
    return `<tr><td><strong>${esc(byBook.get(l.recordId)?.title)}</strong><small class="row-meta mono">${esc(labelCode(byBook.get(l.recordId), l.copyNumber))}</small></td><td>${borrower ? `${esc(borrower.name)}<small class="row-meta mono">${esc(borrower.code)}</small>` : ''}</td><td>${dateLabel(l.dueAt)}</td><td>${status}</td>${withAction ? `<td><a class="btn ghost" href="/sirkulasi?mode=kembali&amp;pinjaman=${encodeURIComponent(l.id)}#konfirmasi">Kembalikan</a></td>` : ''}</tr>`;
  };
  const loanSection = (id, title, entries, empty, withAction = false) => `<section class="card desk-history" aria-labelledby="${id}"><div class="section-head"><h3 id="${id}">${title}</h3><span class="badge">${numberLabel(entries.length)} transaksi</span></div>
    ${withAction ? `<nav class="toolbar" aria-label="Filter pinjaman aktif"><a class="btn ${overdueOnly ? 'ghost' : 'primary'}" href="${listHref}#${id}"${overdueOnly ? '' : ' aria-current="true"'}>Semua aktif</a><a class="btn ${overdueOnly ? 'primary' : 'ghost'}" href="${listHref}&amp;filter=terlambat#${id}"${overdueOnly ? ' aria-current="true"' : ''}>Terlambat (${numberLabel(overdue.length)})</a></nav>` : ''}
    ${entries.length ? `<div class="table-wrap long-table" tabindex="0" role="region" aria-labelledby="${id}"><table><thead><tr><th scope="col">Buku</th><th scope="col">Anggota</th><th scope="col">Jatuh Tempo (WIB)</th><th scope="col">Status</th>${withAction ? '<th scope="col">Aksi</th>' : ''}</tr></thead><tbody>${entries.map(l => row(l, withAction)).join('')}</tbody></table></div>` : `<p class="text2">${empty}</p>`}</section>`;
  const step = preview ? 3 : checkout && !member ? 1 : 2;
  const steps = checkout ? ['Anggota', 'Buku', 'Konfirmasi'] : ['Buku', 'Konfirmasi'];
  const stepNow = checkout ? step : preview ? 2 : 1;
  const stepBar = `<ol class="desk-steps" aria-label="Tahap transaksi">${steps.map((label, i) =>
    `<li${i + 1 === stepNow ? ' aria-current="step"' : ''} class="${i + 1 < stepNow ? 'done' : i + 1 === stepNow ? 'now' : ''}"><span>${i + 1}</span>${label}</li>`).join('')}</ol>`;
  const memberStrip = person && !preview ? `<div class="desk-member"><span class="avatar">${icon('users')}</span><span><strong>${esc(person.name)}</strong><small class="mono">${esc(person.code)} · ${active.filter(l => l.memberId === person.id).length} pinjaman aktif</small></span>${checkout ? '<a class="btn ghost" href="/sirkulasi?mode=pinjam">Ganti Anggota</a>' : ''}</div>` : '';
  // Known scan values for camera competition (Dot #75 follow-up): a code
  // this library actually issued must outrank a foreign barcode in the
  // same frame. Staff-only page; values are already visible in Katalog.
  const jsonForScript = value => JSON.stringify(value).replace(/</g, '\\u003c');
  // Eligibility mirrors resolveCopy: only values the desk can actually
  // resolve compete as known. A multi-copy/ambiguous ISBN identifies a
  // title, not a copy, so it must never block its own copy label.
  const eligible = records.filter(r => r.kind === 'book' && (!checkout || !isDemoRecord(r)));
  const knownCopyScans = jsonForScript([...new Set(eligible.flatMap(r => (r.copyCodes ?? []).map(c => String(c).toUpperCase())))]);
  const isbnCounts = new Map();
  for (const r of eligible) if (r.isbn) { const k = String(r.isbn).replace(/[\s-]/g, '').toUpperCase(); isbnCounts.set(k, [...(isbnCounts.get(k) ?? []), r]); }
  const knownIsbnScans = jsonForScript([...isbnCounts].filter(([, rs]) => rs.length === 1 && copiesOf(rs[0]) === 1).map(([k]) => k));
  const knownRecordCopies = jsonForScript(Object.fromEntries(eligible.map(r => [r.id, copiesOf(r)])));
  const knownMemberScans = jsonForScript(members.map(m => String(m.code).toUpperCase()));
  // Resolved-copy identity per known value, so a single-copy book's ISBN
  // and its own label in one frame dedupe instead of blocking each other.
  const labelIdentities = {}, isbnIdentities = {};
  for (const r of eligible) (r.copyCodes ?? []).forEach((c, i) => { labelIdentities[String(c).toUpperCase()] = `${r.id}:${i + 1}`; });
  for (const [k, rs] of isbnCounts) if (rs.length === 1 && copiesOf(rs[0]) === 1) isbnIdentities[k] = `${rs[0].id}:1`;
  const knownLabelIdentities = jsonForScript(labelIdentities);
  const knownIsbnIdentities = jsonForScript(isbnIdentities);
  return `
    <div class="page-intro"><div><h2>Meja Sirkulasi</h2><p>Pindai dengan kamera, pemindai USB, atau ketik kode, lalu tekan Enter.</p></div><span class="badge accent">Masa pinjam ${LOAN_DAYS} hari</span></div>
    ${error ? `<div class="notice danger" role="alert">${esc(error)}</div>` : ''}
    ${result ? `<div class="notice desk-result" role="status"><strong>${checkout ? 'Peminjaman tercatat.' : 'Pengembalian tercatat.'}</strong> ${esc(byBook.get(result.recordId)?.title)} <span class="mono">${esc(labelCode(byBook.get(result.recordId), result.copyNumber))}</span>${resultMember ? ` • ${esc(resultMember.name)} (<code>${esc(resultMember.code)}</code>)` : ''}${checkout && result.dueAt ? ` · Jatuh tempo ${dateLabel(result.dueAt)} WIB` : ''}${checkout && resultMember ? `<span class="desk-next"><a class="btn primary" href="/sirkulasi?mode=pinjam&amp;member=${encodeURIComponent(resultMember.code)}">Pinjam Buku Berikutnya</a><a class="btn ghost" href="/sirkulasi?mode=pinjam">Selesai / Ganti Anggota</a></span>` : ''}</div>` : ''}
    <div class="grid-wide desk-grid"><section class="card">
      <nav class="seg" aria-label="Jenis transaksi"><a href="/sirkulasi?mode=pinjam"${checkout ? ' aria-current="page"' : ''}>${icon('book')} Peminjaman Baru</a><a href="/sirkulasi?mode=kembali"${!checkout ? ' aria-current="page"' : ''}>${icon('check')} Pengembalian</a></nav>
      ${stepBar}${memberStrip}
      ${preview ? `<div class="scan-box desk-confirm" id="konfirmasi" tabindex="-1"><span class="scan-icon">${icon(checkout ? 'book' : 'check')}</span><p class="eyebrow">Periksa sebelum menyimpan</p><h3>${esc(preview.record.title)}</h3><p class="mono scan-code">${esc(labelCode(preview.record, preview.copyNumber))}</p><dl class="desk-confirm-grid"><div><dt>Anggota</dt><dd>${esc(person?.name)}</dd></div><div><dt>Kode kartu</dt><dd class="mono">${esc(person?.code)}</dd></div><div><dt>${preview.loan ? 'Jatuh tempo' : 'Masa pinjam'}</dt><dd>${preview.loan ? `${dateLabel(preview.loan.dueAt)} WIB` : `${LOAN_DAYS} hari`}</dd></div></dl><form method="post" action="/sirkulasi"><input type="hidden" name="preview" value="${esc(token)}"><button class="primary">${checkout ? 'Konfirmasi Peminjaman' : 'Konfirmasi Pengembalian'}</button> <a class="btn ghost" href="${modeHref}${member ? `&amp;member=${encodeURIComponent(member.code)}` : ''}">Pindai Ulang</a></form></div>` : `
      <form class="scan-box" method="post" action="/sirkulasi/pindai"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="mode" value="${mode}">${member ? `<input type="hidden" name="member" value="${esc(member.code)}">` : ''}
        <span class="scan-icon">${icon('scan')}</span><label for="scan">${showScan ? 'Pindai Barcode Buku' : 'Pindai Kartu Anggota'}</label>
        <p class="hint">${showScan ? 'Gunakan kode eksemplar dari Katalog atau ISBN untuk judul dengan satu eksemplar.' : 'Masukkan kode kartu anggota yang terdaftar untuk memulai.'}</p>
        <input class="scan-input" id="scan" name="${showScan ? 'book' : 'member'}" placeholder="Pindai / ketik kode" maxlength="${showScan ? 96 : 64}" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus>
        <div style="display:flex;gap:.6rem;justify-content:center;flex-wrap:wrap"><button class="primary">${icon('scan')} ${showScan ? 'Periksa Buku' : 'Periksa Anggota'}</button>
        <button class="ghost" type="button" id="camera-scan">${icon('scan')} Scan pakai kamera</button></div>
        <div class="camera-box" id="camera-box" style="position:relative;margin-top:1rem" hidden><video id="camera-video" playsinline muted aria-label="Pratinjau kamera pemindai"></video><div style="position:absolute;inset:12% 18% auto;height:55%;border:3px solid var(--accent);border-radius:14px;pointer-events:none" aria-hidden="true"></div>
        <p class="hint" id="camera-status" role="status">Arahkan kamera ke QR atau barcode.</p>
        <button class="ghost" type="button" id="camera-stop">Tutup kamera</button></div>
        <div class="shortcuts"><span><kbd>Enter</kbd> periksa</span><span><kbd>/</kbd> fokus pindai</span><span><kbd>Esc</kbd> bersihkan</span></div>
      </form>`}
    </section><aside class="card desk-context">
      <div class="section-head"><h3>${person ? 'Anggota Transaksi' : checkout ? 'Siapkan Anggota' : 'Pengembalian Buku'}</h3></div>
      ${person ? `<div class="member-cell"><span class="avatar">${icon('users')}</span><span><strong>${esc(person.name)}</strong><small class="mono">${esc(person.code)}</small></span></div><p class="text2">${active.filter(l => l.memberId === person.id).length} eksemplar sedang dipinjam.</p>${checkout ? '<a class="btn ghost" href="/sirkulasi?mode=pinjam">Ganti Anggota</a>' : ''}` : checkout ? `<p class="text2">${members.length ? 'Cari nama atau kode kartu di daftar anggota.' : 'Belum ada anggota. Buat kartu anggota sebelum meminjamkan buku.'}</p><a class="btn ghost" href="/anggota">${members.length ? 'Cari Anggota' : 'Tambah Anggota'} ${icon('arrow')}</a>` : '<p class="text2">Tidak perlu memindai kartu anggota. Kode eksemplar akan menemukan pinjaman aktifnya.</p>'}
      <div class="desk-help"><a href="/katalog">Lihat kode eksemplar di Katalog ${icon('arrow')}</a></div>
    </aside></div>
    ${loanSection('active-loans-title', overdueOnly ? 'Pinjaman Terlambat' : 'Pinjaman Aktif', overdueOnly ? overdue : active, overdueOnly ? 'Tidak ada pinjaman terlambat.' : 'Tidak ada pinjaman aktif.', true)}
    ${overdueOnly ? '' : loanSection('returned-loans-title', checkout && member ? 'Riwayat Pengembalian Anggota' : 'Pengembalian Terbaru', recentReturns, 'Belum ada pengembalian untuk ditampilkan.')}
    <script>
      const scan = document.getElementById('scan');
      if (scan) document.addEventListener('keydown', event => {
        if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
        if (event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable]')) {
          event.preventDefault(); scan.focus();
        } else if (event.key === 'Escape' && event.target === scan) scan.value = '';
      });

      // Camera QR/barcode scan: native BarcodeDetector only, no external lib.
      // Detect fills the code and submits the pindai form; loan/return still
      // needs the explicit confirmation screen, never auto-confirmed.
      const camBtn = document.getElementById('camera-scan');
      if (camBtn && scan) {
        const box = document.getElementById('camera-box'), video = document.getElementById('camera-video');
        const status = document.getElementById('camera-status'), stopBtn = document.getElementById('camera-stop');
        let stream = null, timer = null, done = false, generation = 0;
        // Single-line input strips CR/LF on assignment, so a multiline QR
        // could silently become a different member/copy code. Reject any
        // control character (and overlength) instead of submitting a
        // mutated value.
        const scanValueOk = (value, limit) => value.length <= limit && !/[\\u0000-\\u001f\\u007f]/.test(value);
        // Only shapes the active field can resolve may compete: a publisher
        // URL QR on a book cover must not outrank the ISBN beside it, and a
        // book code must not fill the member field (or vice versa).
        const scanShapeOk = (value, field) => field === 'member'
          ? /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)
          : /^[A-Za-z0-9_-]+:[1-9][0-9]*$/.test(value)
            || /^(?:[0-9]{9}[0-9Xx]|[0-9]{13})$/.test(value.replace(/[\\s-]/g, ''))
            || (${records.some(record => record.copyCodes?.length)} && ${ITEM_CODE_PATTERN}.test(value));
        const knownCopyScans = new Set(${knownCopyScans});
        const knownIsbnScans = new Set(${knownIsbnScans});
        const knownRecordCopies = ${knownRecordCopies};
        const knownMemberScans = new Set(${knownMemberScans});
        const knownLabelIdentities = ${knownLabelIdentities};
        const knownIsbnIdentities = ${knownIsbnIdentities};
        const knownScan = (value, field) => {
          if (field === 'member') return knownMemberScans.has(value.toUpperCase());
          if (knownCopyScans.has(value.toUpperCase())) return true;
          // ISBN lookup is separator-insensitive but ISBN-shaped only, so
          // a foreign label like E-019 never folds onto issued E019.
          const isbn = value.replace(/[\\s-]/g, '').toUpperCase();
          if (/^(?:[0-9]{9}[0-9X]|[0-9]{13})$/.test(isbn) && knownIsbnScans.has(isbn)) return true;
          const sep = value.lastIndexOf(':');
          if (sep <= 0) return false;
          const copies = knownRecordCopies[value.slice(0, sep)];
          const ordinal = value.slice(sep + 1);
          return Number.isInteger(copies) && /^[1-9][0-9]*$/.test(ordinal) && Number(ordinal) <= copies;
        };
        // A known library/member code wins the frame: foreign barcodes
        // beside it never block or outrank it. Unknown-only frames keep
        // the old behavior (submit; server answers not-found).
        const scanIdentity = (value, field) => {
          if (field === 'member') return value.toUpperCase();
          if (knownLabelIdentities[value.toUpperCase()]) return knownLabelIdentities[value.toUpperCase()];
          const isbn = value.replace(/[\\s-]/g, '').toUpperCase();
          if (/^(?:[0-9]{9}[0-9X]|[0-9]{13})$/.test(isbn) && knownIsbnIdentities[isbn]) return knownIsbnIdentities[isbn];
          return value;
        };
        const preferKnownScans = (values, field) => {
          const known = values.filter(value => knownScan(value, field));
          if (!known.length) return values;
          const byIdentity = new Map();
          for (const value of known) {
            const id = scanIdentity(value, field);
            const prior = byIdentity.get(id);
            // Prefer the copy label over the ISBN for the same copy.
            if (!prior || (/^[0-9]{13}$/.test(prior.replace(/[\\s-]/g, '')) && !/^[0-9]{13}$/.test(value.replace(/[\\s-]/g, '')))) byIdentity.set(id, value);
          }
          return [...byIdentity.values()];
        };
        // Frame selection: known codes compete only with each other
        // (identity-deduped); retail rank filtering applies only to
        // unknown-only frames, so a known retail-shaped label is never
        // silently dropped beside another known copy (Sol PR#76 R4).
        const selectScanValues = (codes, field) => {
          const known = codes.filter(code => knownScan(code.value, field));
          if (known.length) return preferKnownScans(known.map(code => code.value), field);
          const rank = code => /^(qr_code|code_128|code_39)$/.test(code.format) ? 0
            : code.format === 'ean_13' && /^97[89]/.test(code.value) ? 1 : 2;
          const ranked = [...codes].sort((a, b) => rank(a) - rank(b));
          const usable = ranked.some(code => rank(code) < 2) ? ranked.filter(code => rank(code) < 2) : ranked;
          return usable.map(code => code.value);
        };
        const checksumOk = (format, value) => {
          if (!/^(ean_13|ean_8|upc_a)$/.test(format) || !/^\\d+$/.test(value)) return true;
          const digits = [...value].map(Number), check = digits.pop();
          const weights = format === 'ean_13' ? [1, 3] : [3, 1];
          const sum = digits.reduce((total, d, i) => total + d * weights[i % 2], 0);
          return (10 - (sum % 10)) % 10 === check;
        };
        const stopCamera = () => {
          generation++; done = true;
          if (timer) clearInterval(timer); timer = null;
          if (stream) stream.getTracks().forEach(track => track.stop()); stream = null;
          video.srcObject = null; box.hidden = true; camBtn.disabled = false;
        };
        stopBtn.addEventListener('click', stopCamera);
        addEventListener('pagehide', stopCamera);
        camBtn.addEventListener('click', async () => {
          if (camBtn.disabled) return;
          camBtn.disabled = true;
          const gen = ++generation;
          box.hidden = false; done = false;
          if (!isSecureContext) { status.textContent = 'Scan kamera butuh HTTPS atau localhost. Pakai pemindai USB atau ketik kode.'; camBtn.disabled = false; return; }
          if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
            status.textContent = 'Browser ini belum mendukung scan kamera (coba Chrome Android). Pakai pemindai USB atau ketik kode.'; camBtn.disabled = false; return;
          }
          try {
            const wanted = ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a'];
            const supported = await BarcodeDetector.getSupportedFormats();
            if (gen !== generation) return;
            const formats = wanted.filter(format => supported.includes(format));
            if (!formats.length) { status.textContent = 'Format QR/barcode tidak didukung browser ini. Pakai pemindai USB atau ketik kode.'; camBtn.disabled = false; return; }
            const detector = new BarcodeDetector({ formats });
            const pending = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
            if (gen !== generation) { pending.getTracks().forEach(track => track.stop()); return; }
            stream = pending;
            video.srcObject = stream; await video.play();
            if (gen !== generation) return;
            status.textContent = 'Arahkan kamera ke QR atau barcode.';
            let detecting = false;
            timer = setInterval(async () => {
              if (done || detecting || gen !== generation || video.readyState < 2) return;
              detecting = true;
              try {
                const found = await detector.detect(video);
                // Stop/close during detect wins: never submit after close.
                if (done || gen !== generation) return;
                const limit = scan.maxLength > 0 ? scan.maxLength : 96;
                const shaped = found
                  .filter(code => { const v = code.rawValue?.trim(); return v && scanValueOk(v, limit) && scanShapeOk(v, scan.name) && checksumOk(code.format, v); })
                  .map(code => ({ format: code.format, value: code.rawValue.trim() }));
                const distinct = [...new Set(selectScanValues(shaped, scan.name))];
                if (distinct.length > 1) {
                  status.textContent = 'Beberapa kode terdeteksi sekaligus. Arahkan kamera ke satu kode saja.';
                  return;
                }
                const hit = distinct[0];
                if (!hit) {
                  if (found.some(code => { const v = code.rawValue?.trim(); return v && !scanValueOk(v, limit); })) status.textContent = 'Kode terdeteksi tidak valid atau terlalu panjang, tidak dipakai. Pakai pemindai USB atau ketik kode.';
                  return;
                }
                done = true;
                scan.value = hit;
                stopCamera();
                scan.form.requestSubmit();
              } catch { /* frame belum terbaca, lanjut */ } finally { detecting = false; }
            }, 250);
          } catch (error) {
            if (gen !== generation) return;
            stopCamera(); box.hidden = false;
            status.textContent = error?.name === 'NotAllowedError'
              ? 'Izin kamera ditolak. Izinkan kamera di browser, atau pakai pemindai USB / ketik kode.'
              : 'Kamera tidak tersedia di perangkat ini. Pakai pemindai USB atau ketik kode.';
          }
        });
      }
    </script>`;
}

export function membersView({ snapshot, q, csrf, error, added, input }) {
  const { members, loans } = snapshot;
  const needle = q.trim().toLowerCase();
  const activeCounts = new Map();
  for (const loan of loans) if (isActive(loan)) activeCounts.set(loan.memberId, (activeCounts.get(loan.memberId) || 0) + 1);
  const matches = members.filter(m => !needle || m.name.toLowerCase().includes(needle) || m.code.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name, 'id'));
  return `<div class="page-intro"><div><h2>Anggota Perpustakaan</h2><p>Daftarkan nama dan kode kartu agar anggota dapat meminjam buku.</p></div><div class="action-row"><a class="btn ghost" href="/cetak/kartu-anggota">Cetak Kartu Anggota</a></div></div>
    ${error ? `<div class="notice danger" role="alert">${esc(error)}</div>` : ''}
    ${added ? `<div class="notice" role="status">Anggota <strong>${esc(added.name)}</strong> berhasil ditambahkan.</div>` : ''}
    <details class="card member-add"${!members.length || error ? ' open' : ''}><summary>+ Tambah Anggota</summary>
      <form method="post" action="/anggota"><input type="hidden" name="csrf" value="${esc(csrf)}"><div class="form-grid">
        <div class="field"><label for="member-name">Nama lengkap</label><input id="member-name" name="name" required maxlength="120" value="${esc(input?.name)}"></div>
        <div class="field"><label for="member-code">Kode kartu</label><input id="member-code" class="mono" name="code" required maxlength="64" value="${esc(input?.code)}" placeholder="Mis. AG-001" aria-describedby="member-hint"><p class="hint" id="member-hint">Huruf A–Z, angka, tanda - atau _.</p></div>
      </div><button class="primary">Simpan Anggota</button></form></details>
    <section class="card"><div class="section-head"><h3>Daftar Anggota</h3><span class="badge">${matches.length} anggota</span></div>
      <form class="toolbar" method="get" action="/anggota"><div class="search">${icon('search')}<input name="q" maxlength="120" aria-label="Cari anggota" placeholder="Nama atau kode kartu" value="${esc(q)}"></div><button class="primary">Cari</button></form>
      ${matches.length ? `<div class="table-wrap long-table" tabindex="0" role="region" aria-label="Daftar anggota"><table><thead><tr><th scope="col">Nama</th><th scope="col">Kode Kartu</th><th scope="col">Terdaftar (WIB)</th><th scope="col">Sedang Pinjam</th><th scope="col">Aksi</th></tr></thead><tbody>${matches.map(m => `<tr><td><strong>${esc(m.name)}</strong></td><td class="mono">${esc(m.code)}</td><td>${dateLabel(m.createdAt)}</td><td>${activeCounts.get(m.id) || 0} eksemplar</td><td><a class="btn ghost" href="/sirkulasi?mode=pinjam&amp;member=${encodeURIComponent(m.code)}">Pinjam</a></td></tr>`).join('')}</tbody></table></div>` : `<p class="text2">${members.length ? 'Tidak ada anggota yang cocok.' : 'Belum ada anggota terdaftar.'}</p>`}</section>`;
}

export function copiesView(record, loans) {
  const total = copiesOf(record);
  const active = new Set(loans.filter(l => isActive(l) && l.recordId === record.id).map(l => l.copyNumber));
  return `<details class="copy-list"><summary>Kode eksemplar</summary><p class="hint">Format: <code>${esc(copyCode(record.id, 'nomor'))}</code></p>${Array.from({ length: Math.min(total, 5) }, (_, i) => `<p class="hint"><code>${esc(labelCode(record, i + 1))}</code> · ${active.has(i + 1) ? 'Dipinjam' : copyStatusOf(record, i + 1) ? copyStatusOf(record, i + 1)[0].toUpperCase() + copyStatusOf(record, i + 1).slice(1) : 'Tersedia'}</p>`).join('')}${total > 5 ? `<p class="hint">Nomor eksemplar: 1–${total}.</p>` : ''}</details>`;
}
