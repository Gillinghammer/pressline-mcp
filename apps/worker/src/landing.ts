import { clientScript } from './landing-script.js'
import { css } from './landing-styles.js'
import { footer, head, htmlResponse, repo } from './page.js'
import { hostedSetup, selfHostedSetup } from './setup.js'
import { specimen } from './specimen.js'

const tools = [
  ['send_url', 'Fetches a public web page, extracts the article and sends it.'],
  ['send_article', 'Sends Markdown or HTML your agent wrote.'],
  ['send_digest', 'Binds up to 30 links or drafts into one edition, in the order you give.'],
  ['send_file', 'Passes PDF and EPUB through unchanged. Wraps PNG, JPEG or SVG in a book.'],
  ['list_recent_sends', 'Lists past sends and previews, newest first.'],
  ['configure', 'Sets your Kindle address and explains the Amazon approval step.'],
]

const waitlistForm = `<p>Billing opens soon. Until then, hosted keys build previews and do not send email.</p>
<form id="waitlist" class="waitlist">
<label for="waitlist-email">Email for the waitlist</label>
<input id="waitlist-email" name="email" type="email" autocomplete="email" required aria-describedby="waitlist-status waitlist-fine">
<button class="button solid">Join the waitlist</button>
<p class="status" id="waitlist-status" role="status"></p>
<p class="fine" id="waitlist-fine">We use this address to tell you when hosted sending opens. See the <a href="/privacy">privacy policy</a>.</p>
</form>`

const subscribe = `<a class="button solid" href="#connect" data-show="hosted">Create a key to subscribe</a>
<p class="fine">You get a key first, then pay for that key through Polar. Cancel at any time.</p>`

const plans = (open: boolean) => [
  {
    name: 'Self-hosted',
    price: '<b>$0</b> under the MIT license',
    rows: [
      ['Runs on', 'Your computer, with Node.js 22 or newer'],
      ['Connects over', 'Local stdio'],
      ['Email', 'Bring your own SMTP account, Resend key or AgentMail inbox'],
      ['Amazon approval', 'Approve the address you send from'],
      ['Send log', 'A JSON file in <code>~/.pressline</code>'],
      ['Files', 'Reads and saves files on your disk'],
    ],
    cta: `<a class="button" href="${repo}">Get the code on GitHub</a>
<p class="fine">Previews work before you set up email.</p>`,
  },
  {
    name: 'Hosted on Cloudflare',
    price: '<b>$5</b> a month',
    rows: [
      ['Runs on', 'Cloudflare Workers'],
      ['Connects over', 'Streamable HTTP at <code>/mcp</code>'],
      ['Email', 'Included. There are no SMTP settings'],
      ['Amazon approval', 'You get the sender address with your key, ready to approve'],
      ['Send log', 'Every send recorded in Cloudflare D1'],
      ['Files', 'Accepts uploads from your agent'],
    ],
    cta: open ? subscribe : waitlistForm,
  },
]

const tabs = (kind: string, items: [string, string][], controls: string) =>
  items
    .map(
      ([value, label], i) =>
        `<button type="button" role="tab" id="tab-${value}" data-${kind}="${value}" aria-controls="${controls}" aria-selected="${!i}">${label}</button>`,
    )
    .join('')

export interface LandingOptions {
  origin: string
  sender: string
  /** True when people can subscribe with a real card. */
  open: boolean
  /** True where the law asks for consent before we keep a campaign in the browser. */
  askFirst: boolean
  /** True when an X Pixel ID is set. */
  pixel: boolean
}

// The page loads nothing from X until the visitor chooses Allow here.
const consent = `<section class="consent" id="consent" aria-label="Ad measurement" hidden>
<p><b>Can X measure our ads?</b> If you allow it, X sets cookies and tells us which ads bring people here. Pressline works the same either way. <a href="/privacy">Privacy policy</a></p>
<div class="choices"><button type="button" class="button" data-consent="no">No thanks</button><button type="button" class="button" data-consent="yes">Allow</button></div>
</section>`

const chapterTitles: Record<string, string> = { nav: 'Contents', intro: 'Edition note' }
const chapters = specimen.pages
  .map(({ name, html }, i) => {
    const title = chapterTitles[name] ?? /<h1>(.*?)<\/h1>/.exec(html)?.[1] ?? 'Reading in Grayscale'
    return `<div class="book" id="book-${name}" data-title="${title}"${i ? ' hidden' : ''}>${html}</div>`
  })
  .join('\n')

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const description =
  'Pressline is an MCP server that turns links and drafts into EPUBs and emails them to your Kindle. Run it yourself for free or use the hosted server for $5 a month.'

function html(options: LandingOptions, nonce: string) {
  const { origin, sender, open, askFirst, pixel } = options
  const data = JSON.stringify({
    hosted: hostedSetup(origin + '/mcp', 'YOUR_API_KEY'),
    self: selfHostedSetup,
    askFirst,
    pixel,
  }).replaceAll('<', '\\u003c')
  return `<!doctype html>
<html lang="en">
<head>
${head('Pressline: send articles from your AI agent to your Kindle', description)}
<meta property="og:title" content="Pressline">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<style>${css}
/* The stylesheet below ships inside every EPUB. */
.book {
${specimen.styles}
& { margin: 0; font-size: 4.4cqw; }
.cover { width: 100%; height: 100%; }
}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="sheet">
<header>
<div class="masthead">
<p>Open source under the MIT license. <a href="${repo}">Read the code</a>.</p>
<a class="nameplate" href="/">Pressline</a>
<p>Hosted for $5 a month.${open ? '' : ' Billing opens soon.'}</p>
</div>
<nav class="sections" aria-label="Page">
<a href="#tools">Tools</a><a href="#plans">Plans</a><a href="#connect">Get a key</a><a href="#amazon">Amazon setup</a><a href="${repo}">GitHub</a>
</nav>
</header>

<main id="main">
<p class="notice" id="paid" role="status" hidden>Checkout complete. Your key can send as soon as Polar confirms the subscription, usually within a minute.</p>

<div class="lead">
<div>
<h1>Tell your agent to send it to your Kindle</h1>
<p class="deck">Pressline is an MCP server. Give it a link or a draft. It builds an EPUB with a cover and a linked table of contents, then emails the book to your Kindle.</p>
<div class="actions">
<a class="button solid" href="#connect" data-show="hosted">Create an API key</a>
<a class="button" href="#connect" data-show="self">Run it yourself</a>
</div>
<div class="asks">
<p>Things to ask once it is connected</p>
<div><q>Send this article to my Kindle.</q><span>Works with any public link.</span></div>
<div><q>Bind these five links into one edition for the flight.</q><span>Each link becomes a chapter.</span></div>
</div>
</div>
<div>
<figure class="reader" aria-label="Sample edition on a Kindle">
<div class="device"><div class="screen cover-open">
<div class="view">
${chapters}
</div>
<div class="folio" aria-live="polite"><span id="folio-title">Cover</span><span id="folio-page"></span></div>
<button type="button" class="turn back" aria-label="Previous page"></button>
<button type="button" class="turn next" aria-label="Next page"></button>
</div></div>
<div class="reader-tabs">
<button type="button" data-open="cover" aria-pressed="true">Cover</button><button type="button" data-open="nav" aria-pressed="false">Contents</button><button type="button" data-open="article" aria-pressed="false">Article</button><button type="button" data-open="figure" aria-pressed="false">Figure</button>
</div>
<figcaption class="about">Pressline built this edition. Tap the sides of the screen to turn the page, or follow a link in the contents.</figcaption>
</figure>
</div>
</div>

<section id="tools" class="tools">
<div>
<h2>Six tools for your agent</h2>
<p class="intro">Figures stay with their captions. Common PNGs and SVG artwork are converted to grayscale before the book is sent.</p>
</div>
<dl>
${tools.map(([name, text]) => `<div><dt>${name}</dt><dd>${text}</dd></div>`).join('\n')}
</dl>
</section>

<section id="plans">
<h2>Run it yourself or let us host it</h2>
<p class="intro">Both plans use the same EPUB builder and the same six tools.</p>
<div class="plans">
${plans(open)
  .map(
    (plan) => `<article class="plan">
<h3>${plan.name}</h3>
<p class="price">${plan.price}</p>
<dl>${plan.rows.map(([term, text]) => `<div><dt>${term}</dt><dd>${text}</dd></div>`).join('')}</dl>
<div class="cta">${plan.cta}</div>
</article>`,
  )
  .join('\n')}
</div>
</section>

<section id="connect">
<h2>Connect your agent</h2>
<div class="connect">
<div>
<h3>Create an API key</h3>
<p class="intro">For the hosted server. Self-hosting needs no key.</p>
<form id="key-form" style="margin-top:1.25rem">
<label for="kindle-email">Send-to-Kindle address</label>
<input id="kindle-email" name="kindle_email" type="email" autocomplete="off" placeholder="yourname@kindle.com" required aria-describedby="key-status">
${
  open
    ? '<label class="check"><input type="checkbox" name="preview"> <span>Preview only. This key builds editions and never sends email.</span></label>'
    : '<p class="fine before-button">Keys made today are for previews. They build real editions and never send email. <a href="#waitlist">Join the waitlist</a> to hear when sending opens.</p>'
}
<button class="button solid">Create API key</button>
</form>
<p class="fine">By creating a key you accept the <a href="/terms">terms</a> and the <a href="/privacy">privacy policy</a>.</p>
<p class="status" id="key-status" role="status"></p>
<div class="issued" id="issued" hidden>
<label id="key-label">Your API key</label>
<pre id="api-key" tabindex="0" aria-labelledby="key-label" style="margin-top:.4rem"></pre>
<div class="actions"><button type="button" class="button" data-copy="api-key">Copy key</button></div>
<p class="fine" id="issued-preview">This is a preview key. Ask your agent for a dry run to try it.</p>
<div id="issued-checkout" hidden>
<p class="fine">You can preview now by asking your agent for a dry run. Subscribe to turn on sending for this key.</p>
<div class="actions"><button type="button" class="button solid" id="subscribe">Subscribe for $5 a month</button></div>
<p class="status" id="checkout-status" role="status"></p>
</div>
</div>
</div>

<div>
<div class="switch hosts" role="tablist" aria-label="Server">${tabs(
    'host',
    [
      ['hosted', 'Hosted'],
      ['self', 'Self-hosted'],
    ],
    'setup',
  )}</div>
<div class="switch" role="tablist" aria-label="Client">${tabs(
    'client',
    [
      ['claude_code', 'Claude Code'],
      ['claude_desktop', 'Claude Desktop'],
      ['cursor', 'Cursor'],
      ['codex', 'Codex'],
    ],
    'setup',
  )}</div>
<div class="code" id="setup" role="tabpanel">
<span class="where" id="where"></span>
<button type="button" class="copy" data-copy="config">Copy</button>
<pre id="config" tabindex="0"></pre>
</div>
<p class="fine" id="hosted-note">Create a key and it replaces <code>YOUR_API_KEY</code> here. Treat these snippets like a password.</p>
<div id="self-note" hidden>
<p class="fine">Clone and build the server first, then replace <code>/path/to</code> with the folder you cloned into.</p>
<pre style="margin-top:.75rem">git clone ${repo}.git
cd pressline-mcp
npm install
npm run build</pre>
<p class="fine">The <a href="${repo}#self-hosted-email">README</a> covers SMTP, Resend and AgentMail settings.</p>
</div>
</div>
</div>
</section>

<section id="amazon">
<h2>Let Pressline email your Kindle</h2>
<p class="intro">Amazon drops documents from senders you have not approved. You approve Pressline once.</p>
<ol class="steps">
<li><h3>Open your document settings</h3><p>Go to <a href="https://www.amazon.com/hz/mycd/myx" target="_blank" rel="noopener">Manage Your Content and Devices</a> on Amazon. Choose Preferences, then open Personal Document Settings.</p></li>
<li><h3>Find your Kindle address</h3><p>Look under Send-to-Kindle E-Mail Settings. Each device has an address that ends in @kindle.com. Use that address to create your key.</p></li>
<li><h3>Approve the sender</h3><p>Under Approved Personal Document E-mail List, choose Add a new approved e-mail address. Paste the sender address and save.</p>
<div class="sender" id="sender-box"><code id="sender">${escape(sender)}</code><button type="button" class="copy" id="sender-copy" data-copy="sender">Copy</button></div>
<p class="fine">Hosted editions come from this address. If you self-host, approve the address your own mail account sends from.</p></li>
</ol>
</section>
</main>

${footer(pixel ? '<button type="button" id="ad-choices">Ad choices</button>' : '')}
</div>
${pixel ? consent : ''}
<script type="application/json" id="page-data" nonce="${nonce}">${data}</script>
<script nonce="${nonce}">${clientScript}</script>
</body>
</html>`
}

export function landing(options: LandingOptions) {
  const nonce = crypto.randomUUID()
  return htmlResponse(html(options, nonce), { nonce, frames: options.pixel })
}
