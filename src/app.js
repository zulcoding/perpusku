import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { circulationRevision, hashPw, verifyPw, makeStore, PROFILES, validateBackup } from './store.js';
import { parseImport, normalizeBook, SAMPLE_BOOKS, IMPORT_LIMIT_BYTES, IMPORT_CHUNK_SIZE } from './book-import.js';
import { copiesOf, isActive, LOAN_DAYS } from './circulation.js';
import { CIRCULATION_CSS, copiesView, dateLabel, esc, landingView } from './circulation-ui.js';
import { registerCirculationRoutes } from './circulation-routes.js';

const PROFILE_LOCKED = 'Jenis perpustakaan terkunci. Gunakan Reset Jenis Perpustakaan di Pengaturan untuk mengubahnya.';
const STALE_CONFIG = 'Pengaturan telah berubah karena pemulihan atau reset jenis. Muat ulang halaman dan coba lagi.';
const PROFILE_LABEL = { pemda: 'Pemda / Dinas', school: 'Sekolah', small: 'Kecil / Desa' };
const PROFILE_DESC = {
  pemda: 'Untuk perpustakaan daerah, dinas, dan umum. Anggota: ASN, mahasiswa, masyarakat umum.',
  school: 'Untuk SD, SMP, SMA/SMK. Anggota: siswa, guru, tata usaha. Kategori buku pelajaran.',
  small: 'Untuk perpustakaan desa, kelurahan, dan komunitas. Anggota: warga, anak, remaja, PKK.'
};
const PROFILE_TAGS = {
  pemda: ['Koleksi umum', 'Laporan dinas', 'Denda & kartu anggota'],
  school: ['Buku pelajaran', 'Peminjaman per kelas', 'Tanpa denda siswa'],
  small: ['Koleksi ringan', 'Dongeng & keterampilan', 'Mudah dirawat']
};

const DEMO_OVERDUE = [
  { name: 'Budi Santoso', title: 'Laskar Pelangi', due: '12 Jan 2026', days: 4, fine: 'Rp 4.000' },
  { name: 'Sari Wulandari', title: 'Bumi Manusia', due: '13 Jan 2026', days: 3, fine: 'Rp 3.000' },
  { name: 'Andi Pratama', title: 'Atomic Habits', due: '14 Jan 2026', days: 2, fine: 'Rp 2.000' },
  { name: 'Hendra Gunawan', title: 'Harry Potter dan Batu Bertuah', due: '10 Jan 2026', days: 7, fine: 'Rp 7.000' }
];
const DEMO_CATEGORIES = [['Fiksi', 412], ['Non-Fiksi', 318], ['Referensi', 204], ['Anak', 189], ['Majalah', 124]];

const ICONS = {
  library: '<path d="m16 6 4 14M12 6v14M8 8v12M4 4v16"/>',
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M8 7v10M12 7v10M17 7v10"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5z"/><path d="M8 7h6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/><circle cx="9" cy="7" r="4"/>',
  report: '<path d="M3 3v16a2 2 0 0 0 2 2h16M18 17V9M13 17V5M8 17v-3"/>',
  settings: '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.2a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.2a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.2a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.2a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  arrow: '<path d="M5 12h14m-7-7 7 7-7 7"/>',
  alert: '<path d="M10.3 2.9 1.8 17a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 2.9a2 2 0 0 0-3.4 0zM12 9v4m0 4h.01"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5M12 15V3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>'
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.book}</svg>`;

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap');
:root{--bg:#f5f2ed;--surface:#fff;--surface2:#ede8e0;--surface3:#e3dccf;--text:#1c1917;--text2:#57534e;--muted:#8a8378;--border:#e3ddd2;--accent:#7c5e43;--accent-soft:#f0e6d8;--accent-text:#5c4630;--danger:#9b3b2e;--danger-soft:#f7e8e4;--warn:#8a6414;--warn-soft:#f5ecd8;--shadow:0 1px 3px rgba(28,25,23,.06),0 8px 24px rgba(28,25,23,.05);--radius:20px}
html[data-theme=dark]{--bg:#0a0a0a;--surface:#161616;--surface2:#222;--surface3:#2e2e2e;--text:#f5f5f4;--text2:#d6d3d1;--muted:#a8a29e;--border:#2a2a2a;--accent:#c9b8a3;--accent-soft:#2a241e;--accent-text:#e7dccb;--danger:#e8afa3;--danger-soft:#2e1f1c;--warn:#e8c87a;--warn-soft:#2e2618;--shadow:0 1px 3px rgba(0,0,0,.4),0 8px 24px rgba(0,0,0,.35)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);font-family:'Plus Jakarta Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased}a{color:inherit;text-decoration:none}button,.btn{font:inherit;cursor:pointer}.icon{width:20px;height:20px;flex:none}.mono,kbd{font-family:'JetBrains Mono',monospace}.muted{color:var(--muted)}.text2{color:var(--text2)}
.btn,button.primary,button.ghost{min-height:44px;border:0;border-radius:14px;padding:11px 17px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;gap:8px}.btn.primary,button.primary{background:var(--text);color:var(--bg)}.btn.accent{background:var(--accent);color:#fff8ee}.btn.ghost,button.ghost{background:var(--surface2);color:var(--text);border:1px solid var(--border)}.btn:hover,button:hover{filter:brightness(.97)}button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--accent-soft);outline-offset:2px}
input,select,textarea{font:inherit;width:100%;padding:12px 14px;border:1.5px solid var(--border);border-radius:14px;background:var(--surface);color:var(--text);outline:0;min-height:46px}input:focus,select:focus,textarea:focus{border-color:var(--accent);box-shadow:0 0 0 4px var(--accent-soft)}label{display:block;font-size:14px;font-weight:700;margin:0 0 8px}.field{margin-bottom:17px}.hint{font-size:12px;color:var(--muted);margin:7px 0 0}.required{color:var(--danger)}
.layout{display:flex;min-height:100vh}.sidebar{width:260px;flex:0 0 260px;background:var(--surface);border-right:1px solid var(--border);padding:24px 18px;position:fixed;inset:0 auto 0 0;display:flex;flex-direction:column;z-index:20}.logo{display:flex;gap:12px;align-items:center;padding:0 6px 22px}.logo-mark{width:43px;height:43px;border-radius:15px;background:var(--text);color:var(--bg);display:grid;place-items:center}.brand{font-size:17px;font-weight:800;line-height:1.15}.brand small{display:block;font-size:11px;color:var(--muted);font-weight:600;margin-top:4px;max-width:155px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.profile-badge,.badge{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:99px;background:var(--surface2);border:1px solid var(--border);font-size:11px;font-weight:700}.profile-badge{margin:0 6px 22px;color:var(--text2)}.nav-label{font-size:10px;letter-spacing:.13em;text-transform:uppercase;color:var(--muted);font-weight:800;margin:13px 12px 7px}.nav{display:flex;flex-direction:column;gap:4px}.nav a{display:flex;align-items:center;gap:12px;padding:11px 13px;border-radius:14px;color:var(--text2);font-size:14px;font-weight:700}.nav a:hover{background:var(--surface2);color:var(--text)}.nav a.active{background:var(--text);color:var(--bg)}.nav .scan-badge{margin-left:auto;font-size:9px;padding:4px 7px;border-radius:99px;background:var(--surface3);color:var(--text)}.side-user{margin-top:auto;border-top:1px solid var(--border);padding:18px 7px 0;display:flex;align-items:center;gap:10px}.avatar{width:40px;height:40px;border-radius:50%;background:var(--surface2);border:1px solid var(--border);display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex:none}.side-user strong{display:block;font-size:13px}.side-user small{display:block;color:var(--muted);font-size:10px;margin-top:2px}.side-theme{margin-left:auto!important;padding:9px!important;min-height:38px!important}
.app-main{margin-left:260px;width:calc(100% - 260px);min-width:0}.topbar{height:86px;padding:0 34px;border-bottom:1px solid var(--border);background:color-mix(in srgb,var(--bg) 92%,transparent);display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:15;backdrop-filter:blur(12px)}.topbar h1{font-size:21px;margin:0;font-weight:800}.topbar p{font-size:12px;margin:4px 0 0;color:var(--muted)}.top-actions{display:flex;align-items:center;gap:10px}.confirm-reset{display:flex;gap:8px;align-items:center}.confirm-reset input{width:auto;min-height:0;accent-color:var(--accent)}.content{max-width:1320px;margin:0 auto;padding:30px 34px 80px}.page-intro{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-bottom:24px}.page-intro h2{font-size:25px;margin:0 0 7px}.page-intro p{margin:0;color:var(--text2);font-size:14px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow);padding:22px}.card-flat{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:18px}.card h3{margin:0;font-size:16px}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:15px;margin-bottom:18px}.stat{position:relative;overflow:hidden}.stat-icon{width:42px;height:42px;border-radius:14px;background:var(--surface2);display:grid;place-items:center;margin-bottom:18px}.stat .num{font-size:29px;font-weight:800;letter-spacing:-.04em}.stat .lbl{font-size:12px;color:var(--muted);font-weight:700;margin-top:5px}.stat .sub{font-size:11px;color:var(--text2);margin-top:8px}.danger{color:var(--danger)}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px}.grid-wide{display:grid;grid-template-columns:1.2fr .8fr;gap:18px}.section-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:17px}.section-head h3{display:flex;gap:8px;align-items:center}.demo{font-size:9px;border:1px solid var(--border);color:var(--muted);border-radius:99px;padding:3px 7px;text-transform:uppercase;letter-spacing:.05em}.overdue-list{display:grid;gap:9px}.overdue{display:flex;align-items:center;gap:12px;padding:13px;border-radius:16px;background:var(--danger-soft)}.overdue .book-icon{width:40px;height:40px;background:var(--surface);border-radius:12px;display:grid;place-items:center;color:var(--danger)}.overdue-info{min-width:0;flex:1}.overdue-info strong,.overdue-info small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.overdue-info strong{font-size:13px}.overdue-info small{font-size:11px;color:var(--text2);margin-top:3px}.badge.danger{background:var(--danger-soft);color:var(--danger)}.badge.accent{background:var(--accent-soft);color:var(--accent-text)}
table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;color:var(--muted);font-size:10px;text-transform:uppercase;letter-spacing:.05em}th,td{padding:12px 10px;border-bottom:1px solid var(--border);vertical-align:middle}tbody tr:last-child td{border-bottom:0}.table-wrap{overflow:auto}.member-cell{display:flex;align-items:center;gap:10px}.member-cell .avatar{width:36px;height:36px}.member-cell small{display:block;color:var(--muted);margin-top:2px}.quick-banner{background:var(--text);color:var(--bg);padding:20px 22px;border-radius:20px;display:flex;align-items:center;gap:15px;margin-bottom:18px}.quick-banner .stat-icon{margin:0;background:var(--surface3);color:var(--text)}.quick-banner strong{font-size:16px}.quick-banner p{margin:4px 0 0;opacity:.7;font-size:12px}.quick-banner .btn{margin-left:auto;background:var(--bg);color:var(--text)}
.seg{display:flex;background:var(--surface2);border:1px solid var(--border);border-radius:16px;padding:5px;gap:5px;margin-bottom:20px}.seg button{flex:1;border:0;background:transparent;color:var(--text2);min-height:50px;border-radius:12px;font-weight:800}.seg button.active{background:var(--surface);color:var(--text);box-shadow:var(--shadow);border:1px solid var(--border)}.scan-box{padding:26px;border:2px dashed var(--border);border-radius:20px;text-align:center}.scan-box .scan-icon{width:56px;height:56px;border-radius:18px;margin:0 auto 14px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent-text)}.scan-input{font-family:'JetBrains Mono',monospace;font-size:17px;font-weight:700;padding:16px;min-height:58px;margin:17px auto 12px;max-width:720px}.chips{display:flex;flex-wrap:wrap;gap:7px}.chip{padding:8px 12px;border-radius:99px;border:1.5px solid var(--border);background:var(--surface);color:var(--text2);font-size:11px;font-weight:700;min-height:36px}.shortcuts{display:flex;gap:14px;justify-content:center;color:var(--muted);font-size:11px;margin-top:14px}kbd{background:var(--surface2);border:1px solid var(--border);border-radius:6px;padding:2px 5px;color:var(--text)}
.toolbar{display:flex;gap:10px;align-items:center;margin-bottom:15px}.search{position:relative;flex:1}.search .icon{position:absolute;left:14px;top:13px;color:var(--muted)}.search input{padding-left:44px}.toolbar select{width:auto;min-width:160px}.bookgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:15px}.book-card{padding:15px}.cover{aspect-ratio:3/4;border-radius:12px;padding:13px;color:#fff8ee;display:flex;flex-direction:column;justify-content:space-between;position:relative;overflow:hidden}.cover:after{content:'';position:absolute;left:0;top:0;bottom:0;width:6px;background:rgba(0,0,0,.18)}.cover small{align-self:flex-end;background:rgba(0,0,0,.25);padding:3px 7px;border-radius:99px}.cover strong{font-size:13px;line-height:1.25}.book-card>strong{display:block;font-size:13px;line-height:1.35;margin-top:13px}.book-card>small{display:block;color:var(--muted);font-size:11px;margin-top:4px}.book-meta{display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--border);margin-top:12px;padding-top:12px}.book-meta small{font-size:10px;color:var(--muted)}
.bar-row{display:grid;grid-template-columns:110px 1fr 45px;align-items:center;gap:12px;margin:15px 0;font-size:12px}.bar{height:11px;border-radius:99px;background:var(--surface2);overflow:hidden}.bar i{display:block;height:100%;border-radius:99px;background:var(--accent)}.setting-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:18px}.profilecards{display:grid;gap:10px}.profile-option{border:2px solid var(--border);border-radius:18px;padding:15px;background:var(--surface);display:flex;gap:13px;align-items:flex-start;cursor:pointer}.profile-option:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}.profile-option input{width:18px;height:18px;min-height:0;margin:3px 0 0;accent-color:var(--accent)}.profile-option strong{font-size:13px}.profile-option p{font-size:11px;color:var(--text2);margin:4px 0 0}.switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 0;border-bottom:1px solid var(--border)}.switch-row:last-child{border-bottom:0}.switch-row strong{font-size:13px}.switch-row small{display:block;color:var(--muted);font-size:11px;margin-top:3px}.fake-toggle{width:50px;height:29px;border-radius:99px;background:var(--accent);position:relative;flex:none}.fake-toggle:after{content:'';width:21px;height:21px;position:absolute;right:4px;top:4px;border-radius:50%;background:var(--surface)}.notice{border:1px solid var(--border);border-radius:16px;padding:14px 16px;margin-bottom:18px;font-size:12px;line-height:1.55;background:var(--accent-soft);color:var(--accent-text)}.notice.danger{background:var(--danger-soft);color:var(--danger)}.upload-zone{border:2px dashed var(--border);border-radius:18px;padding:20px;background:var(--bg)}.upload-zone input[type=file]{padding:10px;background:var(--surface)}.report-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}.report-num{border:1px solid var(--border);border-radius:14px;padding:12px;background:var(--surface)}.report-num strong{font-size:20px;display:block}.report-num small{color:var(--muted)}
.bottomnav{display:none}
.install-page{min-height:100vh;display:grid;place-items:center;padding:24px}.installer{width:min(1020px,100%);display:grid;grid-template-columns:2fr 3fr;border-radius:28px;overflow:hidden;background:var(--surface);border:1px solid var(--border);box-shadow:var(--shadow)}.install-aside{background:#1c1917;color:#f5f2ed;padding:35px;display:flex;flex-direction:column}.install-aside .logo{padding:0 0 30px}.install-aside .logo-mark{background:#f5f2ed;color:#1c1917}.install-aside h1{font-size:28px;line-height:1.2;margin:0}.install-aside>p{font-size:13px;color:#d6d3d1;line-height:1.7}.benefits{display:grid;gap:18px;margin-top:30px}.benefit{display:flex;gap:12px}.benefit .icon-box{width:37px;height:37px;border-radius:12px;background:#2e2a26;display:grid;place-items:center;flex:none}.benefit strong{display:block;font-size:13px}.benefit small{display:block;color:#a8a29e;font-size:10px;margin-top:4px}.support{margin-top:auto;border-top:1px solid #2e2a26;padding-top:22px;color:#a8a29e;font-size:10px;line-height:1.7}.support strong{color:#f5f2ed}.install-main{padding:33px 38px}.install-title{display:flex;align-items:center;justify-content:space-between}.eyebrow{font-size:10px;font-weight:800;letter-spacing:.16em;color:var(--muted);text-transform:uppercase;margin:0}.install-title h2{font-size:23px;margin:5px 0 0}.steps{display:flex;align-items:center;gap:9px;margin:26px 0}.step-wrap{display:flex;align-items:center;gap:8px;font-size:10px;font-weight:800;white-space:nowrap}.step-dot{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;border:2px solid var(--border);color:var(--muted);font-size:12px;font-weight:800}.step-dot.on{background:var(--accent);border-color:var(--accent);color:#fff8ee}.step-dot.done{background:var(--text);border-color:var(--text);color:var(--bg)}.step-line{flex:1;height:2px;background:var(--border)}.step-line.on{background:var(--accent)}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 15px}.install-actions{display:flex;gap:10px;margin-top:24px}.install-actions .primary{flex:1}.demo-fill{display:block;width:100%;border:0;background:transparent;color:var(--accent);font-weight:800;padding:13px;margin-top:3px}.demo-note{text-align:center;color:var(--muted);font-size:10px;margin:0}.security-note{display:flex;gap:10px;background:var(--accent-soft);color:var(--accent-text);border:1px solid var(--border);border-radius:16px;padding:14px;font-size:11px;line-height:1.6}.login-wrap{min-height:100vh;display:grid;grid-template-columns:1fr 1fr}.login-art{background:#1c1917;color:#f5f2ed;padding:8vw;display:flex;flex-direction:column;justify-content:center}.login-art h1{font-size:44px;margin:25px 0 12px}.login-art p{color:#a8a29e;line-height:1.7}.login-form{display:grid;place-items:center;padding:25px}.login-form form{width:min(430px,100%)}.login-form h2{font-size:28px;margin:0 0 8px}
@media(max-width:1100px){.cards{grid-template-columns:repeat(2,1fr)}.bookgrid{grid-template-columns:repeat(3,1fr)}}
@media(max-width:900px){.sidebar{width:220px;flex-basis:220px}.app-main{margin-left:220px;width:calc(100% - 220px)}.topbar,.content{padding-left:22px;padding-right:22px}.grid2,.grid-wide,.setting-grid{grid-template-columns:1fr}.installer{grid-template-columns:1fr}.install-aside{display:none}.bookgrid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:700px){.sidebar{display:none}.app-main{margin:0;width:100%}.topbar{height:72px;padding:0 16px}.topbar h1{font-size:18px}.topbar p,.top-actions .avatar{display:none}.content{padding:20px 14px 95px}.page-intro{align-items:flex-start;flex-direction:column}.page-intro h2{font-size:22px}.cards{grid-template-columns:1fr 1fr;gap:10px}.card{padding:17px}.stat .num{font-size:24px}.quick-banner{align-items:flex-start;flex-wrap:wrap}.quick-banner .btn{margin-left:0;width:100%}.bottomnav{display:grid;grid-template-columns:repeat(6,1fr);position:fixed;bottom:0;left:0;right:0;background:color-mix(in srgb,var(--surface) 96%,transparent);border-top:1px solid var(--border);z-index:30;padding:7px 4px max(7px,env(safe-area-inset-bottom));backdrop-filter:blur(12px)}.bottomnav a{display:flex;flex-direction:column;align-items:center;gap:3px;color:var(--muted);font-size:9px;font-weight:800;padding:4px 0}.bottomnav a .icon{width:18px;height:18px}.bottomnav a.active{color:var(--text)}.bottomnav a.active .bottom-icon{background:var(--text);color:var(--bg)}.bottom-icon{width:38px;height:27px;border-radius:99px;display:grid;place-items:center}.bookgrid{grid-template-columns:1fr 1fr;gap:10px}.toolbar{flex-wrap:wrap}.toolbar .search{flex-basis:100%}.toolbar select{flex:1;min-width:0}.install-page{padding:0;display:block}.installer{min-height:100vh;border:0;border-radius:0}.install-main{padding:24px 18px}.steps{gap:5px}.step-wrap span{display:none}.form-grid{grid-template-columns:1fr}.install-actions{flex-direction:column-reverse}.install-actions button{width:100%}.login-wrap{grid-template-columns:1fr}.login-art{display:none}.table-wrap table{min-width:690px}.shortcuts{flex-wrap:wrap}.bar-row{grid-template-columns:80px 1fr 35px}}
`;
const THEME_JS = `<script>try{document.documentElement.dataset.theme=localStorage.getItem('pk-theme')||'light'}catch{}function pkTheme(){const t=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=t;try{localStorage.setItem('pk-theme',t)}catch{}}</script>`;
const shell = (title, body) => `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#1c1917"><title>${esc(title)} — PustakaKu</title><style>${CSS}${CIRCULATION_CSS}</style>${THEME_JS}</head><body>${body}</body></html>`;
const NAV = [
  ['/', 'Dashboard', 'Beranda', 'dashboard'], ['/sirkulasi', 'Sirkulasi', 'Sirkulasi', 'scan'], ['/katalog', 'Katalog & OPAC', 'Katalog', 'book'],
  ['/anggota', 'Anggota', 'Anggota', 'users'], ['/laporan', 'Laporan', 'Laporan', 'report'], ['/pengaturan', 'Pengaturan & Profil', 'Atur', 'settings']
];
const initials = name => String(name || 'Admin').split(/\s+/).map(x => x[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
function layout(cfg, user, active, title, subtitle, content) {
  const display = cfg.adminName || user;
  return shell(title, `<div class="layout"><aside class="sidebar">
    <a class="logo" href="/"><span class="logo-mark">${icon('library')}</span><span class="brand">PustakaKu<small>${esc(cfg.libraryName)}</small></span></a>
    <span class="profile-badge">${icon(cfg.profile === 'school' ? 'book' : cfg.profile === 'small' ? 'users' : 'report')} ${PROFILE_LABEL[cfg.profile]}</span>
    <div class="nav-label">Menu Utama</div><nav class="nav">${NAV.slice(0, 5).map(([href, label, , ico]) => `<a href="${href}" class="${active === href ? 'active' : ''}">${icon(ico)}<span>${label}</span>${href === '/sirkulasi' ? '<span class="scan-badge">Scan</span>' : ''}</a>`).join('')}</nav>
    <div class="nav-label">Lainnya</div><nav class="nav"><a href="/pengaturan" class="${active === '/pengaturan' ? 'active' : ''}">${icon('settings')}<span>Pengaturan &amp; Profil</span></a></nav>
    <div class="side-user"><span class="avatar">${esc(initials(display))}</span><span><strong>${esc(display)}</strong><small>${esc(cfg.adminRole || 'Admin Perpustakaan')}</small></span><button class="ghost side-theme" onclick="pkTheme()" aria-label="Ganti tema">${icon('sun')}</button></div>
  </aside><section class="app-main"><header class="topbar"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="top-actions"><span class="badge" title="${PROFILE_LOCKED}">${PROFILE_LABEL[cfg.profile]} · terkunci</span><span class="avatar">${esc(initials(display))}</span></div></header><main class="content">${content}</main></section></div>
  <nav class="bottomnav">${NAV.map(([href, , short, ico]) => `<a href="${href}" class="${active === href ? 'active' : ''}"><span class="bottom-icon">${icon(ico)}</span>${short}</a>`).join('')}</nav>`);
}
const demoTag = '<span class="demo">data demo</span>';
const pageIntro = (title, text, action = '') => `<div class="page-intro"><div><h2>${title}</h2><p>${text}</p></div>${action}</div>`;
const profileCards = selected => `<div class="profilecards">${PROFILES.map(p => `<label class="profile-option"><input type="radio" name="profile" value="${p}"${p === selected ? ' checked' : ''}><span><strong>${PROFILE_LABEL[p]}</strong><p>${PROFILE_DESC[p]}</p><span class="chips" style="margin-top:9px">${PROFILE_TAGS[p].map(t => `<span class="badge">${t}</span>`).join('')}</span></span></label>`).join('')}</div>`;

export function createApp(store = makeStore(), env = process.env) {
  const app = new Hono();
  app.onError((e, c) => c.json({ ok: false, error: 'storage error' }, 500));
  const sign = (secret, v) => createHmac('sha256', secret).update(v).digest('hex');
  const matchesSignature = (sig, expect) => typeof sig === 'string' && /^[a-f0-9]{64}$/.test(sig) && timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
  function userForConfig(c, cfg) {
    if (!cfg.installed) return null;
    const [enc, sig, extra] = (getCookie(c, 'session') || '').split('.');
    if (!enc || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(enc)) return null;
    const user = Buffer.from(enc, 'base64url').toString();
    return matchesSignature(sig, sign(cfg.appSecret, user)) ? user : null;
  }
  async function sessionUser(c) { return userForConfig(c, await store.getConfig()); }
  async function guard(c) {
    const { config: cfg, gen } = await store.getConfigSnapshot();
    if (!cfg.installed) return { redirect: c.redirect('/install') };
    const user = userForConfig(c, cfg); if (!user) return { redirect: c.redirect('/login') };
    return { cfg, user, gen };
  }
  registerCirculationRoutes(app, { store, guard, layout, icon, sign, matchesSignature });
  app.get('/health', async c => { const cfg = await store.getConfig(); return c.json({ ok: true, installed: !!cfg.installed, runtime: typeof Bun !== 'undefined' ? 'bun' : 'node' }); });
  app.get('/install', async c => {
    const cfg = await store.getConfig();
    if (cfg.installed) return c.html(shell('Sudah terpasang', `<div class="install-page"><div class="card" style="max-width:520px;text-align:center"><span class="logo-mark" style="margin:auto">${icon('library')}</span><h1>Sudah terpasang</h1><p class="text2">Installer terkunci untuk melindungi data perpustakaan.</p><a class="btn primary" href="/login">Masuk ke PustakaKu ${icon('arrow')}</a></div></div>`), 403);
    return c.html(shell('Pasang Perpustakaan', `<div class="install-page"><div class="installer">
      <aside class="install-aside"><div><div class="logo"><span class="logo-mark">${icon('library')}</span><span class="brand">PustakaKu<small style="color:#a8a29e">Sistem Perpustakaan</small></span></div><h1>Selamat datang di PustakaKu</h1><p>Panduan cepat untuk menyiapkan perpustakaan Anda. Cukup 3 langkah, langsung bisa digunakan untuk peminjaman, katalog, dan laporan.</p><div class="benefits">
      <div class="benefit"><span class="icon-box">${icon('scan')}</span><span><strong>Sirkulasi cepat</strong><small>Pindai barcode, selesai dalam hitungan detik.</small></span></div><div class="benefit"><span class="icon-box">${icon('users')}</span><span><strong>Mudah untuk semua staf</strong><small>Tombol besar, bahasa sederhana, tanpa istilah teknis.</small></span></div><div class="benefit"><span class="icon-box">${icon('report')}</span><span><strong>Laporan otomatis</strong><small>Siap cetak untuk kepala dinas, sekolah, atau desa.</small></span></div></div></div><div class="support">Butuh bantuan? Hubungi tim dukungan PustakaKu<br><strong>0800-1-800-900</strong> &nbsp;•&nbsp; Senin–Jumat 08.00–16.00 WIB</div></aside>
      <section class="install-main"><div class="install-title"><div><p class="eyebrow">Instalasi Pertama</p><h2 id="installTitle">Data Perpustakaan</h2></div><button class="ghost" type="button" onclick="pkTheme()" aria-label="Ganti tema">${icon('sun')}</button></div>
      <div class="steps"><span class="step-wrap"><b class="step-dot on" id="dot1">1</b><span>Perpustakaan</span></span><i class="step-line" id="line1"></i><span class="step-wrap"><b class="step-dot" id="dot2">2</b><span>Jenis Perpustakaan</span></span><i class="step-line" id="line2"></i><span class="step-wrap"><b class="step-dot" id="dot3">3</b><span>Akun Admin</span></span></div>
      <form method="post" action="/install" id="installForm">
        <section data-step="1"><div class="field"><label>Nama Perpustakaan <span class="required">*</span></label><input name="libraryName" required maxlength="160" value="Perpustakaan Umum Daerah Kota Bandung"><p class="hint">Nama ini akan tampil di kop laporan dan layar utama.</p></div><div class="form-grid"><div class="field"><label>Alamat</label><input name="address" maxlength="240" value="Jl. Kawaluyaan No. 12, Bandung"></div><div class="field"><label>Jam Operasional</label><input name="hours" maxlength="120" value="Senin–Jumat 08.00–16.00"></div><div class="field"><label>Nomor Telepon</label><input name="phone" maxlength="60" value="(022) 750-1234"></div><div class="field"><label>Email Perpustakaan</label><input name="email" type="email" maxlength="160" value="perpusda@bandungkota.go.id"></div></div></section>
        <section data-step="2" hidden><p class="text2" style="font-size:12px;line-height:1.6;margin-top:0">Pilih jenis perpustakaan. Jenis ini terkunci setelah pemasangan. Admin hanya dapat mengubahnya lewat Reset Jenis Perpustakaan di Pengaturan dengan kata sandi dan konfirmasi.</p>${profileCards('pemda')}</section>
        <section data-step="3" hidden><p class="text2" style="font-size:12px;margin-top:0">Buat akun admin untuk masuk dan mengelola data. Simpan kata sandi dengan aman.</p><div class="form-grid"><div class="field"><label>Nama Lengkap Admin <span class="required">*</span></label><input name="adminName" required maxlength="120" value="Ratna Dewi"></div><div class="field"><label>Jabatan</label><input name="adminRole" maxlength="120" value="Kepala Perpustakaan"></div></div><div class="field"><label>Email Admin</label><input name="adminEmail" type="email" maxlength="160" value="ratna.dewi@bandungkota.go.id"></div><div class="form-grid"><div class="field"><label>Nama Pengguna <span class="required">*</span></label><input name="username" required maxlength="128" value="admin" autocomplete="username"></div><div class="field"><label>Kata Sandi <span class="required">*</span></label><input name="password" type="password" required minlength="8" autocomplete="new-password"></div><div class="field"><label>Ulangi Kata Sandi <span class="required">*</span></label><input name="password2" type="password" required minlength="8" autocomplete="new-password"></div>${env.BOOTSTRAP_SECRET ? '<div class="field"><label>Kode Bootstrap <span class="required">*</span></label><input name="bootstrap" type="password" required autocomplete="off"><p class="hint">Kode sekali pakai dari administrator hosting.</p></div>' : ''}</div><div class="security-note">${icon('check')}<span>Installer tetap memerlukan akun, kata sandi${env.BOOTSTRAP_SECRET ? ', dan kode bootstrap' : ''}. Data contoh tidak pernah melewati penguncian instalasi.</span></div></section>
        <div class="install-actions"><button type="button" class="ghost" id="back" onclick="pkStep(-1)" style="visibility:hidden">← Kembali</button><button type="button" class="primary" id="next" onclick="pkStep(1)">Lanjut ${icon('arrow')}</button></div><button type="button" class="demo-fill" onclick="pkDemo()">Isi data contoh untuk mencoba →</button><p class="demo-note">Hanya mengisi formulir. Instalasi, bootstrap, dan penguncian tetap wajib.</p>
      </form></section></div></div>
      <script>let step=1;const titles=['','Data Perpustakaan','Pilih Jenis Perpustakaan','Buat Akun Admin'];function draw(){document.querySelectorAll('[data-step]').forEach(x=>x.hidden=+x.dataset.step!==step);document.getElementById('installTitle').textContent=titles[step];[1,2,3].forEach(n=>{const d=document.getElementById('dot'+n);d.className='step-dot '+(n===step?'on':n<step?'done':'');d.innerHTML=n<step?'✓':n});document.getElementById('line1').className='step-line'+(step>1?' on':'');document.getElementById('line2').className='step-line'+(step>2?' on':'');document.getElementById('back').style.visibility=step===1?'hidden':'visible';document.getElementById('next').innerHTML=step===3?'Selesai &amp; Buka Beranda':'Lanjut →'}function pkStep(dir){const form=document.getElementById('installForm');if(dir>0&&step===1&&!form.libraryName.reportValidity())return;if(dir>0&&step===3){if(!form.adminName.reportValidity()||!form.username.reportValidity()||!form.password.reportValidity()||!form.password2.reportValidity())return;if(form.password.value!==form.password2.value){form.password2.setCustomValidity('Kata sandi tidak sama');form.password2.reportValidity();form.password2.setCustomValidity('');return}form.submit();return}step=Math.max(1,Math.min(3,step+dir));draw()}function pkDemo(){const f=document.getElementById('installForm');f.libraryName.value='Perpustakaan Umum Daerah Kota Bandung';f.address.value='Jl. Kawaluyaan No. 12, Bandung';f.hours.value='Senin–Jumat 08.00–16.00';f.phone.value='(022) 750-1234';f.email.value='perpusda@bandungkota.go.id';f.adminName.value='Ratna Dewi';f.adminRole.value='Kepala Perpustakaan';f.adminEmail.value='ratna.dewi@bandungkota.go.id';f.username.value='admin';step=1;draw();f.libraryName.focus()}draw()</script>`));
  });
  app.post('/install', async c => {
    const cfg = await store.getConfig(); if (cfg.installed) return c.text('installer locked', 403);
    const f = await c.req.parseBody();
    if (env.BOOTSTRAP_SECRET && f.bootstrap !== env.BOOTSTRAP_SECRET) return c.text('bootstrap secret salah', 403);
    const value = (name, max) => String(f[name] || '').trim().slice(0, max);
    if (!value('libraryName', 160) || !PROFILES.includes(f.profile) || !value('username', 128) || String(f.password || '').length < 8 || f.password !== f.password2) return c.text('input tidak valid', 400);
    const config = { installed: true, libraryName: value('libraryName', 160), address: value('address', 240), hours: value('hours', 120), phone: value('phone', 60), email: value('email', 160), profile: f.profile, adminName: value('adminName', 120) || value('username', 128), adminRole: value('adminRole', 120) || 'Admin Perpustakaan', adminEmail: value('adminEmail', 160), appSecret: randomBytes(32).toString('hex'), installedAt: new Date().toISOString() };
    const ok = await store.install(config, value('username', 128), hashPw(String(f.password)), { title: 'Contoh Buku Demo', author: 'Tim Perpustakaan', kind: 'book' });
    if (!ok) return c.text('installer locked', 403); return c.redirect('/');
  });
  app.get('/login', async c => {
    const cfg = await store.getConfig(); if (!cfg.installed) return c.redirect('/install');
    return c.html(shell('Masuk', `<div class="login-wrap"><section class="login-art"><span class="logo-mark">${icon('library')}</span><h1>PustakaKu</h1><p>Sistem informasi perpustakaan yang ringkas, cepat, dan siap membantu pelayanan setiap hari.</p></section><section class="login-form"><form method="post" action="/login"><p class="eyebrow">${esc(cfg.libraryName)}</p><h2>Selamat datang kembali</h2><p class="text2" style="margin:0 0 25px">Masuk untuk mengelola perpustakaan.</p><div class="field"><label>Nama Pengguna</label><input name="username" required autocomplete="username" autofocus></div><div class="field"><label>Kata Sandi</label><input name="password" type="password" required autocomplete="current-password"></div><button class="primary" style="width:100%">Masuk ke PustakaKu ${icon('arrow')}</button></form></section></div>`));
  });
  app.post('/login', async c => {
    const f = await c.req.parseBody(); const admin = await store.findAdmin(String(f.username || ''));
    if (!admin || !verifyPw(String(f.password || ''), admin.passwordHash)) return c.text('login gagal', 401);
    const cfg = await store.getConfig(); c.header('Set-Cookie', `session=${encodeURIComponent(Buffer.from(admin.username).toString('base64url') + '.' + sign(cfg.appSecret, admin.username))}; HttpOnly; Path=/; SameSite=Lax`); return c.redirect('/');
  });
  app.get('/', async c => {
    c.header('Cache-Control', 'no-store');
    const cfg = await store.getConfig();
    if (!cfg.installed) return c.redirect('/install');
    const user = userForConfig(c, cfg);
    if (!user) return c.html(shell(cfg.libraryName, landingView(cfg, { icon, profileLabel: PROFILE_LABEL[cfg.profile] })));
    const { records, members, loans, revision } = await store.circulationSnapshot();
    if (revision !== circulationRevision(cfg)) return c.redirect('/');
    const greetingName = String(cfg.adminName || user).trim().split(/\s+/)[0];
    const byBook = new Map(records.map(r => [r.id, r.title]));
    const byMember = new Map(members.map(m => [m.id, m.name]));
    const now = new Date().toISOString();
    const today = dateLabel(now);
    const active = loans.filter(isActive);
    const overdue = active.filter(l => l.dueAt < now).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    const recent = loans.sort((a, b) => b.loanedAt.localeCompare(a.loanedAt)).slice(0, 5);
    const stats = [['book', records.length, 'Total Koleksi'], ['users', members.length, 'Anggota Terdaftar'], ['scan', loans.filter(l => dateLabel(l.loanedAt) === today).length, 'Peminjaman Hari Ini'], ['alert', overdue.length, 'Terlambat']];
    return c.html(layout(cfg, user, '/', 'Dashboard', 'Ringkasan aktivitas perpustakaan hari ini', `${pageIntro(`Selamat datang, ${esc(greetingName)}`, 'Berikut ringkasan perpustakaan hari ini (WIB).')}
    <div class="quick-banner"><span class="stat-icon">${icon('scan')}</span><span><strong>Meja sirkulasi</strong><p>Pindai kartu anggota dan barcode buku untuk mencatat transaksi.</p></span><a class="btn" href="/sirkulasi">Buka Sirkulasi ${icon('arrow')}</a></div>
    <div class="cards">${stats.map(([symbol, n, label]) => `<div class="card stat"><span class="stat-icon">${icon(symbol)}</span><div class="num">${n}</div><div class="lbl">${label}</div></div>`).join('')}</div>
    <div class="grid-wide desk-grid"><section class="card"><div class="section-head"><h3>Peringatan Keterlambatan</h3><span class="badge danger">${overdue.length} buku</span></div>${overdue.length ? `<div class="overdue-list">${overdue.slice(0, 5).map(l => `<div class="overdue"><span class="book-icon">${icon('book')}</span><span class="overdue-info"><strong>${esc(byBook.get(l.recordId))}</strong><small>${esc(byMember.get(l.memberId))} • jatuh tempo ${dateLabel(l.dueAt)}</small></span></div>`).join('')}</div>` : '<p class="text2">Tidak ada pinjaman terlambat.</p>'}</section>
    <section class="card"><div class="section-head"><h3>Peminjaman Terbaru</h3><a href="/sirkulasi">Lihat semua →</a></div>${recent.length ? `<div class="table-wrap"><table><thead><tr><th>Buku / Anggota</th><th>Jatuh tempo</th><th>Status</th></tr></thead><tbody>${recent.map(l => `<tr><td><strong>${esc(byBook.get(l.recordId))}</strong><small class="row-meta">${esc(byMember.get(l.memberId))}</small></td><td>${dateLabel(l.dueAt)}</td><td><span class="badge ${isActive(l) ? 'accent' : ''}">${isActive(l) ? 'Dipinjam' : 'Dikembalikan'}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="text2">Belum ada peminjaman.</p>'}</section></div>`));
  });
  app.get('/katalog', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const { records, loans, revision } = await store.circulationSnapshot();
    if (revision !== circulationRevision(g.cfg)) return c.redirect('/katalog');
    const qRaw = (c.req.query('q') || '').slice(0, 255); const q = qRaw.toLowerCase();
    const searchable = b => `${b.title} ${b.author} ${b.publisher || ''} ${b.isbn || ''} ${b.classification || ''}`.toLowerCase();
    const real = records.filter(r => !q || searchable(r).includes(q));
    const activeByBook = new Map();
    for (const l of loans) if (isActive(l)) {
      if (!activeByBook.has(l.recordId)) activeByBook.set(l.recordId, []);
      activeByBook.get(l.recordId).push(l);
    }
    const book = b => {
      const active = activeByBook.get(b.id) || [];
      return `<article class="card book-card"><div class="cover" style="background:#7c5e43"><small>${b.year || 'Koleksi'}</small><strong>${esc(b.title)}</strong></div><strong>${esc(b.title)}</strong><small>${esc(b.author)}</small><div class="chips" style="margin-top:9px"><span class="badge">${esc(b.classification || b.kind)}</span>${b.isbn ? `<span class="badge mono">${esc(b.isbn)}</span>` : ''}</div>${b.publisher ? `<small>${esc(b.publisher)}${b.year ? ` • ${b.year}` : ''}</small>` : ''}${b.kind === 'book' ? `<div class="book-meta"><span class="badge accent">${copiesOf(b) - active.length} dari ${copiesOf(b)} tersedia</span></div>${copiesView(b, active)}` : ''}</article>`;
    };
    const importedParam = c.req.query('imported'); const imported = Number(importedParam); const skipped = Number(c.req.query('skipped')); const errors = Number(c.req.query('errors'));
    const notice = importedParam !== undefined && Number.isFinite(imported) ? `<div class="notice"><strong>Impor selesai.</strong><div class="report-grid"><div class="report-num"><strong>${imported}</strong><small>Disisipkan</small></div><div class="report-num"><strong>${skipped || 0}</strong><small>Dilewati</small></div><div class="report-num"><strong>${errors || 0}</strong><small>Error validasi</small></div></div>${errors || skipped ? '<span>Baris duplikat atau tidak valid tidak disimpan.</span>' : '<span>Semua baris berhasil disimpan.</span>'}</div>` : '';
    const importPanel = `<details class="card" style="margin-bottom:18px"${c.req.query('import') === '1' ? ' open' : ''}><summary style="cursor:pointer;font-weight:800">Impor Buku CSV / JSON</summary><div class="grid2" style="margin-top:18px"><form class="upload-zone" method="post" action="/api/books/import?redirect=1" enctype="multipart/form-data"><h3>Unggah berkas</h3><p class="text2" style="font-size:12px;line-height:1.6">CSV: <span class="mono">judul,pengarang,penerbit,tahun,isbn,klasifikasi,eksemplar</span>. JSON dapat berupa array atau objek <span class="mono">books</span>. Maks. 2 MB / 5.000 baris.</p><div class="field"><input type="file" name="file" accept=".csv,.json,text/csv,application/json" required></div><button class="primary">${icon('download')} Unggah &amp; Impor</button></form><form class="upload-zone" method="post" action="/api/books/seed?redirect=1"><h3>Data contoh Indonesia</h3><p class="text2" style="font-size:12px;line-height:1.6">Tambahkan 20 judul realistis Indonesia untuk mencoba katalog. Duplikat ISBN atau judul/pengarang otomatis dilewati.</p><button class="ghost">+ Tambahkan 20 Buku Contoh</button></form></div></details>`;
    return c.html(layout(g.cfg, g.user, '/katalog', 'Katalog & OPAC', 'Cari dan telusuri koleksi buku', `${pageIntro('Katalog & OPAC', 'Cari judul dan lihat kode eksemplar untuk sirkulasi.', '<a class="btn primary" href="/katalog?import=1">+ Impor Buku</a>')}${notice}${importPanel}<form method="get" class="toolbar"><div class="search">${icon('search')}<input name="q" aria-label="Cari buku" value="${esc(qRaw)}" placeholder="Cari judul, pengarang, penerbit, ISBN, atau klasifikasi…"></div><button class="primary">Cari</button></form><p class="hint" style="margin-bottom:14px">${real.length} judul ditampilkan.</p><div class="bookgrid">${real.map(book).join('')}</div>${!real.length ? '<div class="card"><strong>Tidak ada buku yang cocok.</strong><p class="muted">Coba kata kunci lain.</p></div>' : ''}`));
  });
  app.get('/laporan', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect; const max = Math.max(...DEMO_CATEGORIES.map(x => x[1]));
    return c.html(layout(g.cfg, g.user, '/laporan', 'Laporan', 'Ringkasan dan unduhan laporan', `${pageIntro('Laporan', 'Ringkasan bulanan untuk pimpinan.', `<span style="display:flex;gap:8px"><button class="btn ghost" onclick="window.print()">Cetak</button><a class="btn primary" href="/api/backup">${icon('download')} Cadangkan</a></span>`)}<div class="toolbar"><select><option>Januari 2026</option><option>Desember 2025</option><option>November 2025</option></select><button class="ghost">${icon('download')} Unduh</button></div><div class="cards">${[['Total Peminjaman','1.284','Naik 12% dari bulan lalu'],['Pengembalian','1.196','Tepat waktu 93%'],['Keterlambatan','88','Rata-rata 4 hari terlambat'],['Denda Terkumpul','Rp 1,2 jt','Rp 1.000 / hari / buku']].map(([l,n,s]) => `<div class="card stat"><div class="num">${n}</div><div class="lbl">${l} ${demoTag}</div><div class="sub">${s}</div></div>`).join('')}</div><div class="grid2"><div class="card"><div class="section-head"><h3>Peminjaman per Kategori ${demoTag}</h3></div>${DEMO_CATEGORIES.map(([cat,n]) => `<div class="bar-row"><strong>${cat}</strong><div class="bar"><i style="width:${Math.round(n/max*100)}%"></i></div><span>${n}</span></div>`).join('')}</div><div class="card"><div class="section-head"><h3>Ringkasan untuk Pimpinan ${demoTag}</h3></div>${[['Kunjungan','2.340 orang'],['Peminjaman terbanyak','Fiksi & Pengembangan Diri'],['Anggota baru','23 orang'],['Buku rusak','4 eksemplar']].map(([l,n]) => `<div class="switch-row"><span class="text2" style="font-size:12px">${l}</span><strong>${n}</strong></div>`).join('')}</div></div><div class="card" style="margin-top:18px"><div class="section-head"><h3>Daftar Buku Terlambat Bulan Ini ${demoTag}</h3></div><div class="table-wrap"><table><thead><tr><th>Buku</th><th>Anggota</th><th>Jatuh Tempo</th><th>Terlambat</th><th>Denda</th></tr></thead><tbody>${DEMO_OVERDUE.map(o => `<tr><td><strong>${o.title}</strong></td><td>${o.name}</td><td>${o.due}</td><td><span class="badge danger">${o.days} hari</span></td><td class="danger"><strong>${o.fine}</strong></td></tr>`).join('')}</tbody></table></div></div>`));
  });
  app.get('/pengaturan', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    return c.html(layout(g.cfg, g.user, '/pengaturan', 'Pengaturan & Profil', 'Data perpustakaan dan akun admin', `${pageIntro('Pengaturan & Profil', 'Ubah data perpustakaan dan lihat informasi akun admin.')}<div class="setting-grid"><div>
    <form class="card" method="post" action="/pengaturan"><div class="section-head"><h3>Profil Perpustakaan</h3></div><p class="hint">Nama dan informasi kontak berikut ditampilkan di beranda publik.</p><div class="field"><label>Nama Perpustakaan</label><input name="libraryName" required maxlength="160" value="${esc(g.cfg.libraryName)}"></div><div class="field"><label>Alamat</label><input name="address" maxlength="240" value="${esc(g.cfg.address || '')}"></div><div class="form-grid"><div class="field"><label>Telepon</label><input name="phone" maxlength="60" value="${esc(g.cfg.phone || '')}"></div><div class="field"><label>Jam Operasional</label><input name="hours" maxlength="120" value="${esc(g.cfg.hours || '')}"></div></div><div class="field"><label>Email Perpustakaan</label><input name="email" type="email" maxlength="160" value="${esc(g.cfg.email || '')}"></div><button class="primary">Simpan Perubahan</button></form>
    <div class="card" style="margin-top:18px"><div class="section-head"><h3>Jenis Perpustakaan</h3></div><strong>${PROFILE_LABEL[g.cfg.profile]}</strong><p class="hint">${PROFILE_LOCKED} Pemulihan cadangan hanya menerima jenis yang sama.</p>
    <details style="margin-top:18px"><summary>Reset Jenis Perpustakaan</summary><p class="text2">Reset hanya mengubah jenis. Koleksi, anggota, riwayat pinjaman, akun admin, dan pengaturan lainnya tetap tersimpan.</p>
    <form method="post" action="/pengaturan/reset-jenis"><div class="field"><label for="newProfile">Jenis baru</label><select id="newProfile" name="newProfile" required><option value="" selected disabled>Pilih jenis baru</option>${PROFILES.filter(p => p !== g.cfg.profile).map(p => `<option value="${p}">${PROFILE_LABEL[p]}</option>`).join('')}</select></div>
    <div class="field"><label for="resetPassword">Kata sandi admin saat ini</label><input id="resetPassword" name="password" type="password" autocomplete="current-password" required></div><div class="field"><label class="confirm-reset"><input type="checkbox" name="confirm" value="yes" required> Saya mengonfirmasi perubahan jenis perpustakaan.</label></div><button class="primary">Reset Jenis Perpustakaan</button></form></details></div></div>
    <div><div class="card"><div class="section-head"><h3>Aturan Peminjaman</h3></div><p class="text2">Masa pinjam ${LOAN_DAYS} hari. Denda dan pengingat otomatis belum tersedia.</p><div class="switch-row"><span><strong>Mode gelap</strong><small>Tampilan hitam–abu untuk ruangan redup</small></span><button type="button" class="ghost" onclick="pkTheme()">${icon('sun')} Ganti</button></div></div><div class="card" style="margin-top:18px"><div class="section-head"><h3>Akun Admin</h3></div><div class="member-cell"><span class="avatar">${esc(initials(g.cfg.adminName || g.user))}</span><span><strong>${esc(g.cfg.adminName || g.user)}</strong><small>${esc(g.cfg.adminRole || 'Admin Perpustakaan')}</small></span></div><div style="margin-top:18px"><a class="btn ghost" href="/api/backup">${icon('download')} Unduh backup lengkap</a></div></div></div></div>`));
  });
  async function saveConfig(c, fields, gen, expectedProfile) {
    try { await store.updateConfigFields(fields, gen, expectedProfile); }
    catch (e) {
      if (e.code === 'PROFILE_LOCKED') return c.text(PROFILE_LOCKED, 409);
      if (e.code === 'STALE') return c.text(STALE_CONFIG, 409);
      throw e;
    }
    return c.redirect('/pengaturan');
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
    return saveConfig(c, fields, g.gen, g.cfg.profile);
  });
  app.post('/pengaturan/reset-jenis', async c => {
    const g = await guard(c); if (g.redirect) return g.redirect;
    const f = await c.req.parseBody({ all: true });
    if (f.confirm !== 'yes') return c.text('Konfirmasi perubahan jenis perpustakaan wajib dicentang.', 400);
    if (!PROFILES.includes(f.newProfile) || f.newProfile === g.cfg.profile) return c.text('Pilih jenis perpustakaan baru yang berbeda.', 400);
    const admin = await store.findAdmin(g.user);
    if (!admin || typeof f.password !== 'string' || !verifyPw(f.password, admin.passwordHash)) return c.text('Kata sandi admin salah.', 403);
    return saveConfig(c, { profile: f.newProfile }, g.gen, g.cfg.profile);
  });
  async function importBooks(c, rows) {
    const errors = [], valid = [];
    rows.forEach((row, index) => { const normalized = normalizeBook(row, row?._row || index + 1); if (normalized.error) errors.push(normalized.error); else valid.push(normalized.record); });
    const gen = store.generation ?? 0; let inserted = 0, skipped = [];
    for (let offset = 0; offset < valid.length; offset += IMPORT_CHUNK_SIZE) {
      const result = await store.importRecords(valid.slice(offset, offset + IMPORT_CHUNK_SIZE), gen);
      inserted += result.inserted; skipped = skipped.concat(result.skipped);
    }
    const report = { total: rows.length, valid: valid.length, inserted, skipped: skipped.length, errors: errors.length, details: { skipped: skipped.slice(0, 100), errors: errors.slice(0, 100) } };
    if (c.req.query('redirect') === '1') return c.redirect(`/katalog?imported=${inserted}&skipped=${skipped.length}&errors=${errors.length}&import=1`);
    return c.json(report, errors.length && !inserted ? 422 : 200);
  }
  app.post('/api/books/import', async c => {
    if (!await sessionUser(c)) return c.text('unauthorized', 401);
    const declaredSize = Number(c.req.header('content-length') || 0); if (declaredSize > IMPORT_LIMIT_BYTES) return c.json({ error: 'berkas terlalu besar (maks. 2 MB)' }, 413);
    const type = c.req.header('content-type') || ''; let content = '', format = '';
    if (type.includes('multipart/form-data')) {
      const form = await c.req.formData().catch(() => null); const file = form?.get('file');
      if (!file || typeof file === 'string') return c.json({ error: 'berkas CSV/JSON wajib diunggah' }, 400);
      if (file.size > IMPORT_LIMIT_BYTES) return c.json({ error: 'berkas terlalu besar (maks. 2 MB)' }, 413);
      content = await file.text(); format = `${file.name} ${file.type}`;
    } else {
      content = await c.req.text(); if (Buffer.byteLength(content) > IMPORT_LIMIT_BYTES) return c.json({ error: 'berkas terlalu besar (maks. 2 MB)' }, 413); format = type;
    }
    let rows; try { rows = parseImport(content, format); } catch (e) { return c.json({ error: e.message }, 400); }
    try { return await importBooks(c, rows); } catch (e) { return c.text(e.code === 'STALE' ? 'stale generation' : 'storage error', e.code === 'STALE' ? 409 : 500); }
  });
  app.post('/api/books/seed', async c => {
    if (!await sessionUser(c)) return c.text('unauthorized', 401);
    try { return await importBooks(c, SAMPLE_BOOKS); } catch (e) { return c.text(e.code === 'STALE' ? 'stale generation' : 'storage error', e.code === 'STALE' ? 409 : 500); }
  });
  app.get('/api/records', async c => await sessionUser(c) ? c.json(await store.listRecords()) : c.text('unauthorized', 401));
  app.post('/api/records', async c => { if (!await sessionUser(c)) return c.text('unauthorized', 401); const gen = store.generation ?? 0; const b = await c.req.json().catch(() => null); if (!await sessionUser(c)) return c.text('unauthorized', 401); if (!b || typeof b.title !== 'string' || !b.title.trim() || typeof b.author !== 'string' || !b.author.trim()) return c.text('invalid', 400); try { return c.json(await store.addRecord({ title: b.title.trim(), author: b.author.trim(), kind: typeof b.kind === 'string' && b.kind.trim() ? b.kind : 'book' }, gen), 201); } catch (e) { return c.text(e.code === 'STALE' ? 'stale generation' : 'storage error', e.code === 'STALE' ? 409 : 500); } });
  app.get('/api/backup', async c => {
    c.header('Cache-Control', 'no-store');
    if (!await sessionUser(c)) return c.text('unauthorized', 401);
    const data = await store.exportAll();
    if (!userForConfig(c, data.config)) return c.text('unauthorized', 401);
    return c.json({ exportedAt: new Date().toISOString(), data });
  });
  app.post('/api/restore', async c => {
    const { config, gen } = await store.getConfigSnapshot();
    if (!userForConfig(c, config)) return c.text('unauthorized', 401);
    const b = await c.req.json().catch(() => null); const data = b?.data || b;
    try { validateBackup(data); } catch { return c.text('backup tidak valid', 400); }
    try { await store.importAll(data, gen); }
    catch (e) {
      if (e.code === 'PROFILE_LOCKED') return c.text('Jenis perpustakaan pada cadangan berbeda. Pemulihan hanya menerima cadangan dengan jenis yang sama.', 409);
      if (e.code === 'STALE') return c.text(STALE_CONFIG, 409);
      throw e;
    }
    return c.json({ ok: true, records: data.records.length });
  });
  return app;
}
