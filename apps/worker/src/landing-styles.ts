export const css = `
@font-face{font-family:"Libre Caslon Condensed";font-weight:400;font-display:swap;src:url(/fonts/libre-caslon-condensed-400.woff2) format("woff2")}
@font-face{font-family:"Libre Caslon Condensed";font-weight:600;font-display:swap;src:url(/fonts/libre-caslon-condensed-600.woff2) format("woff2")}
@font-face{font-family:"Libre Franklin";font-weight:400;font-display:swap;src:url(/fonts/libre-franklin-400.woff2) format("woff2")}
@font-face{font-family:"Libre Franklin";font-weight:600;font-display:swap;src:url(/fonts/libre-franklin-600.woff2) format("woff2")}
:root{
  --paper:#faf8f4;--ink:#141413;--soft:#56534c;--rule:#cbc7bd;--shade:#efece4;--screen:#e4e2db;
  --serif:"Libre Caslon Condensed","Iowan Old Style",Palatino,Georgia,serif;
  --sans:"Libre Franklin","Franklin Gothic Medium","Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --gutter:clamp(1.25rem,3vw,2.5rem);
}
*,*::before,*::after{box-sizing:border-box}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:400 1rem/1.55 var(--sans)}
.sheet{max-width:78rem;margin:0 auto;padding:0 var(--gutter)}
h1,h2,h3,p,dl,dd,ol,ul,figure{margin:0;padding:0}
p,dd,li{text-wrap:pretty}
h1,h2,h3{font-family:var(--serif);font-weight:600;text-wrap:balance}
h2{font-size:clamp(2.25rem,4.6vw,3.5rem);line-height:1;letter-spacing:-.01em}
h3{font-size:1.75rem;line-height:1.1}
a{color:inherit;text-underline-offset:.2em;text-decoration-thickness:1px}
a:hover{text-decoration-thickness:2px}
code{font:.9em var(--mono)}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
[hidden]{display:none!important}
/* Chapters keep their own EPUB stylesheet, so drop the page styles inside them. */
.book *{all:revert}
.skip{position:absolute;left:-99rem}
.skip:focus{left:1rem;top:1rem;z-index:2;background:var(--paper);padding:.5rem 1rem}

.masthead{display:grid;grid-template-columns:1fr auto 1fr;align-items:end;gap:1.5rem;padding:1.5rem 0 .75rem}
.nameplate{font:600 clamp(3.5rem,9vw,7rem)/.85 var(--serif);letter-spacing:-.02em;text-decoration:none}
.masthead p{font-size:.875rem;line-height:1.4;color:var(--soft);max-width:14rem}
.masthead p:last-child{justify-self:end;text-align:right}
.sections{border-top:4px solid;border-bottom:1px solid;padding:.6rem 0;display:flex;flex-wrap:wrap;justify-content:center;gap:.25rem 2rem;font-size:.9375rem}
.sections a{text-decoration:none}
.sections a:hover{text-decoration:underline}
.notice{margin-top:1.5rem;border:2px solid;padding:1rem 1.25rem}

.lead{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:calc(var(--gutter)*2);padding:2.5rem 0 3.5rem}
.lead>div+div{position:relative}
.lead>div+div::before{content:"";position:absolute;inset:0 auto 0 calc(var(--gutter)*-1);border-left:1px solid var(--rule)}
h1{font-size:clamp(3.25rem,7.6vw,6.5rem);line-height:.92;letter-spacing:-.02em}
.deck{font:400 clamp(1.35rem,2.1vw,1.7rem)/1.35 var(--serif);margin-top:2rem;max-width:34ch}
.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.75rem}
.button{display:inline-block;font:600 1rem/1.2 var(--sans);padding:.85rem 1.25rem;border:2px solid var(--ink);background:var(--paper);color:var(--ink);text-decoration:none;cursor:pointer;text-align:center}
.button.solid,.button:hover{background:var(--ink);color:var(--paper)}
.button.solid:hover{background:var(--paper);color:var(--ink)}
.button:disabled{opacity:.5;cursor:progress}
.asks{margin-top:2.75rem;border-top:1px solid;padding-top:1rem;display:grid;grid-template-columns:1fr 1fr;gap:1rem calc(var(--gutter)*1.5)}
.asks p:first-child{grid-column:1/-1;font-weight:600}
.asks q{font:400 1.3rem/1.3 var(--serif);display:block}
.asks span{display:block;margin-top:.35rem;color:var(--soft);font-size:.875rem}

.reader{max-width:25rem;margin:0 auto}
.device{background:#262523;border-radius:1.1rem;padding:1.35rem 1.2rem 2.6rem;box-shadow:inset 0 0 0 1px #45433f}
.screen{position:relative;aspect-ratio:3/4;overflow:hidden;background:#fff;filter:grayscale(1);container-type:size}
.view{position:absolute;inset:7cqw 7cqw 10cqw;overflow:hidden}
.cover-open .view{inset:0}
.book{height:100%;column-fill:auto;column-gap:14cqw;column-width:86cqw}
.cover-open .book{column-width:auto}
.folio{position:absolute;left:7cqw;right:7cqw;bottom:2.5cqw;display:flex;justify-content:space-between;font:400 3.2cqw/1.4 var(--sans);color:#3a3935}
.cover-open .folio{display:none}
/* Pointer taps are handled on the screen so links near the edge stay clickable. */
.turn{position:absolute;inset:0 auto 0 0;width:28%;border:0;background:none;padding:0;pointer-events:none}
.turn.next{left:auto;right:0}
.screen{cursor:pointer}
.turn:focus-visible{outline-offset:-6px}
/* Tints white artwork to the color of the panel. */
.screen::before{content:"";position:absolute;inset:0;z-index:1;background:var(--screen);mix-blend-mode:multiply;pointer-events:none}
.screen::after{z-index:2;content:"";position:absolute;inset:0;background:var(--ink);opacity:0;pointer-events:none}
.screen.refresh::after{animation:refresh .3s linear}
@keyframes refresh{0%,35%{opacity:.92}36%,60%{opacity:0}61%,75%{opacity:.18}100%{opacity:0}}
.reader-tabs{display:grid;grid-template-columns:repeat(4,1fr);margin-top:1rem;border:1px solid}
.reader-tabs button{font:600 .875rem/1 var(--sans);padding:.75rem .25rem;border:0;border-left:1px solid;background:none;color:inherit;cursor:pointer}
.reader-tabs button:first-child{border-left:0}
.reader-tabs [aria-pressed=false]:hover{background:var(--shade)}
.reader-tabs [aria-pressed=true]{background:var(--ink);color:var(--paper)}
.reader figcaption.about{margin-top:.75rem;font-size:.875rem;color:var(--soft)}

section{border-top:4px solid;padding:1.5rem 0 4rem;scroll-margin-top:1rem}
.intro{max-width:62ch;margin-top:1rem}
.tools{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,8fr);gap:calc(var(--gutter)*2)}
.tools dl{display:grid;grid-template-columns:1fr 1fr;column-gap:calc(var(--gutter)*1.5)}
.tools dl div{border-top:1px solid var(--rule);padding:.9rem 0 1.25rem}
.tools dl div:nth-child(-n+2){border-top:0;padding-top:.35rem}
dt{font-weight:600}
.tools dt{font:600 1rem var(--mono)}
.tools dd{margin-top:.3rem}

.plans{display:grid;grid-template-columns:1fr 1fr;column-gap:calc(var(--gutter)*2);margin-top:2rem;grid-template-rows:repeat(9,auto)}
.plan{display:grid;grid-row:span 9;grid-template-rows:subgrid;row-gap:0;position:relative}
.plan+.plan::before{content:"";position:absolute;inset:0 auto 0 calc(var(--gutter)*-1);border-left:1px solid}
.plan dl{display:contents}
.plan dl div{border-top:1px solid var(--rule);padding:.8rem 0;display:grid;grid-template-columns:8.5rem 1fr;gap:1rem}
.price{font:400 1.5rem/1.2 var(--serif);padding:.4rem 0 1.25rem}
.price b{font-size:3.5rem;font-weight:600;line-height:1}
.plan .cta{border-top:1px solid var(--rule);padding-top:1.25rem}
.fine{font-size:.875rem;color:var(--soft);margin-top:.75rem;max-width:48ch}

.connect{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:calc(var(--gutter)*2);margin-top:2rem}
label{font-weight:600;display:block}
input[type=email]{width:100%;font:400 1.125rem var(--sans);padding:.8rem .9rem;border:2px solid;border-radius:0;background:#fff;color:inherit;margin:.4rem 0 .75rem}
.check{display:flex;gap:.6rem;align-items:start;font-weight:400;font-size:.9375rem;margin-bottom:1rem}
.check input{accent-color:var(--ink);width:1.1rem;height:1.1rem;margin:.2rem 0 0;flex:none}
.status{margin-top:1rem}
.waitlist{margin-top:1rem;scroll-margin-top:1rem}
.before-button{margin:0 0 1rem}
.status.error{border-left:4px solid;padding-left:.75rem;font-weight:600}
.issued{margin-top:1.25rem;border-top:1px solid;padding-top:1rem}
.issued .actions{margin-top:1rem}
.switch{display:flex;flex-wrap:wrap;gap:0 1.5rem;border-bottom:1px solid}
.switch button{font:600 1rem/1.2 var(--sans);background:none;border:0;border-bottom:4px solid transparent;padding:.6rem 0;color:var(--soft);cursor:pointer;margin-bottom:-1px}
.switch button:hover{color:var(--ink)}
.switch [aria-selected=true]{color:var(--ink);border-color:var(--ink)}
.hosts{border-bottom:0;margin-bottom:.25rem}
.hosts button{font:600 1.5rem/1.2 var(--serif)}
.code{position:relative;margin-top:1rem}
pre{margin:0;background:var(--ink);color:var(--paper);font:.875rem/1.6 var(--mono);padding:1.1rem 1.2rem;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:2}
.code pre{padding-top:3.4rem;min-height:15rem}
.copy{font:600 .875rem/1 var(--sans);background:var(--paper);color:var(--ink);border:0;padding:.55rem .8rem;cursor:pointer}
.copy:hover{background:var(--rule)}
.code .copy{position:absolute;top:.8rem;right:.8rem}
.code .where{position:absolute;top:1.1rem;left:1.2rem;color:var(--rule);font-size:.8125rem;max-width:calc(100% - 7rem);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.code :focus-visible,.issued pre:focus-visible{outline-color:var(--paper);outline-offset:-5px}

.steps{list-style:none;display:grid;grid-template-columns:repeat(3,1fr);gap:calc(var(--gutter)*1.5);margin-top:2rem;counter-reset:step}
.steps li{counter-increment:step;border-top:1px solid;padding-top:.75rem}
.steps li::before{content:counter(step);font:600 3.5rem/1 var(--serif);display:block}
.steps h3{margin:.25rem 0 .6rem}
.sender{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin-top:.75rem;border:1px solid;padding:.6rem .75rem}
.sender code{overflow-wrap:anywhere;flex:1 1 10rem}
.sender .copy{background:var(--ink);color:var(--paper)}
footer{border-top:4px solid;padding:1.25rem 0 3rem;display:flex;flex-wrap:wrap;gap:.5rem 2rem;justify-content:space-between;font-size:.875rem}

.legal-links{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem}
.legal-links button{font:inherit;color:inherit;background:none;border:0;padding:0;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.2em;cursor:pointer}
.legal-links button:hover{text-decoration-thickness:2px}
.consent{position:fixed;z-index:3;right:1rem;bottom:1rem;left:1rem;max-width:34rem;margin-left:auto;padding:1rem 1.25rem;border:2px solid;background:var(--paper);font-size:.9375rem}
.choices{display:flex;gap:.75rem;margin-top:.9rem}
.choices .button{flex:1;padding:.65rem 1rem}
.masthead.small{display:block;text-align:center}
.masthead.small .nameplate{font-size:clamp(2.75rem,6vw,4rem);display:inline-block}
.prose{max-width:44rem;margin:0 auto;padding:2.5rem 0 4rem}
.prose h1{font-size:clamp(2.75rem,6vw,4.5rem)}
.prose .deck{margin-top:1rem}
.prose h2{font-size:clamp(1.75rem,3vw,2.25rem);line-height:1.1;margin-top:2.5rem;padding-top:1rem;border-top:1px solid}
.prose h2~p,.prose dl,.prose ul{margin-top:1rem}
.prose ul{padding-left:1.25rem}
.prose li+li{margin-top:.4rem}
.prose dl div{padding:.8rem 0;border-top:1px solid var(--rule)}
.prose dl div:first-child{border-top:0;padding-top:0}
.prose dd{margin-top:.2rem}

@media (max-width:56rem){
  .lead,.tools,.connect{grid-template-columns:minmax(0,1fr)}
  .lead>div+div::before{display:none}
  .masthead{grid-template-columns:1fr}
  .masthead p{display:none}
  .nameplate{font-size:clamp(4rem,20vw,7rem);text-align:center}
  .tools{gap:2rem}
}
@media (max-width:44rem){
  .plans,.steps,.asks,.tools dl{grid-template-columns:minmax(0,1fr)}
  .plans{grid-template-rows:none}
  .plan{grid-row:auto;grid-template-rows:none}
  .plan+.plan{margin-top:2.5rem;border-top:1px solid;padding-top:1.5rem}
  .plan+.plan::before{display:none}
  .plan dl div{grid-template-columns:7rem 1fr}
  .tools dl div:nth-child(2){border-top:1px solid var(--rule);padding-top:.9rem}
  .sections{justify-content:flex-start;gap:.25rem 1.25rem}
  .actions .button{flex:1 1 100%}
}
@media (prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  .screen.refresh::after{animation:none}
}
`
