export const RESPONSIVE_CSS = `
@media(max-width:30rem){.catalog-form{gap:.5rem}.catalog-form select{font-size:.8125rem;padding-inline:.45rem}}
@media(min-width:35rem){.wrap{width:min(100% - 3rem,72rem)}.bookgrid{grid-template-columns:repeat(2,minmax(0,1fr))}.hero-search{grid-template-columns:minmax(0,1fr) auto}.form-grid,.grid2{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(min-width:720px){.cards{grid-template-columns:repeat(4,minmax(0,1fr));gap:.85rem}.stat{flex-direction:row;align-items:center}.catalog-form{grid-template-columns:minmax(0,2fr) repeat(3,minmax(0,1fr))}.catalog-query{grid-column:auto}.filter-actions{grid-column:2/-1;justify-content:flex-end}.login-wrap{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
@media(min-width:56rem){.bookgrid{grid-template-columns:repeat(3,minmax(0,1fr))}.grid-wide{grid-template-columns:minmax(0,1.55fr) minmax(0,1fr)}.setting-grid{grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)}.installer{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}.install-aside{display:block}.step-wrap span{display:inline}}
`;
