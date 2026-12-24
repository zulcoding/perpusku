const BRAND = '#14532d';

const tokens = `
html[data-theme=rindang]{color-scheme:light;--bg:#faf6ee;--surface:#fff;--surface2:#f4efe5;--text:#17251d;--text2:#435448;--muted:#57695c;--border:#e4e4d9;--control-border:#858b7d;--accent:#166534;--accent-soft:#e8f2e9;--accent-text:#14532d;--brand:${BRAND};--on-brand:#f7fbf3;--brand-muted:#deede0;--danger:#96382c;--danger-soft:#fbeeea;--warn:#795016;--warn-soft:#fbefd7;--shadow:0 10px 26px #243a2310;--radius:18px;
  --font-body:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--font-mono:ui-monospace,monospace;--text-base:16px;--line-base:1.55;
  --space-xs:.5rem;--space-sm:.75rem;--space-md:1rem;--radius-sm:10px;--radius-lg:22px
}
@media screen{html[data-theme=rindang][data-color-mode=dark]{color-scheme:dark;--bg:#142019;--surface:#1d2b22;--surface2:#25382c;--text:#f1f5e9;--text2:#d1ded2;--muted:#b0c3b4;--border:#3a4d40;--control-border:#879e8e;--accent:#9ad7a6;--accent-soft:#294737;--accent-text:#d0ead4;--danger:#ffbcb1;--danger-soft:#492d2a;--warn:#f3d196;--warn-soft:#483b2a;--shadow:0 10px 26px #0003}}
`;

const overrides = `
.hero::before,.hero::after{content:'';pointer-events:none;position:absolute;z-index:-1;width:37rem;height:37rem;right:-17rem;top:-18rem;border:1px solid #f5f0d333;border-radius:50%}.hero::after{right:-22rem;top:-21rem;width:45rem;height:45rem}
.hero .eyebrow{color:#f7d891}.hero-search button.primary{background:#f5d28b;color:#273424}.hero-search :focus-visible,.quick-banner :focus-visible{outline-color:#f5d28b}
.cover{background:#dcece1;color:#194b30}.cover.tone-1{background:#f4e5c8;color:#734b27}.cover.tone-2{background:#dfe9ed;color:#2d5261}.cover.tone-3{background:#efdfdf;color:#713e43}
`;

export const rindang = Object.freeze({
  id: 'rindang',
  name: 'Rindang',
  description: 'Nuansa krem dan hijau tua dengan navigasi atas dan kartu lega.',
  layout: 'topbar',
  themeColor: BRAND,
  tokens,
  overrides,
});
