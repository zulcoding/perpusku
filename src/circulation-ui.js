import { copyCode, copiesOf, isActive, LOAN_DAYS } from './circulation.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dayFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' });
export const dateLabel = iso => dayFormat.format(new Date(iso));

export function circulationView({ snapshot, mode, member, preview, token, csrf, error, result, icon }) {
  const { records, members, loans } = snapshot;
  const byBook = new Map(records.map(r => [r.id, r]));
  const byMember = new Map(members.map(m => [m.id, m]));
  const checkout = mode === 'pinjam';
  const modeHref = `/sirkulasi?mode=${mode}`;
  const showScan = !checkout || member;
  const person = member || (preview?.loan && byMember.get(preview.loan.memberId));
  const resultMember = result && byMember.get(result.memberId);
  const active = loans.filter(isActive).sort((a, b) => b.loanedAt.localeCompare(a.loanedAt));
  const recentReturns = loans.filter(l => !isActive(l) && (!checkout || !member || l.memberId === member.id))
    .sort((a, b) => b.returnedAt.localeCompare(a.returnedAt)).slice(0, 20);
  const row = l => {
    const borrower = byMember.get(l.memberId);
    return `<tr><td><strong>${esc(byBook.get(l.recordId)?.title)}</strong><small class="row-meta mono">${esc(copyCode(l.recordId, l.copyNumber))}</small></td><td>${borrower ? `${esc(borrower.name)}<small class="row-meta mono">${esc(borrower.code)}</small>` : ''}</td><td>${dateLabel(l.dueAt)}</td><td>${isActive(l) ? '<span class="badge accent">Dipinjam</span>' : `<span class="badge">Kembali ${dateLabel(l.returnedAt)}</span>`}</td></tr>`;
  };
  const loanSection = (id, title, entries, empty) => `<section class="card desk-history" aria-labelledby="${id}"><div class="section-head"><h3 id="${id}">${title}</h3><span class="badge">${entries.length} transaksi</span></div>
    ${entries.length ? `<div class="table-wrap"><table><thead><tr><th>Buku</th><th>Anggota</th><th>Jatuh Tempo (WIB)</th><th>Status</th></tr></thead><tbody>${entries.map(row).join('')}</tbody></table></div>` : `<p class="text2">${empty}</p>`}</section>`;
  return `
    <div class="page-intro"><div><h2>Meja Sirkulasi</h2><p>Pindai dengan scanner USB atau ketik kode, lalu tekan Enter.</p></div><span class="badge accent">Masa pinjam ${LOAN_DAYS} hari</span></div>
    ${error ? `<div class="notice danger" role="alert">${esc(error)}</div>` : ''}
    ${result ? `<div class="notice desk-result" role="status"><strong>${checkout ? 'Peminjaman tercatat.' : 'Pengembalian tercatat.'}</strong> ${esc(byBook.get(result.recordId)?.title)}${resultMember ? ` • ${esc(resultMember.name)} (<code>${esc(resultMember.code)}</code>)` : ''}</div>` : ''}
    <div class="grid-wide desk-grid"><section class="card">
      <nav class="seg" aria-label="Jenis transaksi"><a href="/sirkulasi?mode=pinjam"${checkout ? ' aria-current="page"' : ''}>${icon('book')} Peminjaman</a><a href="/sirkulasi?mode=kembali"${!checkout ? ' aria-current="page"' : ''}>${icon('check')} Pengembalian</a></nav>
      ${preview ? `<div class="scan-box"><span class="scan-icon">${icon(checkout ? 'book' : 'check')}</span><p class="eyebrow">Periksa sebelum menyimpan</p><h3>${esc(preview.record.title)}</h3><p class="mono scan-code">${esc(copyCode(preview.record.id, preview.copyNumber))}</p><p>${esc(person?.name)} • ${esc(person?.code)}${preview.loan ? ` · Jatuh tempo ${dateLabel(preview.loan.dueAt)}` : ''}</p><form method="post" action="/sirkulasi"><input type="hidden" name="preview" value="${esc(token)}"><button class="primary">${checkout ? 'Konfirmasi Peminjaman' : 'Konfirmasi Pengembalian'}</button> <a class="btn ghost" href="${modeHref}${member ? `&amp;member=${encodeURIComponent(member.code)}` : ''}">Pindai Ulang</a></form></div>` : `
      <form class="scan-box" method="post" action="/sirkulasi/pindai"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="mode" value="${mode}">${member ? `<input type="hidden" name="member" value="${esc(member.code)}">` : ''}
        <span class="scan-icon">${icon('scan')}</span><label for="scan">${showScan ? 'Pindai Barcode Buku' : 'Pindai Kartu Anggota'}</label>
        <p class="hint">${showScan ? 'Gunakan kode eksemplar dari Katalog atau ISBN untuk judul dengan satu eksemplar.' : 'Masukkan kode kartu anggota yang terdaftar untuk memulai.'}</p>
        <input class="scan-input" id="scan" name="${showScan ? 'book' : 'member'}" placeholder="Pindai / ketik kode" maxlength="${showScan ? 96 : 64}" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus>
        <div><button class="primary">${icon('scan')} ${showScan ? 'Periksa Buku' : 'Periksa Anggota'}</button></div>
        <div class="shortcuts"><span><kbd>Enter</kbd> periksa</span><span><kbd>/</kbd> fokus pindai</span><span><kbd>Esc</kbd> bersihkan</span></div>
      </form>`}
    </section><aside class="card desk-context">
      <div class="section-head"><h3>${person ? 'Anggota Transaksi' : checkout ? 'Siapkan Anggota' : 'Pengembalian Buku'}</h3></div>
      ${person ? `<div class="member-cell"><span class="avatar">${icon('users')}</span><span><strong>${esc(person.name)}</strong><small class="mono">${esc(person.code)}</small></span></div><p class="text2">${active.filter(l => l.memberId === person.id).length} eksemplar sedang dipinjam.</p>${checkout ? '<a class="btn ghost" href="/sirkulasi?mode=pinjam">Ganti Anggota</a>' : ''}` : checkout ? `<p class="text2">${members.length ? 'Cari nama atau kode kartu di daftar anggota.' : 'Belum ada anggota. Buat kartu anggota sebelum meminjamkan buku.'}</p><a class="btn ghost" href="/anggota">${members.length ? 'Cari Anggota' : 'Tambah Anggota'} ${icon('arrow')}</a>` : '<p class="text2">Tidak perlu memindai kartu anggota. Kode eksemplar akan menemukan pinjaman aktifnya.</p>'}
      <div class="desk-help"><a href="/katalog">Lihat kode eksemplar di Katalog ${icon('arrow')}</a></div>
    </aside></div>
    ${loanSection('active-loans-title', 'Pinjaman Aktif', active, 'Tidak ada pinjaman aktif.')}
    ${loanSection('returned-loans-title', checkout && member ? 'Riwayat Pengembalian Anggota' : 'Pengembalian Terbaru', recentReturns, 'Belum ada pengembalian untuk ditampilkan.')}
    <script>
      const scan = document.getElementById('scan');
      if (scan) document.addEventListener('keydown', event => {
        if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
        if (event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable]')) {
          event.preventDefault(); scan.focus();
        } else if (event.key === 'Escape' && event.target === scan) scan.value = '';
      });
    </script>`;
}

export function membersView({ snapshot, q, csrf, error, added, input, icon }) {
  const { members, loans } = snapshot;
  const needle = q.trim().toLowerCase();
  const activeCounts = new Map();
  for (const loan of loans) if (isActive(loan)) activeCounts.set(loan.memberId, (activeCounts.get(loan.memberId) || 0) + 1);
  const matches = members.filter(m => !needle || m.name.toLowerCase().includes(needle) || m.code.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name, 'id'));
  return `<div class="page-intro"><div><h2>Anggota Perpustakaan</h2><p>Daftarkan nama dan kode kartu agar anggota dapat meminjam buku.</p></div></div>
    ${error ? `<div class="notice danger" role="alert">${esc(error)}</div>` : ''}
    ${added ? `<div class="notice" role="status">Anggota <strong>${esc(added.name)}</strong> berhasil ditambahkan.</div>` : ''}
    <details class="card member-add"${!members.length || error ? ' open' : ''}><summary>+ Tambah Anggota</summary>
      <form method="post" action="/anggota"><input type="hidden" name="csrf" value="${esc(csrf)}"><div class="form-grid">
        <div class="field"><label for="member-name">Nama lengkap</label><input id="member-name" name="name" required maxlength="120" value="${esc(input?.name)}"></div>
        <div class="field"><label for="member-code">Kode kartu</label><input id="member-code" class="mono" name="code" required maxlength="64" value="${esc(input?.code)}" placeholder="Mis. AG-001" aria-describedby="member-hint"><p class="hint" id="member-hint">Huruf A–Z, angka, tanda - atau _.</p></div>
      </div><button class="primary">Simpan Anggota</button></form></details>
    <section class="card"><div class="section-head"><h3>Daftar Anggota</h3><span class="badge">${matches.length} anggota</span></div>
      <form class="toolbar" method="get" action="/anggota"><div class="search">${icon('search')}<input name="q" maxlength="120" aria-label="Cari anggota" placeholder="Nama atau kode kartu" value="${esc(q)}"></div><button class="primary">Cari</button></form>
      ${matches.length ? `<div class="table-wrap"><table><thead><tr><th>Nama</th><th>Kode Kartu</th><th>Terdaftar</th><th>Sedang Pinjam</th><th>Aksi</th></tr></thead><tbody>${matches.map(m => `<tr><td><strong>${esc(m.name)}</strong></td><td class="mono">${esc(m.code)}</td><td>${dateLabel(m.createdAt)}</td><td>${activeCounts.get(m.id) || 0} eksemplar</td><td><a class="btn ghost" href="/sirkulasi?mode=pinjam&amp;member=${encodeURIComponent(m.code)}">Pinjam</a></td></tr>`).join('')}</tbody></table></div>` : `<p class="text2">${members.length ? 'Tidak ada anggota yang cocok.' : 'Belum ada anggota terdaftar.'}</p>`}</section>`;
}

export function copiesView(record, loans) {
  const total = copiesOf(record);
  const active = new Set(loans.filter(l => isActive(l) && l.recordId === record.id).map(l => l.copyNumber));
  return `<details class="copy-list"><summary>Kode eksemplar</summary><p class="hint">Format: <code>${esc(copyCode(record.id, 'nomor'))}</code></p>${Array.from({ length: Math.min(total, 5) }, (_, i) => `<p class="hint"><code>${esc(copyCode(record.id, i + 1))}</code> · ${active.has(i + 1) ? 'Dipinjam' : 'Tersedia'}</p>`).join('')}${total > 5 ? `<p class="hint">Nomor eksemplar: 1–${total}.</p>` : ''}</details>`;
}

export function landingView(cfg, { icon, profileLabel }) {
  const facts = [['Jam layanan', cfg.hours, 'clock'], ['Alamat', cfg.address, 'library'], ['Telepon', cfg.phone, 'phone'], ['Email', cfg.email, 'users']].filter(([, value]) => value);
  return `<div class="landing"><header class="landing-header"><a class="logo" href="/"><span class="logo-mark">${icon('library')}</span><span class="brand">PustakaKu<small>Portal Perpustakaan</small></span></a><div class="landing-actions"><button type="button" class="ghost" onclick="pkTheme()" aria-label="Ganti tema">${icon('sun')}</button><a class="btn primary" href="/login">Masuk Dashboard ${icon('arrow')}</a></div></header>
    <main><section class="landing-hero"><div class="landing-copy"><span class="badge accent">${esc(profileLabel)}</span><p class="eyebrow">Selamat datang di perpustakaan</p><h1>${esc(cfg.libraryName)}</h1><p>Kunjungi perpustakaan untuk menjelajahi koleksi, mendaftar sebagai anggota, atau meminjam dan mengembalikan buku.</p></div>
    <div class="landing-art" aria-hidden="true"><svg viewBox="0 0 280 210" fill="none"><rect x="31" y="18" width="218" height="170" rx="18"/><path d="M46 160h188M46 72h188"/><rect x="59" y="39" width="19" height="33" rx="3"/><rect x="83" y="30" width="22" height="42" rx="3"/><path d="m112 41 13-4 10 35h-14zM168 72V41h21v31m6 0V34h17v38"/><rect x="58" y="102" width="26" height="58" rx="4"/><rect x="90" y="88" width="22" height="72" rx="4"/><path d="m118 105 19-7 17 62h-20z"/><rect x="177" y="109" width="20" height="51" rx="4"/><rect x="202" y="91" width="22" height="69" rx="4"/><path d="M65 120h12m19-12h10m103 8h8M46 199h188"/></svg></div></section>
    <section class="landing-info" aria-labelledby="visit-title"><p class="eyebrow">Informasi Pengunjung</p><h2 id="visit-title">Rencanakan kunjungan Anda</h2>${facts.length ? `<div class="landing-facts">${facts.map(([label, value, symbol]) => `<article class="card"><span class="stat-icon">${icon(symbol)}</span><h3>${label}</h3><p>${esc(value)}</p></article>`).join('')}</div>` : '<p class="text2">Informasi kunjungan belum tersedia.</p>'}</section></main>
    <footer>Didukung oleh <strong>PustakaKu</strong> <span>·</span> Sistem Informasi Perpustakaan</footer></div>`;
}

export const CIRCULATION_CSS = `
.desk-result code{overflow-wrap:anywhere}
.seg a{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;padding:9px 6px;min-height:48px;border-radius:12px;font-weight:800;color:var(--text2);font-size:13px}.seg a[aria-current]{background:var(--surface);color:var(--text);box-shadow:var(--shadow)}
.desk-grid{grid-template-columns:minmax(0,3fr) minmax(0,2fr)}.desk-grid .card{min-width:0}.desk-context p,.desk-history p,.scan-box p{font-size:13px;line-height:1.6}.scan-box h3{margin:8px 0}.scan-box label{font-size:17px}.scan-box .scan-code,.row-meta,.copy-list code{overflow-wrap:anywhere}.scan-box .btn{margin-top:6px}.desk-help{border-top:1px solid var(--border);margin-top:20px;padding-top:16px}.desk-help a{display:inline-flex;align-items:center;gap:7px;color:var(--accent-text);font-size:12px;font-weight:800}.desk-history{margin-top:18px}.row-meta{display:block;color:var(--text2);margin-top:3px}.member-add{margin-bottom:18px}.member-add summary,.copy-list summary{cursor:pointer;font-weight:800}.member-add form{margin-top:18px}.copy-list{margin-top:10px;font-size:11px}.copy-list p{color:var(--text2)}
.landing{width:min(1200px,100%);margin:0 auto;padding:0 34px}.landing-header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:22px 0}.landing-header .logo{padding:0}.landing-actions{display:flex;align-items:center;gap:8px}.landing-hero{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);border:1px solid var(--border);border-radius:28px;overflow:hidden;background:var(--surface);box-shadow:var(--shadow)}.landing-copy{padding:clamp(28px,6vw,76px);overflow-wrap:anywhere}.landing-copy .eyebrow{margin-top:25px;color:var(--accent-text)}.landing-copy h1{font-size:clamp(32px,5vw,61px);line-height:1.08;letter-spacing:-.04em;margin:12px 0 18px}.landing-copy p:last-child{color:var(--text2);line-height:1.65;max-width:47ch;margin:0}.landing-art{display:grid;place-items:center;background:radial-gradient(ellipse at 42% 40%,var(--surface) -8%,var(--accent-soft) 70%);padding:25px}.landing-art svg{width:min(100%,320px);stroke:var(--accent-text);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}.landing-info{padding:36px 0}.landing-info .eyebrow{color:var(--accent-text)}.landing-info h2{margin:7px 0 17px}.landing-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:12px}.landing-facts p{color:var(--text2);font-size:14px;line-height:1.5;overflow-wrap:anywhere;margin:8px 0 0}.landing-facts .stat-icon{margin-bottom:12px}.landing footer{border-top:1px solid var(--border);padding:18px 0 28px;color:var(--text2);font-size:12px}.landing footer span{margin:0 4px}
@media(max-width:900px){.desk-grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:640px){.landing{padding:0 16px}.landing-header{padding:14px 0}.landing-header .brand small,.landing-actions .primary .icon{display:none}.landing-actions .btn,.landing-actions button{padding:9px;font-size:12px}.landing-hero{grid-template-columns:minmax(0,1fr)}.landing-art{padding:14px}.landing-art svg{height:122px}.landing-info{padding:26px 0}.scan-box{padding:16px}}
`;
