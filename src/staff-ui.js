import { isActive } from './circulation.js';
import { isDemoRecord } from './demo-record.js';
import { dateLabel, esc, icon, numberLabel, statCards } from './ui.js';

const byNewest = (a, b) => b.loanedAt.localeCompare(a.loanedAt);
const loanStatus = (l, now) => !isActive(l) ? ['Dikembalikan', ''] : l.dueAt < now ? ['Terlambat', 'warn'] : ['Dipinjam', 'accent'];
const lookups = ({ records, members }) => [new Map(records.map(r => [r.id, r])), new Map(members.map(m => [m.id, m]))];

function recentLoans(loans, books, people, now) {
  return loans.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Peminjaman terbaru"><table><thead><tr><th scope="col">Buku / Anggota</th><th scope="col">Jatuh tempo (WIB)</th><th scope="col">Status</th></tr></thead><tbody>${loans.map(l => {
    const [status, tone] = loanStatus(l, now);
    return `<tr><td><strong>${esc(books.get(l.recordId)?.title)}</strong><small class="row-meta">${esc(people.get(l.memberId)?.name)}</small></td><td>${dateLabel(l.dueAt)}</td><td><span class="badge ${tone}">${status}</span></td></tr>`;
  }).join('')}</tbody></table></div>` : '<p class="text2">Belum ada peminjaman.</p>';
}

function overdueList(loans, books, people, showIdentifiers = false) {
  return loans.length ? `<ul class="overdue-list">${loans.map(l => {
    const member = people.get(l.memberId);
    const identifiers = showIdentifiers ? `<small>Kode anggota: <code>${esc(member?.code)}</code> · Eksemplar #${numberLabel(l.copyNumber)}</small>` : '';
    return `<li class="overdue"><div><strong>${esc(books.get(l.recordId)?.title)}</strong><small>${esc(member?.name)} · Jatuh tempo ${dateLabel(l.dueAt)} WIB</small>${identifiers}</div></li>`;
  }).join('')}</ul><p class="hint overdue-note">Denda belum tersedia di sistem.</p>` : '<p class="text2">Tidak ada pinjaman terlambat.</p>';
}

export function dashboardView(snapshot, greetingName, now = new Date().toISOString()) {
  const { records, members, loans } = snapshot;
  const [books, people] = lookups(snapshot);
  const today = dateLabel(now);
  const overdue = loans.filter(l => isActive(l) && l.dueAt < now).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const recent = [...loans].sort(byNewest).slice(0, 5);
  const stats = [['book', records.filter(r => !isDemoRecord(r)).length, 'Total Koleksi'], ['users', members.length, 'Anggota Terdaftar'], ['scan', loans.filter(l => dateLabel(l.loanedAt) === today).length, 'Peminjaman Hari Ini'], ['alert', overdue.length, 'Terlambat']];
  return `<div class="page-intro"><div><h2>Selamat datang, ${esc(greetingName)}</h2><p>Ringkasan kegiatan perpustakaan per ${today} WIB.</p></div></div>
    ${statCards(stats)}
    <div class="quick-banner"><span class="stat-icon">${icon('scan')}</span><div><strong>Meja sirkulasi</strong><p>Pindai kartu anggota dan barcode buku untuk mencatat transaksi.</p></div><a class="btn" href="/sirkulasi?mode=pinjam">Peminjaman Baru ${icon('arrow')}</a></div>
    <div class="grid-wide"><section class="card"><div class="section-head"><h3>Peminjaman Terbaru</h3><a class="section-link" href="/sirkulasi">Lihat semua ${icon('arrow')}</a></div>${recentLoans(recent, books, people, now)}</section>
    <section class="card"><div class="section-head"><h3>Peringatan Keterlambatan</h3><a class="badge warn" href="/sirkulasi?filter=terlambat">${numberLabel(overdue.length)} buku</a></div>${overdueList(overdue.slice(0, 5), books, people)}</section></div>`;
}

export function reportsView(snapshot, libraryName, now = new Date().toISOString()) {
  const { loans } = snapshot;
  const [books, people] = lookups(snapshot);
  const active = loans.filter(isActive);
  const overdue = active.filter(l => l.dueAt < now).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const stats = [['scan', loans.length, 'Total Peminjaman'], ['check', loans.length - active.length, 'Dikembalikan'], ['book', active.length, 'Pinjaman Aktif'], ['alert', overdue.length, 'Terlambat']];
  return `<h2 class="print-only">${esc(libraryName)}</h2><div class="page-intro"><div><h2>Rekap Sirkulasi</h2><p>Seluruh riwayat dan status pinjaman per ${dateLabel(now)} WIB.</p></div><div class="action-row print-actions"><button class="btn ghost" onclick="window.print()">Cetak</button><a class="btn primary" href="/api/backup">${icon('download')} Cadangkan</a></div></div>
    ${statCards(stats)}<section class="card"><div class="section-head"><h3>Daftar Buku Terlambat</h3></div>${overdueList(overdue, books, people, true)}</section>`;
}
