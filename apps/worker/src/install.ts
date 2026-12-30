import { price } from './billing.js'
import { installScript } from './landing-script.js'
import { css } from './landing-styles.js'
import { footer, head, header, htmlResponse, repo, secure } from './page.js'

export interface InstallOptions {
  origin: string
  /** True when people can subscribe with a real card. */
  open: boolean
  /** The address readers approve at Amazon. */
  sender: string
}

const amazon = 'https://www.amazon.com/hz/mycd/myx#/home/settings/pdoc'
const say = 'Set up Pressline with my Kindle.'

// Drawn by scripts/install-loops. The steps beside each loop say the same thing in words.
const loop = (name: string, label: string) => `<div class="loop">
<video data-src="/install/${name}.mp4" poster="/install/${name}.png" width="1280" height="960" muted loop playsinline preload="none" aria-label="${label}"></video>
<button type="button" class="btn" aria-label="Play or pause the video" hidden>Play</button>
</div>`

const take = (id: string, text: string, what: string) =>
  `<span class="take"><code id="${id}">${text}</code><button type="button" class="btn" data-copy="${id}" aria-label="Copy ${what}">Copy</button></span>`

const signIn =
  '<li>A Pressline page opens. Enter your email, open the link we send you in the same browser, then choose <b>Allow</b>.</li>'

function html({ origin, open, sender }: InstallOptions, nonce: string) {
  const address = origin + '/mcp'
  const cost = open
    ? `Setup and a test book are free. After that, sending is ${price}.`
    : 'Setup and a test book are free. Sending your own articles is not open yet.'
  return `<!doctype html>
<html lang="en">
<head>
${head('/install', 'Set up Pressline with Claude or ChatGPT', 'Add Pressline to Claude, ChatGPT or another assistant and connect your Kindle. Short videos show each step.')}
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${header('/')}
<main id="main">
<div class="wrap top">
<h1>Set up Pressline</h1>
<p class="deck">Add it to your assistant, then connect your Kindle. ${cost}</p>
<div class="acts">
<a class="btn solid" href="#claude">Claude</a>
<a class="btn solid" href="#chatgpt">ChatGPT</a>
<a class="btn" href="#other">Something else</a>
</div>
</div>

<section class="wrap sec" id="claude">
<div class="how">
<div>
<h2>Claude</h2>
<ol>
<li>Open <a href="https://claude.ai/customize/connectors">your connectors in Claude</a>. In the app, they are under <b>Plugins</b> or <b>Customize</b>.</li>
<li>Choose <b>Add</b>, then <b>Add custom connector</b>.</li>
<li>Paste this address and choose <b>Continue</b>. ${take('claude-address', address, 'the address')}</li>
<li>Choose <b>Add</b>. If you see <b>Connect</b>, choose that too.</li>
${signIn}
<li>Start a new chat and say: ${take('claude-say', say, 'the message')}</li>
</ol>
<p class="fine">On a Team or Enterprise plan, an owner has to add the connector first.</p>
</div>
${loop('claude', 'Adding Pressline to Claude, step by step')}
</div>
</section>

<section class="wrap sec" id="chatgpt">
<div class="how">
<div>
<h2>ChatGPT</h2>
<ol>
<li>In the ChatGPT desktop app, open <b>Settings</b>, then <b>MCP servers</b>. Choose <b>Add server</b>.</li>
<li>Name it pressline and choose <b>Streamable HTTP</b>. Paste this address, then save. ${take('chatgpt-address', address, 'the address')}</li>
<li>Choose <b>Restart</b>. ChatGPT cannot see Pressline until you do.</li>
<li>Go back to <b>MCP servers</b> and choose <b>Authenticate</b>.</li>
${signIn}
<li>Start a new chat and say: ${take('chatgpt-say', say, 'the message')}</li>
</ol>
<p class="fine">The sign-in page may call the app Codex. That is ChatGPT. On chatgpt.com, only Business, Enterprise and Edu workspaces can add Pressline. An admin does it under Plugins.</p>
</div>
${loop('chatgpt', 'Adding Pressline to the ChatGPT desktop app, step by step')}
</div>
</section>

<section class="wrap sec" id="other">
<h2>Something else</h2>
<div class="apps">
<div>
<h3>Claude Code</h3>
<p>Run these in a terminal, then start a new session.</p>
<p>${take('claude-code-add', `claude mcp add --scope user --transport http pressline ${address}`, 'the first command')}</p>
<p>${take('claude-code-login', 'claude mcp login pressline', 'the second command')}</p>
</div>
<div>
<h3>Codex</h3>
<p>Run this in a terminal. A sign-in page opens. Then quit and reopen Codex.</p>
<p>${take('codex-add', `codex mcp add pressline --url ${address}`, 'the command')}</p>
<p>If no page opens, run <code>codex mcp login pressline</code>.</p>
</div>
<div>
<h3>Cursor</h3>
<p>Add this to <code>~/.cursor/mcp.json</code>, then choose <b>Connect</b> next to Pressline in Cursor’s settings.</p>
<p>${take('cursor-add', `{"mcpServers":{"pressline":{"url":"${address}"}}}`, 'the settings')}</p>
</div>
</div>
<p class="then">Any other app that takes a remote MCP server works too. Give it <code>${address}</code>, sign in, then say “${say}”</p>
</section>

<section class="wrap sec" id="kindle">
<div class="how">
<div>
<h2>Connect your Kindle</h2>
<p>Your assistant walks you through this part. It takes one page on Amazon.</p>
<ol class="then">
<li>Open <a href="${amazon}">Amazon’s document settings</a> and scroll to <b>Personal Document Settings</b>.</li>
<li>Find <b>your Kindle</b> in the list and copy its address into your chat. Amazon also lists phones and tablets. Skip those unless you read on one.</li>
<li>Lower on the same page, choose <b>Add a new e-mail address</b> and add this one. ${take('sender', sender, 'the sender address')}</li>
<li>Tell your assistant it’s done. It sends a test book, which can take a few minutes. Keep the Kindle on Wi-Fi.</li>
<li>Tell it when the book arrives. ${open ? `It then offers a link to subscribe for ${price}.` : 'We will email the waitlist when sending opens.'}</li>
</ol>
</div>
${loop('kindle', 'Connecting a Kindle on Amazon, step by step')}
</div>
</section>

<section class="wrap sec" id="help">
<h2 class="vh">If something goes wrong</h2>
<dl class="ask">
<div><dt>Your assistant can’t find Pressline?</dt><dd>Quit the app fully, open it again and start a new chat. An open chat does not pick up new tools.</dd></div>
<div><dt>The sign-in link doesn’t work?</dt><dd>Open it in the browser where you typed your email. It works once and lasts 15 minutes.</dd></div>
<div><dt>No test book?</dt><dd>Check that you gave your Kindle’s own address and added ${sender} at Amazon. Then sync the Kindle.</dd></div>
</dl>
<p class="fine then">Still stuck? Email <a href="mailto:hello@presslinemcp.com">hello@presslinemcp.com</a>. You can also <a href="${repo}">run Pressline yourself for free</a>.</p>
</section>
<p class="vh" id="copy-status" role="status"></p>
</main>
${footer()}
<script nonce="${nonce}">${installScript}</script>
</body>
</html>`
}

export function install(options: InstallOptions) {
  const nonce = crypto.randomUUID()
  return htmlResponse(html({ ...options, origin: secure(options.origin) }, nonce), {
    nonce,
    video: true,
  })
}
