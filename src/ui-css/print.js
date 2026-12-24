export const PRINT_AND_A11Y_CSS = `
@media screen{.print-only{display:none}}
@media print{body{background:white;color:black}.site-header,.skip-link,.print-actions{display:none}.card{box-shadow:none;break-inside:avoid}.content{padding:0}}
.skip-link{position:absolute;top:0;left:1rem;z-index:2;padding:.65rem;background:var(--surface);transform:translateY(-130%)}.skip-link:focus{transform:none}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
`;
