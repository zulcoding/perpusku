export const TOPBAR_RESPONSIVE_CSS = `
@media(max-width:719px){.menu-toggle[aria-expanded=false]:not([hidden])+.site-nav{display:none}.site-nav{align-items:stretch}.site-nav>a:not(.btn){flex:1 1 40%}}
@media(min-width:720px){.header-row{padding-block:1rem}.menu-toggle.ghost{display:none}.site-nav{width:auto}.staff-account{display:flex;align-items:center;gap:.6rem;font-size:.85rem}.staff-tabs{width:100%;margin-top:.1rem;border-top:1px solid var(--border);padding-top:.55rem}}
`;

export const RESPONSIVE_CSS = `
@media(min-width:35rem){.wrap{width:min(100% - 3rem,72rem)}.bookgrid{grid-template-columns:repeat(2,minmax(0,1fr))}.hero-search{grid-template-columns:minmax(0,1fr) auto}.form-grid,.grid2{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(min-width:720px){.cards{grid-template-columns:repeat(4,minmax(0,1fr));gap:.85rem}.stat{flex-direction:row;align-items:center}.hero{grid-template-columns:minmax(0,1.7fr) minmax(0,1fr);align-items:center}.hero-art{display:block;width:min(100%,21rem);margin-inline:auto}.hero-art svg{display:block;width:100%;height:auto}.catalog-form{grid-template-columns:minmax(0,2fr) repeat(3,minmax(0,1fr))}.catalog-query{grid-column:auto}.filter-actions{grid-column:2/-1;justify-content:flex-end}.login-wrap{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
@media(min-width:56rem){.bookgrid{grid-template-columns:repeat(3,minmax(0,1fr))}.grid-wide{grid-template-columns:minmax(0,1.55fr) minmax(0,1fr)}.setting-grid{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)}.installer{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}.install-aside{display:block}.step-wrap span{display:inline}}
`;
