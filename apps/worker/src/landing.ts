import { gallery } from './gallery.js'
import { clientScript } from './landing-script.js'
import { css } from './landing-styles.js'
import { footer, head, header, htmlResponse, repo } from './page.js'

export interface LandingOptions {
  origin: string
  /** True when people can subscribe with a real card. */
  open: boolean
  /** True where the law asks for consent before we keep a campaign in the browser. */
  askFirst: boolean
  /** True when an X Pixel ID is set. */
  pixel: boolean
}

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// The main copy is for people who do not write code. Technical words belong in the developers line.
const description =
  'Get a daily digest of your favorite Substacks and blogs on your Kindle every morning, plus anything else your AI assistant can make. $5 a month or $50 a year.'

// The page loads nothing from X until the visitor chooses Allow here.
const consent = `<section class="consent" id="consent" aria-label="Ad measurement" hidden>
<p><b>Can X measure our ads?</b> If you allow it, X sets cookies and tells us which ads bring people here. Pressline works the same either way. <a href="/privacy">Privacy policy</a></p>
<div class="choices"><button type="button" class="btn" data-consent="no">No thanks</button><button type="button" class="btn" data-consent="yes">Allow</button></div>
</section>`

const icon = (path: string) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.5"><path d="${path}"/></svg>`

const hero = (open: boolean) => `<div class="wrap hero">
<h1>Anything your AI can make, <span>on your Kindle</span></h1>
<div>
<p class="deck">Just ask your assistant to send it.</p>
<div class="acts">
<a class="btn solid" href="#install">Set it up</a>
${open ? '' : '<a class="btn" href="#waitlist">Join the waitlist</a>'}
</div>
</div>
</div>`

// Drawn by scripts/build-gallery.mjs. A grid where there is room, and a row to swipe on a phone.
const { tiles, credit } = gallery
const pages = `<section class="wrap" id="gallery" aria-label="Examples">
<div class="strip" id="strip" role="region" aria-label="Kindle pages">
<ul role="list">
${tiles
  .map(
    ({ id, label, alt }, i) => `<li><figure>
<div class="device"><div class="screen"><img src="/gallery/${id}.png" width="728" height="970" alt="${alt}"${i < 4 ? '' : ' loading="lazy"'}></div></div>
<figcaption>${label}</figcaption>
</figure></li>`,
  )
  .join('\n')}
</ul>
</div>
<div class="turn">
<button type="button" id="previous" aria-label="Previous page" aria-controls="strip">${icon('M12.5 4 L6.5 10 L12.5 16')}</button>
<button type="button" id="next" aria-label="Next page" aria-controls="strip">${icon('M7.5 4 L13.5 10 L7.5 16')}</button>
</div>
<p class="fine">Real pages, made by Pressline. Substack post by <a href="${credit.url}">${credit.author}</a>, <a href="${credit.licenseUrl}">${credit.license}</a>.</p>
</section>`

// Boxes each line and each word, for .line in the stylesheet. The text itself stays exact to copy.
// Commands and list items indent where they wrap. Sentences, which start with a capital, do not.
const wrapped = (text: string) =>
  text.replace(/^( *).*\n?/gm, (line, { length }: string) => {
    const words = line.replace(/\S+/g, (word) => `<span>${escape(word)}</span>`)
    const indent = /^[A-Z]/.test(line) ? 0 : length + 2
    return `<span class="line" style="padding-left:${indent}ch;text-indent:-${indent}ch">${words}</span>`
  })
const code = (title: string, what: string, text: string) =>
  `<div class="code">
<div class="where"><span>${title}</span><button type="button" class="btn small" data-copy>Copy<span class="vh"> ${what}</span></button></div>
<pre>${wrapped(text)}</pre>
</div>`
/** People paste this into their assistant, so it speaks to the assistant for them. */
const installPrompt = (
  address: string,
) => `Add Pressline to this app, then set it up with my Kindle.

It is a remote MCP server. Name it pressline. The URL is ${address}

- Claude Code: run
  claude mcp add --scope user --transport http pressline ${address}
- Codex: run
  codex mcp add pressline --url ${address}
- Cursor: merge into ~/.cursor/mcp.json
  {"mcpServers":{"pressline":{"url":"${address}"}}}
- Other apps: add that URL, or tell me the steps.

If I need to sign in, help me. Claude Code has "claude mcp login pressline" and Codex has "codex mcp login pressline".

If you cannot see its tools yet, tell me to start a new chat or reconnect, then say "Set up Pressline with my Kindle."

Once you can, call check_setup and walk me through each step.`

const setUp = ({ origin, open }: LandingOptions) => {
  const address = origin + '/mcp'
  return `<section class="wrap sec" id="install">
<div class="split">
<h2>Paste this into your AI assistant</h2>
<div>
${
  open
    ? ''
    : '<p class="soon"><b>Sending is not open yet.</b> You can connect now and get a test book on your Kindle. <a href="#waitlist">Join the waitlist</a> and we will email you when you can send your own articles.</p>'
}
${code('Install prompt', 'the install prompt', installPrompt(address))}
<p class="fine after">In Claude, go to Customize &gt; Connectors &gt; Add &gt; Add custom connector and paste <code>${address}</code> (or Settings &gt; Connectors).</p>
<p class="rest">Your assistant walks you through the rest.</p>
</div>
</div>
</section>`
}

const waitlist = `<div class="step last" id="waitlist">
<div>
<h3>Billing opens soon</h3>
<p>Until then nobody pays, and only test books are sent. Leave your email and we will tell you when it opens. <a href="/privacy">Privacy policy</a></p>
</div>
<form id="waitlist-form">
<label for="waitlist-email">Your email address</label>
<div class="row">
<input id="waitlist-email" name="email" type="email" autocomplete="email" required aria-describedby="waitlist-status">
<button class="btn solid">Join the waitlist</button>
</div>
<p class="said" id="waitlist-status" role="status"></p>
</form>
</div>`

const pricing = ({ open }: LandingOptions) => `<section class="wrap sec" id="pricing">
<h2 class="vh">Pricing</h2>
<div class="panel">
<div class="price">
<p><b>$5 a month or $50 a year</b> <span>Cancel at any time.</span></p>
<a class="btn${open ? ' solid' : ''}" href="#install">Set it up</a>
</div>
${open ? '' : waitlist}
</div>
</section>`

const questions = `<section class="wrap sec" id="questions">
<h2 class="vh">Questions</h2>
<dl class="ask">
<div><dt>Which assistants work?</dt><dd>Claude, Codex, Cursor and any other that lets you add a connector.</dd></div>
<div><dt>When does the daily digest come?</dt><dd>At the time you pick, or up to an hour later. If nothing is new, it skips the day.</dd></div>
<div><dt>Do I get whole articles?</dt><dd>Usually. Some sites share only the start of a post.</dd></div>
</dl>
</section>`

const developers = ({ origin }: LandingOptions) => `<section class="wrap fine" id="developers">
<p>For developers: the MCP server is at <code>${origin}/mcp</code>. It is open source, and you can <a href="${repo}#self-hosted-quickstart">run it yourself for free</a>.</p>
</section>`

function html(options: LandingOptions, nonce: string) {
  const { open, askFirst, pixel } = options
  return `<!doctype html>
<html lang="en">
<head>
${head('/', 'Pressline: anything your AI can make, on your Kindle', description)}
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${pixel ? consent : ''}
${header()}
<main id="main">
<div class="wrap"><p class="paid" id="paid" role="status" hidden>Thank you. Your payment usually shows up here within a minute.</p></div>
${hero(open)}
${pages}
${setUp(options)}
${pricing(options)}
${questions}
${developers(options)}
<p class="vh" id="copy-status" role="status"></p>
</main>
${footer(pixel ? '<button type="button" class="plain" id="ad-choices">Ad choices</button>\n' : '')}
<script type="application/json" id="page-data" nonce="${nonce}">${JSON.stringify({ askFirst, pixel })}</script>
<script nonce="${nonce}">${clientScript}</script>
</body>
</html>`
}

export function landing(options: LandingOptions) {
  const nonce = crypto.randomUUID()
  // The site also answers over http. The address people copy must still be the secure one.
  const origin = options.origin.replace(/^http:(?!\/\/(?:localhost|127\.0\.0\.1)\b)/, 'https:')
  return htmlResponse(html({ ...options, origin }, nonce), { nonce, frames: options.pixel })
}
