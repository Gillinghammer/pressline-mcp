import { fade, shadow } from './dither.js'

// Every color here is one of the 16 grays an e-ink screen can draw: #000, #111, #222 and so on.
export const css = `
@font-face{font-family:"Libre Caslon Condensed";font-weight:400;font-display:swap;src:url(/fonts/libre-caslon-condensed-400.woff2) format("woff2")}
@font-face{font-family:"Libre Caslon Condensed";font-weight:600;font-display:swap;src:url(/fonts/libre-caslon-condensed-600.woff2) format("woff2")}
@font-face{font-family:"Libre Franklin";font-weight:400;font-display:swap;src:url(/fonts/libre-franklin-400.woff2) format("woff2")}
@font-face{font-family:"Libre Franklin";font-weight:600;font-display:swap;src:url(/fonts/libre-franklin-600.woff2) format("woff2")}
:root{
  --ground:#eee;--rule:#bbb;--soft:#555;--ink:#111;
  --serif:"Libre Caslon Condensed","Iowan Old Style",Palatino,Georgia,serif;
  --sans:"Libre Franklin","Franklin Gothic Medium","Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
}
*,*::before,*::after{box-sizing:border-box}
/* The script sets --notice to the room the ad notice takes, so it never covers what has focus. */
html{-webkit-text-size-adjust:100%;scroll-padding-bottom:var(--notice,0px)}
body{margin:0;background:var(--ground);color:var(--ink);font:400 1.0625rem/1.5 var(--sans)}
h1,h2,h3,p,dl,dd,ol,ul,figure{margin:0;padding:0}
p,dd,li{text-wrap:pretty}
h1{font:600 clamp(2.9rem,15vw,6.75rem)/.93 var(--serif);letter-spacing:-.022em;text-wrap:balance}
h2{font:600 clamp(2.5rem,4.4vw,3.5rem)/1 var(--serif);letter-spacing:-.012em;text-wrap:balance}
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
.btn:disabled{cursor:progress}
.plain{padding:0;border:0;background:none;color:inherit;font:inherit;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.2em;cursor:pointer}
.plain:hover{text-decoration-thickness:2px}

.paid{margin-top:1rem;border:2px solid;border-radius:8px;padding:.9rem 1.1rem;font-weight:600}
.hero{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:clamp(2rem,5vw,5rem);align-items:end;padding-block:1.75rem 2.75rem}
.hero h1{font-size:clamp(2.5rem,13vw,6.25rem)}
.acts{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.25rem}

/* The gallery. Four across where there is room. */
.strip ul{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2.5rem clamp(1.25rem,2.6vw,2.5rem);margin:0;list-style:none}
.device{background:var(--ink);border-radius:20px;padding:1rem 1rem 2.25rem}
.device::after{content:"";position:absolute;left:-4%;top:100%;width:108%;aspect-ratio:552/54;background:url(${shadow}) 0 0/100% 100%}
.device,.screen{position:relative}
.screen img{display:block;width:100%;height:auto}
/* Tints the white pages to the color of the panel. */
.screen::after{content:"";position:absolute;inset:0;background:var(--ground);mix-blend-mode:multiply;pointer-events:none}
.strip figcaption{margin-top:2.1rem;font:600 1.75rem/1.12 var(--serif);text-align:center}
.turn{display:none;justify-content:center;gap:.75rem;margin-top:1rem}
.turn button{display:grid;place-items:center;width:4rem;height:2.75rem;padding:0;border:2px solid;border-radius:8px;background:none;color:var(--ink);cursor:pointer}
.turn [aria-disabled=true]{border-color:#888;color:#888;cursor:default}
#gallery{padding-bottom:clamp(3rem,5vw,4.5rem)}
#gallery>.fine{margin-top:1.75rem;text-align:center}

.sec{padding-bottom:clamp(3.5rem,6vw,5.5rem);scroll-margin-top:1rem}
.sec::before{content:"";display:block;border-top:2px solid;margin-bottom:1.5rem}
.panel{border:2px solid;border-radius:12px;overflow:hidden}
.step{padding:clamp(1.5rem,3vw,2.5rem) clamp(1.125rem,3vw,2.5rem)}
.split{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);column-gap:3.5rem}
.step h3{display:flex;align-items:flex-start;gap:.75rem;margin-bottom:1.1rem}
.last{border-top:2px solid;display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);column-gap:3.5rem;align-items:center}
input{width:100%;min-height:3.25rem;margin:.4rem 0 0;padding:.6rem .9rem;font:400 1.0625rem/1.3 var(--sans);color:var(--ink);background:var(--ground);border:2px solid var(--ink);border-radius:8px}
input::placeholder{color:#666;opacity:1}
.step form .btn{margin-top:1.1rem}
.step .said{margin-top:.75rem;font-weight:600}
.step .said:empty{margin:0}
.said.error{border-left:4px solid;padding-left:.75rem}
.then{margin-top:.75rem}

/* The install page. Steps beside the loop that shows them. */
.top{padding-block:1.75rem 2.75rem}
.top h1{font-size:clamp(2.9rem,9vw,5.5rem)}
.top .deck{margin-top:1rem;max-width:44rem}
.how{display:grid;grid-template-columns:minmax(0,6fr) minmax(0,7fr);gap:1.5rem 3.5rem;align-items:start}
.how h2{margin-bottom:1.25rem}
.how ol{padding-left:1.4rem}
.how li{padding-left:.35rem}
.how li+li{margin-top:.8rem}
.how li::marker{font-weight:600}
.how .fine{margin-top:1.1rem}
.take{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .75rem;margin-top:.5rem}
.take code{padding:.55rem .75rem;border:1px solid var(--rule);border-radius:8px}
.take .btn{min-height:2.75rem;min-width:6.5rem;padding:.4rem 1rem;font-size:1rem}
.loop video{display:block;width:100%;height:auto;aspect-ratio:4/3;border:2px solid;border-radius:12px}
.loop .btn{display:flex;margin:.75rem 0 0 auto;min-height:2.75rem;padding:.4rem 1rem;font-size:1rem}
.apps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2rem 3rem;margin-top:1.5rem}
.apps h3{margin-bottom:.6rem}
.apps p+p{margin-top:.6rem}

.soon{background:var(--ink);color:var(--ground);border-radius:8px;margin-bottom:1rem;padding:1.1rem}
.soon a{color:inherit}
.soon :focus-visible{outline-color:var(--ground)}
.price{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1rem 2rem;padding:clamp(1.25rem,2.5vw,2rem) clamp(1.125rem,3vw,2.5rem)}
.price b{display:inline-block;margin-right:1rem;text-wrap:balance;font:600 clamp(1.75rem,3.6vw,3rem)/1.05 var(--serif);letter-spacing:-.012em}
.price span{display:inline-block}
.ask{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1.5rem 3.5rem}
.ask dd{margin-top:.3rem}
#developers{padding-bottom:3rem}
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

/* Two lines beside the buttons, so the gallery starts high on the screen. */
@media (min-width:60.01rem){
  .hero h1{font-size:min(5.2vw,4.9rem);text-wrap:wrap}
  .hero h1 span{display:inline-block}
}
@media (max-width:60rem){
  .hero{grid-template-columns:minmax(0,1fr);row-gap:1rem;padding-block:1rem 1.75rem}
  .last,.split,.ask,.how,.apps{grid-template-columns:minmax(0,1fr)}
  .last,.split{row-gap:1.25rem}
  /* The loop goes between the heading and its steps. */
  .how{gap:1rem}
  .how>div:first-child{display:contents}
  .how h2{order:-2;margin:0}
  .how .loop{order:-1}
  .strip{--edge:clamp(1.25rem,4.2vw,3.75rem);margin-inline:calc(-1*var(--edge));padding-bottom:.5rem;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding-inline:var(--edge);scrollbar-width:none}
  .strip::-webkit-scrollbar{display:none}
  .strip:focus-visible{outline-offset:-3px}
  .strip ul{display:flex;gap:1.25rem;width:max-content;padding-inline:var(--edge)}
  .strip li{flex:none;width:min(76vw,20rem);scroll-snap-align:start}
  .turn{display:flex}
  .prose{grid-template-columns:minmax(0,1fr);padding-top:1.5rem}
  .prose>*,.prose>h2{grid-area:auto}
  .prose>h2+*{margin-top:.75rem;border:0;padding-top:0}
}
@media (max-width:40rem){
  .bar{padding-block:1rem .25rem}
  .word{font-size:2.5rem}
  .bar nav{column-gap:clamp(.75rem,4vw,1.25rem);font-size:clamp(.9375rem,4.2vw,1rem)}
  .acts .btn{flex:1 1 10rem;padding-inline:.75rem}
  .price .btn,.row .btn{width:100%}
}
@media (hover:hover){
  .btn:hover{background:var(--ink);color:var(--ground)}
  .btn.solid:hover{background:var(--ground);color:var(--ink)}
  .turn button:not([aria-disabled=true]):hover{background:var(--ink);color:var(--ground)}
}
#self-host{margin-top:.75rem}
`
