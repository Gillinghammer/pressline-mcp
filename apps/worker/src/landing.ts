import { MAX_FEEDS } from '@pressline/core'
import { shadow } from './dither.js'
import { clientScript } from './landing-script.js'
import { css } from './landing-styles.js'
import { footer, head, header, htmlResponse, repo } from './page.js'
import { hostedSetup, selfHostedSetup } from './setup.js'
import { specimen } from './specimen.js'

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

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

// The main copy is for people who do not write code. Technical words belong in the developers section.
const description =
  'Get new posts from your favorite Substacks and blogs on your Kindle every morning, and send any article by asking your AI assistant. $5 a month or $50 a year.'

// The page loads nothing from X until the visitor chooses Allow here.
const consent = `<section class="consent" id="consent" aria-label="Ad measurement" hidden>
<p><b>Can X measure our ads?</b> If you allow it, X sets cookies and tells us which ads bring people here. Pressline works the same either way. <a href="/privacy">Privacy policy</a></p>
<div class="choices"><button type="button" class="btn" data-consent="no">No thanks</button><button type="button" class="btn" data-consent="yes">Allow</button></div>
</section>`

const icon = (path: string) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.5"><path d="${path}"/></svg>`

const deviceShadow = `<img class="shadow" src="${shadow}" width="552" height="54" alt="">`

// The pages turn on their own. The script starts and stops them.
const kindle = `<figure class="demo">
<p class="ask"><span aria-hidden="true">You:</span><span>Send this article to my Kindle.</span></p>
<div class="device">
<div class="screen">
${specimen.pages
  .map(
    (alt, i) =>
      `<img src="/specimen/${i + 1}.png" width="728" height="970" alt="${alt}"${i ? ' loading="lazy"' : ' class="open"'}>`,
  )
  .join('\n')}
</div>
<div class="chin" role="group" aria-label="Pages of the book">
<button type="button" id="previous" aria-label="Previous page">${icon('M12.5 4 L6.5 10 L12.5 16')}</button>
<button type="button" id="play" aria-label="Pause">${icon('M6.5 4 V16 M13.5 4 V16')}</button>
<button type="button" id="next" aria-label="Next page">${icon('M7.5 4 L13.5 10 L7.5 16')}</button>
</div>
</div>
${deviceShadow}
<figcaption class="fine">A real <a href="${specimen.post}">Wait But Why post</a> by Tim Urban, made into a Kindle book by Pressline.</figcaption>
<p class="vh" id="page-status" role="status"></p>
</figure>`

const hero = (open: boolean) => `<div class="wrap hero">
<div>
<h1>Send articles to your Kindle just by asking</h1>
<p class="deck"><b>Get new posts from your favorite Substacks and blogs on your Kindle every morning, as one newspaper.</b> For any other article, newsletter or document, tell your AI assistant, “Send this to my Kindle.”</p>
<div class="acts">
<a class="btn solid" href="#install">Set it up</a>
${open ? '<a class="btn" href="#pricing">See the price</a>' : '<a class="btn" href="#waitlist">Join the waitlist</a>'}
</div>
<p class="fine">$5 a month or $50 a year. Free if you run it yourself.${open ? '' : ' Billing opens soon, and sending starts then.'}</p>
</div>
${kindle}
</div>`

const how = `<section class="wrap sec" id="how">
<h2>How it works</h2>
<ol class="how" role="list">
<li><span>1</span><div><h3>Set it up once</h3><p>Connect your Kindle to Claude, an AI assistant. The four steps are below.</p></div></li>
<li><span>2</span><div><h3>Ask Claude</h3><p>Paste a link or some text into a chat. Then say, “Send this to my Kindle.” You can also ask for a <a href="#newspaper">daily newspaper</a>.</p></div></li>
<li><span>3</span><div><h3>Read it on your Kindle</h3><p>It arrives as a book, with a cover and a list of what is inside.</p></div></li>
</ol>
</section>`

// Boxes each line and each word, for .line in the stylesheet. The text itself stays exact to copy.
const wrapped = (text: string) =>
  text.replace(/^( *).*\n?/gm, (line, { length }: string) => {
    const words = line.replace(/\S+/g, (word) => `<span>${escape(word)}</span>`)
    return `<span class="line" style="padding-left:${length + 2}ch;text-indent:-${length + 2}ch">${words}</span>`
  })
const copy = (what: string, attributes = '') =>
  `<button type="button" class="btn small" data-copy${attributes}>Copy<span class="vh"> ${what}</span></button>`
const code = (title: string, what: string, text: string, attributes = '') =>
  `<div class="code"${attributes}>
<div class="where"><span>${title}</span>${copy(what)}</div>
<pre>${wrapped(text)}</pre>
</div>`
/** An address to paste somewhere else, with its copy button. It can wrap after :// or @ and before the path. */
const paste = (what: string, text: string) =>
  `<div class="paste"><code>${escape(text).replace(/:\/\/|@|(?=\/\w+$)/g, '$&<wbr>')}</code>${copy(what)}</div>`
/** The same, for text that holds the visitor's key. The script fills it in when there is one. */
const pasteKey = (what: string, prefix = '') =>
  `<div class="paste"><span class="wait">Your key shows here after step 1.</span><code data-prefix="${prefix}" hidden></code>${copy(what, ' hidden')}</div>`

const amazon =
  '<a href="https://www.amazon.com/hz/mycd/myx" target="_blank" rel="noopener">Manage Your Content and Devices</a>'

// The values are the plans that /api/checkout takes. The script puts the chosen price on the button.
const subscribe = `<div id="issued-checkout" hidden>
<fieldset>
<legend>To turn on sending, choose how to pay</legend>
<div class="plans">
<label><input type="radio" name="plan" value="month" data-price="$5 a month" checked><span><b>Monthly</b> $5 a month.</span></label>
<label><input type="radio" name="plan" value="year" data-price="$50 a year"><span><b>Yearly</b> $50 a year.<br> You save about 17%.</span></label>
</div>
</fieldset>
<button type="button" class="btn solid" id="subscribe">Subscribe for $5 a month</button>
<p class="said" id="checkout-status" role="status"></p>
<p>You can cancel at any time.</p>
</div>`

const step = (
  n: number,
  title: string,
  intro: string,
  body: string,
) => `<div class="step" id="step-${n}">
<div>
<h3><span class="n">${n}</span>${title}</h3>
${intro}
</div>
<div>
${body}
</div>
</div>`

const getKey = (open: boolean) => `<div id="new-key">
<form id="key-form">
<label for="kindle-email">Your Kindle’s email address</label>
<input id="kindle-email" name="kindle_email" type="email" autocomplete="off" placeholder="yourname@kindle.com" required aria-describedby="key-status find-address">
<p id="find-address">Amazon gives each Kindle an email address that ends in @kindle.com. To find yours, open ${amazon} on Amazon. Choose <b>Preferences</b>, then scroll down to <b>Personal Document Settings</b>.</p>
${
  open
    ? '<div class="check"><input type="checkbox" id="preview" name="preview"><label for="preview">I only want to try it. This key will never send anything.</label></div>'
    : ''
}
<button class="btn solid">Get my key</button>
<p class="said" id="key-status" role="status"></p>
<p class="fine">By getting a key you accept the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.</p>
</form>
</div>
<div class="issued" id="issued" hidden>
<h4 id="issued-title" tabindex="-1">Your key is ready</h4>
<p>Copy it and keep it somewhere safe. We show it only once.<span id="issued-preview"> This key is for trying Pressline. It never sends anything.</span></p>
<div class="code">
<div class="where"><span>Your Pressline key</span>${copy('your key')}</div>
<pre id="api-key"></pre>
</div>
<p class="said error" id="issued-note"></p>
${open ? subscribe : ''}
<button type="button" class="plain again" id="another-key">Get another key</button>
</div>`

const cover =
  'The front page of a newspaper called Morning Reading, No. 1, Wednesday, December 30, 2026. The top story is Winter Break: December 22nd to January 4th, from Stratechery by Ben Thompson. Below it are Debunking the cats vs. snakes response time myth and Open Thread 466. It holds 20 articles.'

const setUp = ({ origin, sender, open }: LandingOptions) => `<section class="wrap sec" id="install">
<div class="head">
<h2>Set it up</h2>
<p>You need a Kindle, an Amazon account and Claude Desktop, the Claude app for your computer.</p>
</div>
<div class="panel steps">
${
  open
    ? ''
    : '<p class="soon"><b>Sending is not open yet.</b> You can do these steps now to try it out. Claude will make your book, but nothing will reach your Kindle. <a href="#waitlist">Join the waitlist</a> and we will email you when sending opens.</p>'
}
${step(
  1,
  'Sign up and get your key',
  `<p>Your Pressline key is a password-like code we give you. It tells us which Kindle is yours.</p>
${open ? '' : '<p>A key you get today is for trying it out. You will need a new one when sending opens.</p>'}`,
  getKey(open),
)}
${step(
  2,
  'Approve us on Amazon',
  `<p>Amazon only delivers to your Kindle from addresses you approve, so add ours to your list.${open ? '' : ' You can leave this step until sending opens.'}</p>`,
  `<ol class="clicks">
<li>Open ${amazon} on Amazon and sign in.</li>
<li>Choose <b>Preferences</b>, then scroll down to <b>Personal Document Settings</b>.</li>
<li>Find <b>Approved Personal Document E-mail List</b>. Choose the link to add a new address.</li>
<li>Paste this address, then choose <b>Add Address</b>.
${paste('our email address', sender)}</li>
</ol>`,
)}
${step(
  3,
  'Connect Claude',
  `<p>Do this in Claude Desktop, the easiest app to connect. If you do not have it, <a href="https://claude.com/download" target="_blank" rel="noopener">download Claude Desktop</a> first. A free account works.</p>`,
  `<ol class="clicks">
<li>On the left, choose <b>Customize</b>, then <b>Connectors</b>.</li>
<li>Choose <b>Add</b>, then <b>Add custom connector</b>.</li>
<li>Paste this web address, then choose <b>Continue</b>. If Claude asks for a name, type Pressline.
${paste('the web address', origin + '/mcp')}</li>
<li>Under <b>Sign-in method</b>, choose <b>API key</b>. That is Claude’s name for your Pressline key. Paste your key there.
${pasteKey('your key for Claude')}</li>
<li>Under <b>Send as</b>, choose <b>Authorization: Bearer</b>. Then choose <b>Add</b>.</li>
</ol>
<details>
<summary>If your screen looks different</summary>
<ul>
<li>If the list on the left says <b>Plugins</b>, choose that.</li>
<li>If you do not see <b>API key</b>, choose <b>No sign-in</b> and open <b>Request headers</b>. Choose <b>authorization</b> and paste this.
${pasteKey('the header value', 'Bearer ')}</li>
<li>If you use Claude through work, the person who manages it may need to add Pressline.</li>
<li>A free Claude account can have one custom connector at a time.</li>
</ul>
</details>`,
)}
${step(
  4,
  'Try it',
  '<p>Start a new chat in Claude and paste a link to an article. Then type this.</p>',
  `<p class="ask">Send this article to my Kindle.</p>
<p>Claude may ask before it uses Pressline. Choose <b>Allow once</b> or <b>Always allow</b>.</p>
${
  open
    ? '<p>The first time, Claude sends a 6 digit code to your Kindle. Type the code into the chat, so we know the Kindle is yours.</p>'
    : '<p>For now, Claude will tell you that it made a preview. That means your setup works.</p>'
}`,
)}
</div>
</section>`

// Hosted papers go out once an hour, and only for paid keys. A key made while billing is closed never sends.
const newspaper = (open: boolean) => `<section class="wrap sec" id="newspaper">
<div class="paper">
<div>
<h2>Your daily Kindle newspaper</h2>
<p class="deck">Tell Claude which Substacks and blogs you like, and what time you want to read them. Each morning, a newspaper of the new posts arrives on your Kindle.</p>
${
  open
    ? '<p><b>Your paper is part of the paid plan.</b> Finish the <a href="#install">four steps above</a> first.</p>'
    : '<p><b>Daily papers start when sending opens, so set yours up then.</b> <a href="#waitlist">Join the waitlist</a> and we will email you.</p>'
}
<h3>Tell Claude</h3>
<p class="ask">Send me Stratechery and Hacker News every morning at 7.</p>
<p class="ask">Add Astral Codex Ten to my morning paper.</p>
<ul>
<li>To change or stop your paper, just ask.</li>
<li>It can come up to an hour after the time you pick.</li>
<li>If there is nothing new, no paper comes that day.</li>
<li>Some sites share only the start of a post, so that is all you get.</li>
</ul>
</div>
<figure class="demo">
<div class="device">
<div class="screen"><img class="open" src="/newspaper.png" width="720" height="960" loading="lazy" alt="${cover}"></div>
</div>
${deviceShadow}
<figcaption class="fine">A real cover from those three sites. Yours shows the ones you pick.</figcaption>
</figure>
</div>
</section>`

const waitlist = `<div class="step last" id="waitlist">
<div>
<h3>Billing opens soon</h3>
<p>Until then nobody pays, and nothing is sent to a Kindle. Leave your email and we will tell you when it opens. <a href="/privacy">Privacy policy</a></p>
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
<h2>Pricing</h2>
<div class="panel">
<div class="two even">
<div class="step plan">
<h3>We run it for you</h3>
<p class="price"><span>$5 <small>a month or</small></span> <span>$50 <small>a year</small></span></p>
<p>Pay by the year and save about 17%. You can cancel at any time.</p>
<p>Your daily newspaper is included.</p>
<a class="btn${open ? ' solid' : ''}" href="#step-1">${open ? 'Get your key' : 'Try the setup'}</a>
</div>
<div class="step plan">
<h3>You run it yourself</h3>
<p class="price">Free</p>
<p>For people who are at home with code. It uses your own computer and email account.</p>
<p>It can make the daily newspaper too.</p>
<a class="btn" href="#developers">See how</a>
</div>
</div>
${open ? '' : waitlist}
</div>
</section>`

const clients = [
  { id: 'claude_code', name: 'Claude Code', file: 'Terminal' },
  { id: 'cursor', name: 'Cursor', file: '~/.cursor/mcp.json' },
  { id: 'codex', name: 'Codex', file: '~/.codex/config.toml' },
  { id: 'claude_desktop', name: 'Claude Desktop', file: 'claude_desktop_config.json' },
] as const
/** One block for each client. The script shows the one that is chosen. */
const snippets = (setup: Record<(typeof clients)[number]['id'], string>) =>
  clients
    .map(({ id, name, file }, i) =>
      code(file, 'the setup for ' + name, setup[id], ` data-setup="${id}"${i ? ' hidden' : ''}`),
    )
    .join('\n')
const tab = (id: string, name: string, selected = false) =>
  `<button type="button" role="tab" id="tab-${id}" data-client="${id}" aria-controls="setup" aria-selected="${selected}" tabindex="${selected ? 0 : -1}">${name}</button>`

const hosted = (origin: string) => `<div class="step split" id="hosted">
<div>
<h3><span>Add it to <span id="client-name">${clients[0].name}</span></span></h3>
<p id="key-hint"><a href="#step-1">Get an API key</a> first. It replaces YOUR_API_KEY here. Treat it like a password.</p>
<p class="fine" data-only="claude_desktop" hidden>This is the config file route, and it needs Node.js. The <a href="#step-3">steps above</a> do the same without a file.</p>
</div>
<div>
${snippets(hostedSetup(origin + '/mcp', 'YOUR_API_KEY'))}
</div>
</div>`

const selfHosted = `<div id="self-hosted" hidden>
<div class="two even">
<div class="step">
<h3><span class="n">1</span>Clone and build</h3>
${code('Terminal', 'the build commands', `git clone ${repo}.git\ncd pressline-mcp\nnpm install\nnpm run build`)}
<p class="fine">Needs Node.js 22 or newer.</p>
</div>
<div class="step">
<h3><span class="n">2</span>Add it to your agent</h3>
<div class="pick">
<label for="client">Agent</label>
<select id="client">
${clients.map(({ id, name }) => `<option value="${id}">${name}</option>`).join('\n')}
</select>
${icon('M4 7.5 L10 13.5 L16 7.5')}
</div>
${snippets(selfHostedSetup)}
<p class="fine">Replace <code>/path/to</code> with your folder.</p>
</div>
</div>
<div class="step last">
<div>
<h3><span class="n">3</span>Set up your email</h3>
<p>Pressline sends through your own SMTP, Resend or AgentMail account. Approve that address on Amazon, as in <a href="#step-2">step 2 above</a>.</p>
</div>
<div><a class="btn" href="${repo}#self-hosted-email">Email settings in the README</a></div>
</div>
<div class="step last">
<div>
<h3><span class="n">4</span>Schedule the newspaper</h3>
<p>Skip this if you do not want one. Cron or launchd runs a command for you, so your computer has to be on at the time you set.</p>
</div>
<div><a class="btn" href="${repo}#daily-newspaper">Newspaper setup in the README</a></div>
</div>
</div>`

const developers = ({ origin }: LandingOptions) => `<section class="wrap sec" id="developers">
<div class="head">
<h2>For developers</h2>
<p>Pressline is an MCP server that builds EPUBs. The daily newspaper reads up to ${MAX_FEEDS} feeds: Substack, RSS or Atom. The code is <a href="${repo}">open source on GitHub</a>.</p>
</div>
<div class="panel">
<div class="strip" role="tablist" aria-label="Setup for developers">
${clients.map(({ id, name }, i) => tab(id, name, !i)).join('\n')}
${tab('self', 'Run it yourself')}
</div>
<div id="setup" role="tabpanel" aria-labelledby="tab-${clients[0].id}">
${hosted(origin)}
${selfHosted}
</div>
</div>
</section>`

function html(options: LandingOptions, nonce: string) {
  const { open, askFirst, pixel } = options
  return `<!doctype html>
<html lang="en">
<head>
${head('/', 'Pressline: send articles to your Kindle by asking your AI assistant', description)}
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${pixel ? consent : ''}
${header()}
<main id="main">
<div class="wrap"><p class="paid" id="paid" role="status" hidden>Thank you. Your payment usually shows up here within a minute.</p></div>
${hero(open)}
${how}
${setUp(options)}
${newspaper(open)}
${pricing(options)}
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
  return htmlResponse(html(options, nonce), { nonce, frames: options.pixel })
}
