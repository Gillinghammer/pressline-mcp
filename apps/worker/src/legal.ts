import { contact, repo } from './page.js'

const mail = `<a href="mailto:${contact}">${contact}</a>`
const updated = 'December 30, 2026'

export const privacy = (senderAddress: string) => `<h1>Privacy policy</h1>
<p class="deck">What Pressline stores, why, and how to have it removed.</p>
<p class="fine">Last updated ${updated}</p>

<h2>Who runs Pressline</h2>
<p>Pressline is a PhoneScreen AI LLC company. PhoneScreen AI LLC sells the hosted service, and in this policy "we" means PhoneScreen AI LLC. For any question or request about your data, write to ${mail}.</p>
<p>This policy covers presslinemcp.com and the hosted server. If you run <a href="${repo}">the open source version</a> yourself, your documents and settings stay on your computer and we receive nothing. They still go to the email provider you choose, and to Amazon.</p>

<h2>What we store</h2>
<dl>
<div><dt>Your sign-in email</dt><dd>When you connect Pressline to your assistant, you type your email address and we send you a sign-in link. We store the address so we can find your account when you sign in again. There is no password.</dd></div>
<div><dt>Your connected assistants</dt><dd>When you choose Allow, we store which app you connected and when, and the details that keep it signed in. We store sign-in codes only as one-way hashes. The sign-in page sets one cookie, which lasts 45 minutes, to check that the link is opened in the browser that asked for it.</dd></div>
<div><dt>Your Kindle address</dt><dd>You give this to your assistant, and it passes it to us. We use it to deliver your editions. We store when you told us that you approved our address on Amazon, when we sent a test book, and when you confirmed that a test book or a code arrived.</dd></div>
<div><dt>Your API key, if you have one</dt><dd>Some accounts use a key in place of the email sign-in. We store a one-way hash of the key. We cannot read the key itself.</dd></div>
<div><dt>A send log</dt><dd>For each edition or preview: the title, file name, file size, delivery service, message ID and time. Your agent can read this log with <code>list_recent_sends</code>.</dd></div>
<div><dt>Your newspaper</dt><dd>If you add feeds, we store their URLs, your schedule, the issue number and the last delivery time. We keep hashes of recent story identifiers, links and titles to skip repeats. Pressline requests the feeds and their images when it builds an issue. When a feed entry is only a link, Pressline requests that page too.</dd></div>
<div><dt>Your waitlist email</dt><dd>Only if you join the waitlist. We use it to tell you when hosted sending opens.</dd></div>
<div><dt>Subscription status</dt><dd>If you subscribe, PhoneScreen AI LLC is the seller and Stripe handles the payment. Stripe holds your name, email and card details. We can see your name, email and payments there, but never your full card number. In our own database we store the subscription ID, the checkout ID and whether the subscription is active.</dd></div>
<div><dt>Campaign tags</dt><dd>If you arrive through a link with campaign tags, we store the tags, such as <code>utm_campaign</code>, and X's click ID, <code>twclid</code>. If you then join the waitlist, we link that to the visit. For an account with an API key, we can also link when it was made, when it paid and when it first sent something. This tells us which ads work.</dd></div>
<div><dt>Usage counters</dt><dd>To stop abuse, we count requests for each account, network, sign-in email and Kindle address. The counters hold keyed hashes, not IP addresses. Each one is deleted within about a day of its limit resetting. The longest limit runs for 30 days.</dd></div>
</dl>

<h2>What happens to your documents</h2>
<p>Pressline builds each edition in memory. We do not save the articles, files or finished books. When you send a link, our server downloads that page and its images, so the website sees a request from Pressline.</p>
<p>A finished edition goes by email from ${senderAddress} to your Kindle address. Cloudflare carries the email and Amazon receives it. Both handle it under their own policies. Cloudflare keeps delivery records, which can include the address and the subject line. The subject line is the title of your edition.</p>
<p>We do not use your documents for advertising or to train AI models. We do not sell your data.</p>

<h2>Analytics and ads</h2>
<p><b>Pulse</b> is our own analytics tool. It records the page you view, the site that sent you, campaign tags, and an approximate city and country. It uses a random ID that your browser deletes when you close the tab. It sets no cookies and stores no IP addresses. To turn it off in this browser, open <a href="/?pulse=off">presslinemcp.com/?pulse=off</a>. Page views are deleted after 90 days.</p>
<p><b>The X pixel</b> measures ads we run on X. It loads only if you choose Allow in the ad notice. X then receives your IP address, browser details and the page you visited, and can set cookies. It also learns if you subscribed. The pixel runs in a separate frame that cannot see what you type here, because it would otherwise send X a hash of your email address. We do not send X your email address, your Kindle address or anything you read. If the pixel is not in use, the notice does not appear and nothing loads.</p>
<p>If your browser sends a Global Privacy Control signal, we treat it as a no. The pixel stays off and we drop the X click ID.</p>

<h2>What we keep in your browser</h2>
<p>Outside the European Economic Area, the UK and Switzerland, we remember the campaign that first brought you here for 30 days. Inside them, we do that only after you choose Allow. We also remember your answer to the ad notice. To change it, choose "Ad choices" at the bottom of the home page.</p>

<h2>Who else handles data</h2>
<ul>
<li><b>Cloudflare</b> runs the website, the database and email delivery, including sign-in emails.</li>
<li><b>Amazon</b> receives the editions you send to your Kindle.</li>
<li><b>Stripe</b> handles payments for PhoneScreen AI LLC.</li>
<li><b>X</b> receives ad measurement data if you allow it.</li>
<li><b>Google</b> hosts the inbox that receives mail sent to ${contact}.</li>
</ul>
<p>These companies can process data in the United States and other countries.</p>

<h2>How long we keep it</h2>
<p>We keep your account, send log and campaign records until you ask us to delete them. We keep waitlist emails until you ask to leave the list. After a deletion, database backups can hold a copy for up to 30 days.</p>

<h2>Your choices</h2>
<p>Write to ${mail} to get a copy of your data, correct it, delete it, leave the waitlist, or opt out of analytics and ad measurement. We may ask you to show that the account or address is yours. Depending on where you live, you may also have the right to complain to your data protection authority.</p>

<h2>Changes</h2>
<p>If this policy changes, we update this page and the date at the top. Earlier versions stay in the <a href="${repo}/commits/main/apps/worker/src/legal.ts">public code history</a>.</p>`

export const terms = (open: boolean) => `<h1>Terms of service</h1>
<p class="deck">The rules for using the hosted server and this website.</p>
<p class="fine">Last updated ${updated}</p>

<h2>The agreement</h2>
<p>These terms are between you and PhoneScreen AI LLC, the company behind Pressline and the seller of the hosted service. You accept them when you connect Pressline to your assistant or use the hosted server. The <a href="${repo}">open source version</a> is covered by its MIT license instead.</p>

<h2>What you get</h2>
<p>The hosted server turns links, drafts and files into Kindle editions and emails them to your own Kindle. You sign in with a link we send to your email. You also need a Send-to-Kindle address, and you need to approve our sender address at Amazon.</p>

<h2>Price and billing</h2>
${open ? '' : '<p><b>Billing is not open yet.</b> Today, the hosted server builds previews and sends only test books, and nobody is charged. The terms below apply once billing opens.</p>'}
<p>Hosted costs $5 a month or $50 a year for each account. Paying by the year saves about 17%. PhoneScreen AI LLC is the seller, and Stripe handles the payment. Tax can be added at checkout. The subscription renews every month or every year, whichever you chose, until you cancel. After you cancel, your account keeps sending until the end of the period you paid for. If something is wrong with a charge, write to ${mail}.</p>
<p>An API key made while billing was in test mode never becomes a paid key. To subscribe, connect Pressline again and sign in with your email.</p>

<h2>Fair use</h2>
<p>Do not use Pressline to:</p>
<ul>
<li>send email to a Kindle that is not yours, or that you do not have permission to use</li>
<li>send spam, malware or anything illegal</li>
<li>copy or share work you do not have the right to use</li>
<li>get around the limits, for example with extra accounts</li>
<li>attack the service or the websites it reads</li>
</ul>
<p>Each account has hourly and daily limits. The server tells your assistant when you reach one. We can pause or close an account that breaks these rules or puts email delivery at risk for other people.</p>

<h2>Your content</h2>
<p>Your documents stay yours. You give us permission to process them only to build and deliver your editions. You are responsible for having the right to send them.</p>
<p>Never share a sign-in link, and only choose Allow for an app you trust. A connected app can send to your Kindle, change your settings and read your send log. If you have an API key, keep it private too. If someone else gets in, write to ${mail} and we will cut off their access.</p>

<h2>No guarantees</h2>
<p>Pressline is provided as it is. We do not promise that it will always be available, that every page will convert well, or that Amazon will accept every document. Keep your own copy of anything that matters.</p>
<p>As far as the law allows, we are not liable for indirect losses, and our total liability is limited to what you paid for Pressline in the 12 months before the problem. Nothing here removes rights that the law does not let you give up.</p>

<h2>Ending and changes</h2>
<p>You can stop at any time. To close your account and delete its data, write to ${mail}. We can change or close the service. If we close it, we will stop future charges. If these terms change, we update this page and the date at the top.</p>

<h2>Trademarks</h2>
<p>Kindle and Amazon are trademarks of Amazon. Pressline is a PhoneScreen AI LLC company and is not connected to Amazon.</p>`
