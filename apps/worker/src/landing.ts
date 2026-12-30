import { MAX_FEEDS } from '@pressline/core'
import { shadow } from './dither.js'
import { clientScript } from './landing-script.js'
import { css } from './landing-styles.js'
import { footer, head, header, htmlResponse, repo } from './page.js'
import { selfHostedSetup } from './setup.js'
import { specimen } from './specimen.js'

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
<li><span>1</span><div><h3>Set it up once</h3><p>Connect Pressline to Claude or another AI assistant. <a href="#install">See how</a>.</p></div></li>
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

const link = (url: string, text: string) =>
  `<a href="${url}" target="_blank" rel="noopener">${text}</a>`

const signIn = [
  'Your web browser opens a sign-in page. Type your email address.',
  'Open the link we email you in that same browser, then choose <b>Allow</b>.',
]
const claudeSteps = (first: string, address: string) => [
  first,
  'Choose <b>Add</b>, then <b>Add custom connector</b>.',
  `Paste this web address, then choose <b>Continue</b>.
${paste('the web address', address)}`,
  'Choose <b>Add</b>. If you then see <b>Connect</b>, choose that too.',
  ...signIn,
]
const claudeHelp = `<details>
<summary>If your screen looks different</summary>
<ul>
<li>If you do not see <b>Customize</b>, open <b>Settings</b> and choose <b>Connectors</b>.</li>
<li>If Claude asks for a name, type Pressline. If it asks how to sign in, keep the choice it made for you.</li>
<li>If you use Claude through work, the person who manages it may need to add Pressline.</li>
<li>A free Claude account can have one custom connector at a time.</li>
</ul>
</details>`

/** Opens Cursor with Pressline filled in. */
const cursorLink = (address: string) =>
  'cursor://anysphere.cursor-deeplink/mcp/install?name=pressline&amp;config=' +
  encodeURIComponent(btoa(JSON.stringify({ url: address })))

/** One way to install for each app. Every one of them signs in with an emailed link. */
const apps = (address: string) => [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    intro: `This is the Claude app for your computer. If you do not have it, ${link('https://claude.com/download', 'download Claude Desktop')} first. A free account works.`,
    steps: claudeSteps(
      'Open Claude Desktop. On the left, choose <b>Customize</b>, then <b>Connectors</b>.',
      address,
    ),
    help: claudeHelp,
  },
  {
    id: 'claude-web',
    name: 'claude.ai',
    intro: 'This is Claude in your web browser. A free account works.',
    steps: claudeSteps(
      `Open ${link('https://claude.ai/customize/connectors', 'Connectors in Claude')} and sign in to Claude.`,
      address,
    ),
    help: claudeHelp,
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    intro: 'This is Claude for people who write code.',
    steps: [
      `Run these two commands.
${code('Terminal', 'the commands for Claude Code', `claude mcp add --scope user --transport http pressline ${address}\nclaude mcp login pressline`)}`,
      ...signIn,
    ],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    intro: 'This is a code editor with an AI assistant.',
    steps: [
      `Choose this button, then approve Pressline when Cursor opens.
<a class="btn" href="${cursorLink(address)}">Add to Cursor</a>`,
      'Choose <b>Connect</b> next to Pressline.',
      ...signIn,
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    intro: 'This is OpenAI’s assistant for people who write code.',
    steps: [
      `Run this command.
${code('Terminal', 'the command for Codex', `codex mcp add pressline --url ${address}`)}`,
      ...signIn,
    ],
    help: '<p class="fine">If no sign-in page opens, run <code>codex mcp login pressline</code>.</p>',
  },
]

const cover =
  'The front page of a newspaper called Morning Reading, No. 1, Wednesday, December 30, 2026. The top story is Winter Break: December 22nd to January 4th, from Stratechery by Ben Thompson. Below it are Debunking the cats vs. snakes response time myth and Open Thread 466. It holds 20 articles.'

const setUp = ({ origin, open }: LandingOptions) => {
  const choices = apps(origin + '/mcp')
  return `<section class="wrap sec" id="install">
<div class="head">
<h2>Set it up</h2>
<p>Add Pressline to the AI assistant you use. It is called a connector, which is an add-on that lets your assistant work with Pressline.</p>
</div>
<div class="panel">
${
  open
    ? ''
    : '<p class="soon"><b>Sending is not open yet.</b> You can connect now and get a test book on your Kindle. <a href="#waitlist">Join the waitlist</a> and we will email you when you can send your own articles.</p>'
}
<div class="strip" role="tablist" aria-label="Your AI assistant">
${choices
  .map(
    ({ id, name }, i) =>
      `<button type="button" role="tab" id="tab-${id}" aria-controls="with-${id}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${name}</button>`,
  )
  .join('\n')}
</div>
${choices
  .map(
    ({ id, name, intro, steps, help = '' }, i) =>
      `<div class="step split" id="with-${id}" role="tabpanel" aria-labelledby="tab-${id}"${i ? ' hidden' : ''}>
<div>
<h3>Add it to ${name}</h3>
<p>${intro}</p>
</div>
<div>
<ol class="clicks">
${steps.map((text) => `<li>${text}</li>`).join('\n')}
</ol>
${help}
</div>
</div>`,
  )
  .join('\n')}
<div class="step split next">
<div>
<h3>Your assistant walks you through the rest.</h3>
</div>
<div>
<p>Start a new chat and type this.</p>
<p class="ask">Set up Pressline with my Kindle.</p>
<p>Your assistant asks for your Kindle’s email address and shows you where to approve ours on Amazon. Then it sends a short test book to check that it works.${open ? ' When you are ready to send your own articles, it gives you a link to subscribe.' : ''}</p>
</div>
</div>
</div>
</section>`
}

// Hosted papers go out once an hour, and only for paid accounts.
const newspaper = (open: boolean) => `<section class="wrap sec" id="newspaper">
<div class="paper">
<div>
<h2>Your daily Kindle newspaper</h2>
<p class="deck">Tell Claude which Substacks and blogs you like, and what time you want to read them. Each morning, a newspaper of the new posts arrives on your Kindle.</p>
${
  open
    ? '<p><b>Your paper is part of the paid plan.</b> <a href="#install">Set up Pressline</a> first.</p>'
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
<h2>Pricing</h2>
<div class="panel">
<div class="two even">
<div class="step plan">
<h3>We run it for you</h3>
<p class="price"><span>$5 <small>a month or</small></span> <span>$50 <small>a year</small></span></p>
<p>Pay by the year and save about 17%. You can cancel at any time.</p>
<p>Your daily newspaper is included.${open ? ' Your assistant gives you the link to pay.' : ''}</p>
<a class="btn${open ? ' solid' : ''}" href="#install">Set it up</a>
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
const selfHosted = `<div id="self-hosted">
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
<p>Pressline sends through your own SMTP, Resend or AgentMail account. Approve that address on Amazon, as the <a href="${repo}#amazon-approval">README shows</a>.</p>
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
<p>Pressline is an MCP server that builds EPUBs. The daily newspaper reads up to ${MAX_FEEDS} feeds: Substack, RSS or Atom. The code is <a href="${repo}">open source on GitHub</a>, so you can run it yourself.</p>
</div>
<div class="panel">
${selfHosted}
</div>
<p class="fine after">The hosted server is at <code>${origin}/mcp</code> and signs in with OAuth. If you already have an API key, it still works.</p>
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
