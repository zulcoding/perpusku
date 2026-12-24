export const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:var(--text-base)/var(--line-base) var(--font-body);overflow-wrap:anywhere}
a{color:var(--accent-text);text-underline-offset:.18em}
button,summary{cursor:pointer}
h1,h2,h3,p{margin:0 0 .6em}h1,h2,h3{line-height:1.16}h1{font-size:clamp(1.9rem,4.5vw,3rem);letter-spacing:-.045em}h2{font-size:clamp(1.3rem,3vw,1.8rem);letter-spacing:-.03em}h3{font-size:1rem}p:last-child{margin-bottom:0}
`;
