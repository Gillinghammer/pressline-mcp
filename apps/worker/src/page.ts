import { css } from './landing-styles.js'

export const pulse = 'https://pulse.gillingh.am'
export const repo = 'https://github.com/Gillinghammer/pressline-mcp'
export const contact = 'hello@presslinemcp.com'

// Link previews need absolute addresses. They name the public site even on a local server.
const site = 'https://presslinemcp.com'
// Drawn by scripts/share-card. X and others cache by address, so change the version if the art changes.
const shareImage = site + '/og.png?v=4'
const shareAlt =
  'Pressline. Anything your AI can make, on your Kindle. Beside the words, a large Kindle shows a bedtime story called The Fox Who Borrowed the Moon. In its picture, a fox on a hill holds the moon on a string.'

/** The site also answers over http. The address people copy must still be the secure one. */
export const secure = (origin: string) =>
  origin.replace(/^http:(?!\/\/(?:localhost|127\.0\.0\.1)\b)/, 'https:')

/** The parts of <head> every page shares. `path` is the page's own address on the site. */
export const head = (path: string, title: string, description: string) => `<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Pressline">
<meta property="og:url" content="${site}${path}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${shareImage}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${shareAlt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${shareImage}">
<meta name="twitter:image:alt" content="${shareAlt}">
<meta name="theme-color" content="#eeeeee">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' fill='%23111111'/%3E%3Ctext x='16' y='25' text-anchor='middle' font-family='Georgia,serif' font-weight='bold' font-size='26' fill='%23eeeeee'%3EP%3C/text%3E%3C/svg%3E">
<link rel="preload" href="/fonts/libre-caslon-condensed-600.woff2" as="font" type="font/woff2" crossorigin>
<script defer src="${pulse}/p.js"></script>`

/** The bar at the top. Other pages pass the home page's address, so the links lead back to it. */
export const header = (home = '') => `<header class="wrap bar">
<a class="word" href="${home || '#top'}">Pressline</a>
<nav aria-label="Main">
<a href="/install">Set it up</a>
<a href="${home}#pricing">Pricing</a>
<a href="${home}#developers">For developers</a>
</nav>
</header>`

export const footer = (extra = '') => `<footer>
<div class="fade" aria-hidden="true"></div>
<div class="foot"><div class="wrap">
<p>Pressline is a PhoneScreen AI LLC company.<br>Kindle is a trademark of Amazon, which is not involved in Pressline.<br>© 2026 Colin Gillingham. MIT license.</p>
<nav aria-label="Legal and contact">
<a href="/privacy">Privacy</a>
<a href="/terms">Terms</a>
<a href="mailto:${contact}">Contact</a>
<a href="${repo}">GitHub</a>
${extra}</nav>
</div></div>
</footer>`

/** Sends HTML with a strict content policy. X hosts are allowed only in the pixel's own frame. */
export function htmlResponse(
  body: string,
  options: { nonce?: string; x?: boolean; frames?: boolean; video?: boolean } = {},
) {
  const { nonce, x, frames, video } = options
  const script = [
    ...(nonce ? [`'nonce-${nonce}'`] : []),
    x ? 'https://static.ads-twitter.com' : `${pulse}/p.js`,
  ]
  const beacons = x ? ' https://t.co https://analytics.twitter.com https://ads-twitter.com' : ''
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${x ? "'self'" : "'none'"}`,
    ...(frames ? ["frame-src 'self'"] : []),
    // The install page plays its loops from memory.
    ...(video ? ['media-src blob:'] : []),
    "font-src 'self'",
    "style-src 'unsafe-inline'",
    `script-src ${script.join(' ')}`,
    `img-src 'self' data:${beacons}`,
    `connect-src 'self' ${pulse}${beacons}`,
  ]
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // no-transform stops Cloudflare adding its own analytics script, which our policy rules out.
      'Cache-Control': 'no-store, no-transform',
      'Content-Security-Policy': policy.join('; '),
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/** A plain reading page in the site's design. */
export function textPage(path: string, title: string, description: string, body: string) {
  return htmlResponse(`<!doctype html>
<html lang="en">
<head>
${head(path, title + ': Pressline', description)}
<style>${css}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${header('/')}
<main id="main" class="wrap prose">
${body}
</main>
${footer()}
</body>
</html>`)
}

/** Event IDs end up in a script, so only plain ones pass. */
export const cleanId = (id?: string) => (id && /^[a-z0-9-]{1,48}$/i.test(id) ? id : undefined)

/**
 * The X tag, alone on a page without forms. The tag hashes and sends any email address it finds in
 * its document, so it must never load in a page where people type one. The landing page opens this
 * in a hidden frame after consent and passes conversions to it.
 */
export function pixelFrame(pixel: string, lead?: string, purchase?: string) {
  const nonce = crypto.randomUUID()
  const events = JSON.stringify({ SignUp: lead, Purchase: purchase })
  const body = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Ad measurement</title><meta name="robots" content="noindex"></head>
<body>
<script nonce="${nonce}">
!function(e,t,n,s,u,a){e.twq||(s=e.twq=function(){s.exe?s.exe.apply(s,arguments):s.queue.push(arguments)},s.version='1.1',s.queue=[],u=t.createElement(n),u.async=!0,u.src='https://static.ads-twitter.com/uwt.js',a=t.getElementsByTagName(n)[0],a.parentNode.insertBefore(u,a))}(window,document,'script');
twq('config','${pixel}');
const events = ${events};
addEventListener('message', (message) => {
  if (message.origin !== location.origin || !message.data) return
  const { kind, details } = message.data
  if (kind !== 'SignUp' && kind !== 'Purchase') return
  if (events[kind]) twq('event', events[kind], details)
  else twq('track', kind, details)
});
</script>
</body>
</html>`
  return htmlResponse(body, { nonce, x: true })
}
