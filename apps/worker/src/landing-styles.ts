import { fade } from './dither.js'

// Every color here is one of the 16 grays an e-ink screen can draw: #000, #111, #222 and so on.
export const css = `
@font-face{font-family:"Libre Caslon Condensed";font-weight:400;font-display:swap;src:url(/fonts/libre-caslon-condensed-400.woff2) format("woff2")}
@font-face{font-family:"Libre Caslon Condensed";font-weight:600;font-display:swap;src:url(/fonts/libre-caslon-condensed-600.woff2) format("woff2")}
@font-face{font-family:"Libre Franklin";font-weight:400;font-display:swap;src:url(/fonts/libre-franklin-400.woff2) format("woff2")}
@font-face{font-family:"Libre Franklin";font-weight:600;font-display:swap;src:url(/fonts/libre-franklin-600.woff2) format("woff2")}
:root{
  --ground:#eee;--shade:#ddd;--rule:#bbb;--soft:#555;--ink:#111;
  --serif:"Libre Caslon Condensed","Iowan Old Style",Palatino,Georgia,serif;
  --sans:"Libre Franklin","Franklin Gothic Medium","Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
}
*,*::before,*::after{box-sizing:border-box}
/* The script sets --notice to the room the ad notice takes, so it never covers what has focus. */
html{-webkit-text-size-adjust:100%;scroll-padding-bottom:var(--notice,0px)}
body{margin:0;background:var(--ground);color:var(--ink);font:400 1.0625rem/1.5 var(--sans)}
h1,h2,h3,p,dl,dd,ol,ul,figure,pre{margin:0;padding:0}
p,dd,li{text-wrap:pretty}
h1{font:600 clamp(2.9rem,15vw,6.75rem)/.93 var(--serif);letter-spacing:-.022em;text-wrap:balance}
h2{font:600 clamp(2.5rem,4.4vw,3.5rem)/1 var(--serif);letter-spacing:-.012em}
h3{font:600 1.75rem/1.12 var(--serif);text-wrap:balance}
a{color:var(--ink);text-decoration-thickness:1px;text-underline-offset:.2em}
a:hover{text-decoration-thickness:2px}
code{font:.92em var(--mono);overflow-wrap:anywhere}
label,dt{display:block;font-weight:600}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
[hidden]{display:none!important}
.wrap{max-width:82.5rem;margin:0 auto;padding-inline:clamp(1.25rem,4.2vw,3.75rem)}
.deck{font:400 clamp(1.375rem,1.95vw,1.6875rem)/1.36 var(--serif)}
.fine{font-size:.9375rem;color:var(--soft)}
.skip{position:absolute;left:-99rem}
.skip:focus{left:1rem;top:1rem;z-index:5;background:var(--ground);padding:.75rem 1rem;border:2px solid}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;column-gap:2rem;padding-block:1rem .75rem}
.word{font:600 2.75rem/1 var(--serif);letter-spacing:-.015em;text-decoration:none}
.bar nav{display:flex;flex-wrap:wrap;column-gap:1.75rem}
.bar nav a{display:flex;align-items:center;min-height:2.75rem;text-decoration:none}
.bar nav a:hover{text-decoration:underline;text-decoration-thickness:2px}

.btn{display:inline-flex;align-items:center;justify-content:center;min-height:3.25rem;padding:.6rem 1.4rem;font:600 1.0625rem/1.2 var(--sans);border:2px solid var(--ink);border-radius:8px;background:var(--ground);color:var(--ink);text-decoration:none;text-align:center;text-wrap:balance;cursor:pointer}
.btn.solid,.btn:active{background:var(--ink);color:var(--ground)}
.btn.solid:active{background:var(--ground);color:var(--ink)}
.btn.small{min-height:2.75rem;min-width:5.5rem;padding:.4rem .75rem;font-size:.9375rem;border-radius:6px}
.btn.small:focus-visible{outline-offset:2px}
.btn:disabled{cursor:progress}
.plain{padding:0;border:0;background:none;color:inherit;font:inherit;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.2em;cursor:pointer}
.plain:hover{text-decoration-thickness:2px}

.strip{display:flex;flex-wrap:wrap;gap:2px;background:var(--ink);border:2px solid var(--ink);border-radius:8px;overflow:hidden}
.strip button{flex:1 1 5rem;min-height:2.875rem;padding:.5rem .6rem;font:600 1rem/1.2 var(--sans);border:0;background:var(--ground);color:var(--ink);cursor:pointer}
.strip [aria-selected=true]{background:var(--ink);color:var(--ground)}
.strip button:focus-visible{outline-offset:-8px}
.strip [aria-selected=true]:focus-visible{outline-color:var(--ground)}

.paid{margin-top:1rem;border:2px solid;border-radius:8px;padding:.9rem 1.1rem;font-weight:600}
.hero{display:grid;grid-template-columns:minmax(0,1fr) 25.75rem;column-gap:clamp(2.5rem,6vw,6rem);align-items:center;padding-block:2.5rem 2.25rem}
.hero .deck{margin-top:2.25rem;max-width:36ch}
.acts{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:2.25rem}
.acts+.fine{margin-top:1rem}

.demo{width:100%;max-width:25.75rem;margin-inline:auto}
.ask{display:flex;gap:.65rem;margin-bottom:1.25rem;border:2px solid;border-radius:8px;padding:.7rem 1rem;font:400 1rem/1.5 var(--mono);text-wrap:balance}
.device{background:var(--ink);border-radius:26px;padding:1.5rem 1.5rem 0}
.screen{position:relative;aspect-ratio:3/4;overflow:hidden;overflow:clip;background:#fff;cursor:pointer}
/* Tints the white pages to the color of the panel. */
.screen::after{content:"";position:absolute;inset:0;z-index:2;background:var(--ground);mix-blend-mode:multiply;pointer-events:none}
/* A new page wipes across the old one, which stays until it is covered. */
.screen img{position:absolute;inset:0;width:100%;height:100%;visibility:hidden;transition:visibility 0s .45s}
.screen .open{z-index:1;visibility:visible;transition:none}
.turned .open{animation:turn .45s steps(9)}
.turned.back .open{animation-name:turn-back}
@keyframes turn{from{clip-path:inset(0 0 0 100%)}to{clip-path:inset(0)}}
@keyframes turn-back{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}
.chin{display:flex;justify-content:space-between;align-items:center;height:4.25rem}
.chin button{display:grid;place-items:center;width:4rem;height:2.75rem;padding:0;border:2px solid #888;border-radius:8px;background:none;color:var(--ground);cursor:pointer}
.chin button:active{background:var(--ground);color:var(--ink);border-color:var(--ground)}
.chin button:focus-visible{outline-color:var(--ground)}
.shadow{display:block;width:108%;height:auto;margin:0 -4%}
.demo figcaption{text-align:center;text-wrap:balance}

.sec{padding-bottom:clamp(3.5rem,6vw,5.5rem);scroll-margin-top:1rem}
.sec::before{content:"";display:block;border-top:2px solid;margin-bottom:1.5rem}
.how{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2rem 3.5rem;margin-top:2.25rem;list-style:none}
.how li{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:1.1rem}
.how li>span{font:600 4.5rem/.8 var(--serif);min-width:2.4rem}
.how p{margin-top:.45rem}

.head{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:.75rem 3rem}
.panel{margin-top:2rem;border:2px solid;border-radius:12px;overflow:hidden}
.panel>.strip{border-width:0 0 2px;border-radius:0}
.panel>.strip button{flex:1 1 8rem;min-height:3.5rem}
.two{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr)}
.two.even{grid-template-columns:repeat(2,minmax(0,1fr))}
.step{padding:clamp(1.5rem,3vw,2.5rem) clamp(1.125rem,3vw,2.5rem)}
.two .step+.step{border-left:1px solid var(--rule)}
.split{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);column-gap:3.5rem}
.step h3{display:flex;align-items:flex-start;gap:.75rem;margin-bottom:1.1rem}
.n{flex:none;display:grid;place-items:center;width:2rem;height:2rem;border-radius:50%;background:var(--ink);color:var(--ground);font:600 1rem/1 var(--sans)}
.last{border-top:2px solid;display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);column-gap:3.5rem;align-items:center}
input,select{width:100%;min-height:3.25rem;margin:.4rem 0 0;padding:.6rem .9rem;font:400 1.0625rem/1.3 var(--sans);color:var(--ink);background:var(--ground);border:2px solid var(--ink);border-radius:8px}
input::placeholder{color:#666;opacity:1}
.pick{position:relative;margin-bottom:1rem}
.pick select{appearance:none;-webkit-appearance:none;padding-right:3rem;cursor:pointer}
.pick svg{position:absolute;right:1rem;bottom:1.05rem;pointer-events:none}
.check{display:flex;align-items:flex-start;gap:.7rem;margin-top:1rem}
.check input,.plans input{flex:none;width:1.5rem;min-height:1.5rem;height:1.5rem;margin:0;accent-color:var(--ink)}
.check label{font-weight:400}
.step form p,.step .fine{margin-top:.9rem}
.step form .btn{margin-top:1.1rem}
.step .said{margin-top:.75rem;font-weight:600}
.step .said:empty{margin:0}
.said.error{border-left:4px solid;padding-left:.75rem}
.code{border:2px solid;border-radius:8px;overflow:hidden}
.where{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.35rem .35rem .35rem 1rem;border-bottom:2px solid;font-size:.9375rem;line-height:1.3;overflow-wrap:anywhere}
pre{padding:1rem;font:400 .875rem/1.65 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere}
/* Wrapped code keeps its indent and breaks between words, never inside a flag such as --header. */
.line{display:block}
.line span{display:inline-block;max-width:100%;text-indent:0}
.issued .code,.issued .btn.solid{margin-top:1rem}
#issued-note:not(:empty),#issued-checkout{margin-top:1.25rem}
.again{min-height:2.75rem;margin-top:.5rem}
.paste{display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-height:3.75rem;margin-top:.6rem;border:2px solid;border-radius:8px;padding:.35rem .35rem .35rem 1rem}
.paste code{font-size:1rem;line-height:1.4}
.paste .btn{flex:none}
.wait{color:var(--soft)}

/* The beginner steps. The title sits beside what to do, and above it on a phone. */
.steps .step{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);column-gap:3.5rem}
.steps .step+.step{border-top:2px solid}
.step p+p{margin-top:.75rem}
/* The daily newspaper. Its top rule is doubled, like the one on the cover. */
#newspaper::before{height:14px;border-top-width:8px;border-bottom:2px solid}
.paper{display:grid;grid-template-columns:minmax(0,1fr) 21rem;column-gap:clamp(2.5rem,6vw,6rem);align-items:center}
.paper .deck{margin-top:1.5rem;max-width:38ch}
.paper .deck+p{margin-top:1.25rem;max-width:33rem}
.paper h3{margin:2rem 0 .9rem}
.paper .ask{max-width:33rem;margin-bottom:.6rem}
.paper ul{margin-top:1.25rem;padding-left:1.25rem}
.paper li+li{margin-top:.4rem}
.paper .demo{max-width:21rem}
.paper .device{padding-bottom:3rem}
.paper .screen{cursor:auto}
.soon{background:var(--ink);color:var(--ground);padding:1.1rem clamp(1.125rem,3vw,2.5rem)}
.soon a{color:inherit}
.soon :focus-visible{outline-color:var(--ground)}
.clicks{padding-left:1.6rem;list-style:lower-alpha}
.clicks li+li,details li+li{margin-top:.8rem}
fieldset{min-width:0;margin:0;border:0;padding:0}
legend{margin-bottom:.6rem;padding:0;font-weight:600}
.plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:.6rem}
.plans label{display:flex;gap:.7rem;border:2px solid;border-radius:8px;padding:.8rem .9rem;font-weight:400;cursor:pointer}
.plans label:has(:checked){border-width:4px;padding:calc(.8rem - 2px) calc(.9rem - 2px)}
/* A thick edge is the dot of a chosen one. It looks the same in every browser and in high contrast. */
.plans input{appearance:none;-webkit-appearance:none;padding:0;border-radius:50%;cursor:pointer}
.plans :checked{border-width:.5rem}
.plans b{display:block}
h4{margin:0 0 .6rem;font:600 1.5rem/1.12 var(--serif)}
details{margin-top:1.25rem}
summary{display:list-item;padding-block:.6rem;font-weight:600;cursor:pointer}
summary:hover{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:.2em}
details ul{padding-left:1.25rem}
.plan{display:flex;flex-direction:column;align-items:flex-start}
.plan h3{margin:0}
.plan .price{font:600 5rem/1 var(--serif);letter-spacing:-.02em;margin:.4rem 0 1.1rem}
.price span{display:inline-block}
.price small{font-size:2rem;font-weight:400;letter-spacing:0}
.plan p:last-of-type{margin-bottom:1.75rem}
.plan .btn{margin-top:auto}
.row{display:flex;flex-wrap:wrap;gap:.6rem}
.row input{flex:1 1 13rem;width:auto;min-width:0}
.step .row .btn{margin-top:.4rem}

.consent{position:fixed;z-index:3;left:.75rem;right:.75rem;bottom:.75rem;max-width:34rem;max-height:calc(100vh - 1.5rem);margin-left:auto;padding:1.1rem 1.25rem 1.25rem;overflow:auto;border:2px solid;border-radius:12px;background:var(--ground);font-size:1rem}
.choices{display:grid;grid-template-columns:1fr 1fr;gap:.75rem;margin-top:1rem}

/* Privacy and terms. Headings sit beside their text where there is room. */
.prose{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,8fr);padding-block:2.5rem 5.5rem}
.prose>*{grid-column:2;margin-top:1rem}
.prose>h1,.prose>.deck,.prose>.fine{grid-column:1/-1}
.prose>.deck{margin-top:1.5rem}
.prose>h2{grid-column:1;grid-row:span 2;padding-right:2rem;font-size:clamp(1.75rem,2.4vw,2.125rem);line-height:1.1;letter-spacing:0}
.prose>h2,.prose>h2+*{margin-top:3rem;border-top:2px solid;padding-top:1.1rem}
.prose ul{padding-left:1.25rem}
.prose li+li{margin-top:.5rem}
.prose dl div+div{margin-top:1rem;border-top:1px solid var(--rule);padding-top:1rem}
.prose dd{margin-top:.2rem}

.fade{height:120px;background:url(${fade}) 0 0/24px 120px repeat-x}
.foot{background:var(--ink);color:var(--ground);padding-block:1.75rem calc(2.5rem + var(--notice,0px));font-size:.9375rem}
.foot .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1rem 3rem}
.foot nav{display:flex;flex-wrap:wrap;gap:1.5rem}
.foot nav>*{color:var(--ground);display:inline-flex;align-items:center;min-height:2.75rem;margin-block:-.75rem}
.foot :focus-visible{outline-color:var(--ground)}

@media (max-width:60rem){
  .hero{grid-template-columns:minmax(0,1fr);row-gap:2.75rem;padding-top:1.5rem}
  .paper{grid-template-columns:minmax(0,1fr);row-gap:2.5rem}
  .how{grid-template-columns:minmax(0,1fr);gap:1.75rem}
  .two,.two.even,.last,.split,.steps .step{grid-template-columns:minmax(0,1fr)}
  .two .step+.step{border-left:0;border-top:1px solid var(--rule)}
  .last,.split,.steps .step{row-gap:1.25rem}
  .prose{grid-template-columns:minmax(0,1fr);padding-top:1.5rem}
  .prose>*,.prose>h2{grid-area:auto}
  .prose>h2+*{margin-top:.75rem;border:0;padding-top:0}
}
@media (max-width:40rem){
  .bar{padding-block:1rem .25rem}
  .word{font-size:2.5rem}
  .bar nav{column-gap:clamp(.75rem,4vw,1.25rem);font-size:clamp(.9375rem,4.2vw,1rem)}
  .acts .btn{flex:1 1 10rem;padding-inline:.75rem}
  .plan .btn,.row .btn{width:100%}
  .device{padding:1.125rem 1.125rem 0;border-radius:22px}
  /* Addresses get the full width of the step, under the letter as well. */
  .paste{margin-left:-1.6rem;padding-left:.75rem;gap:.5rem}
  details .paste{margin-left:-1.25rem}
  .paste code,.where{font-size:.875rem}
  .btn.small{min-width:4.5rem;padding-inline:.4rem}
}
@media (hover:hover){
  .btn:hover{background:var(--ink);color:var(--ground)}
  .btn.solid:hover{background:var(--ground);color:var(--ink)}
  .strip [aria-selected=false]:hover{background:var(--shade)}
  .chin button:hover{background:var(--ground);color:var(--ink);border-color:var(--ground)}
}
@media (forced-colors:active){
  .strip [aria-selected=true]{forced-color-adjust:none;background:Highlight;color:HighlightText}
}
@media (prefers-reduced-motion:reduce){
  .screen img{animation:none!important;transition:none}
}
`
