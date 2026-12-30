// Runs in the browser. Avoid backslashes and template literals here: this is a string in a string.
export const clientScript = `
(() => {
  const $ = (s, root = document) => root.querySelector(s)
  const $$ = (s, root = document) => [...root.querySelectorAll(s)]
  const data = JSON.parse($('#page-data').textContent)

  /* Browser storage can be blocked. Everything here still works without it. */
  const recall = (name) => {
    try {
      return JSON.parse(localStorage.getItem(name))
    } catch {
      return null
    }
  }
  const keep = (name, value) => {
    try {
      localStorage.setItem(name, JSON.stringify(value))
    } catch {}
  }

  /* Ad measurement by X. Nothing loads from X until the visitor chooses Allow. */
  const privacySignal = navigator.globalPrivacyControl === true
  const notice = $('#consent')
  let choice = privacySignal ? 'no' : recall('pressline_ads')
  /* The tag runs in its own frame. In this page it would read the email fields and send X a hash. */
  const waiting = []
  let frame = null
  let ready = false
  const send = (message) => frame.contentWindow.postMessage(message, location.origin)
  function loadPixel() {
    if (frame || !data.pixel) return
    const click = new URLSearchParams(location.search).get('twclid')
    frame = document.createElement('iframe')
    frame.hidden = true
    frame.title = 'Ad measurement'
    frame.src = '/x-pixel' + (click ? '?twclid=' + encodeURIComponent(click) : '')
    frame.onload = () => {
      ready = true
      waiting.splice(0).forEach(send)
    }
    document.body.append(frame)
  }
  function convert(kind, details) {
    if (!data.pixel || choice === 'no') return
    const message = { kind, details }
    if (ready) send(message)
    else waiting.push(message)
  }

  /* Campaign attribution. Records only the parameters named here, and only when one is present.
     The first campaign is kept for 30 days, so a key made later still counts for it. */
  const query = new URLSearchParams(location.search)
  const visit = {}
  for (const name of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref', 'twclid']) {
    const value = query.get(name)
    if (value && !(name === 'twclid' && privacySignal)) visit[name] = value.slice(0, 256)
  }
  const tags = JSON.stringify(visit)
  let first = recall('pressline_visit')
  if (first && !(Date.now() - first.at < 30 * 864e5)) first = null
  const mayRemember = () => !privacySignal && (!data.askFirst || choice === 'yes')
  const remember = () => {
    if (first && mayRemember()) keep('pressline_visit', first)
  }
  let recorded = Promise.resolve()
  if (tags !== '{}' && !(first && first.last === tags)) {
    recorded = fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: tags,
      keepalive: true,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((result) => {
        if (!result) return
        first = first ? { ...first, last: tags } : { id: result.visit_id, at: Date.now(), last: tags }
        remember()
      })
      .catch(() => {})
  }
  const visitId = async () => {
    await Promise.race([recorded, new Promise((done) => setTimeout(done, 2000))])
    return first ? first.id : undefined
  }

  if (notice) {
    /* Room for the notice below the page, so it never hides the footer or what has focus. */
    new ResizeObserver(() => {
      const room = notice.hidden ? 0 : notice.offsetHeight + 24
      document.documentElement.style.setProperty('--notice', room + 'px')
    }).observe(notice)
    if (choice === 'yes') loadPixel()
    notice.hidden = choice === 'yes' || choice === 'no'
    $$('[data-consent]').forEach((button) => {
      button.onclick = () => {
        const before = choice
        choice = button.dataset.consent
        keep('pressline_ads', choice)
        notice.hidden = true
        if (choice === 'yes') {
          loadPixel()
          remember()
          return
        }
        waiting.length = 0
        if (data.askFirst)
          try {
            localStorage.removeItem('pressline_visit')
          } catch {}
        /* Removing the frame unloads the tag. The page stays, because it can hold a new key. */
        if (before === 'yes') {
          for (const name of ['_twpid', '_twclid'])
            for (const domain of ['', '; domain=' + location.hostname, '; domain=.' + location.hostname])
              document.cookie = name + '=; max-age=0; path=/' + domain
          frame.remove()
          frame = null
          ready = false
        }
      }
    })
    $('#ad-choices').onclick = () => {
      notice.hidden = false
      $('button', notice).focus()
    }
  }

  /* After checkout, wait for the server to confirm. Only a confirmed real payment counts as a purchase. */
  const paidNotice = $('#paid')
  const checkoutId = query.get('checkout_id')
  paidNotice.hidden = query.get('checkout') !== 'success'
  async function confirmPurchase(tries) {
    try {
      const response = await fetch('/api/checkout/status?checkout_id=' + encodeURIComponent(checkoutId))
      const result = response.ok ? await response.json() : {}
      if (result.active) {
        paidNotice.textContent = result.test
          ? 'Test payment confirmed. Test payments do not turn on sending.'
          : 'Payment confirmed. Go back to the page with your key and finish the steps there.'
        const mark = 'pressline_paid_' + checkoutId
        if (!result.test && !recall(mark)) {
          if (choice === 'yes') keep(mark, 1)
          convert('Purchase', { value: '5.00', currency: 'USD', conversion_id: checkoutId })
        }
        return
      }
    } catch {}
    if (tries > 1) setTimeout(() => confirmPurchase(tries - 1), 5000)
  }
  if (!paidNotice.hidden && checkoutId) confirmPurchase(12)

  /* The Kindle turns its own pages. It stops when someone takes over and while it is out of sight. */
  const screen = $('.screen')
  const pages = $$('img', screen)
  const play = $('#play')
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  let page = 0
  let playing = false
  let inView = false
  let turning
  const wait = () => {
    clearTimeout(turning)
    if (playing && inView && !document.hidden)
      turning = setTimeout(() => turn(1), page < 2 ? 2000 : 3500)
  }
  const setPlaying = (on) => {
    playing = on
    play.setAttribute('aria-label', on ? 'Pause' : 'Play')
    $('path', play).setAttribute('d', on ? 'M6.5 4 V16 M13.5 4 V16' : 'M6 3.5 L15.5 10 L6 16.5 Z')
    wait()
  }
  async function turn(step) {
    clearTimeout(turning)
    page = (page + step + pages.length) % pages.length
    const leaf = pages[page]
    /* The old page stays up until the new picture is ready. */
    await leaf.decode().catch(() => {})
    if (leaf !== pages[page]) return
    screen.classList.toggle('back', step < 0)
    screen.classList.add('turned')
    pages.forEach((other) => other.classList.toggle('open', other === leaf))
    wait()
  }
  const turnByHand = async (step) => {
    setPlaying(false)
    await turn(step)
    $('#page-status').textContent = pages[page].alt
  }
  $('#next').onclick = () => turnByHand(1)
  $('#previous').onclick = () => turnByHand(-1)
  screen.onclick = (event) => {
    const box = screen.getBoundingClientRect()
    turnByHand(event.clientX - box.left < box.width * 0.4 ? -1 : 1)
  }
  $('.chin').onkeydown = (event) => {
    if (event.key === 'ArrowRight') turnByHand(1)
    else if (event.key === 'ArrowLeft') turnByHand(-1)
  }
  play.onclick = () => {
    setPlaying(!playing)
    if (playing) turn(1)
  }
  calm.onchange = () => calm.matches && setPlaying(false)
  document.addEventListener('visibilitychange', wait)
  new IntersectionObserver((entries) => {
    inView = entries.at(-1).isIntersecting
    wait()
  }, { threshold: 0.25 }).observe(screen)
  setPlaying(!calm.matches)

  /* Copy buttons read the code next to them. */
  $$('[data-copy]').forEach((button) => {
    const label = button.firstChild
    const report = $('#copy-status')
    let timer
    button.onclick = async () => {
      const source = $('pre, code', button.closest('.code, .paste'))
      try {
        await navigator.clipboard.writeText(source.textContent)
        label.data = 'Copied'
      } catch {
        getSelection().selectAllChildren(source)
        label.data = 'Selected'
      }
      report.textContent = label.data
      clearTimeout(timer)
      timer = setTimeout(() => {
        label.data = 'Copy'
        report.textContent = ''
      }, 1600)
    }
  })

  /* Tabs for developers. The last one is for running it yourself. */
  const showSetup = (root, client) =>
    $$('[data-setup]', root).forEach((el) => (el.hidden = el.dataset.setup !== client))
  const tabs = $$('[role=tab]')
  const select = (tab) => {
    const { client } = tab.dataset
    const self = client === 'self'
    tabs.forEach((other) => {
      other.setAttribute('aria-selected', String(other === tab))
      other.tabIndex = other === tab ? 0 : -1
    })
    $('#setup').setAttribute('aria-labelledby', tab.id)
    $('#hosted').hidden = self
    $('#self-hosted').hidden = !self
    if (self) return
    $('#client-name').textContent = tab.textContent
    $('[data-only]').hidden = client !== $('[data-only]').dataset.only
    showSetup($('#hosted'), client)
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => select(tab)
    tab.onkeydown = (event) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: -1 }[event.key]
      if (to === undefined) return
      event.preventDefault()
      const other = tabs.at(to % tabs.length)
      other.focus()
      select(other)
    }
  })
  const picker = $('#client')
  picker.onchange = () => showSetup($('#self-hosted'), picker.value)
  /* Some browsers restore an earlier choice when the page reloads. */
  picker.onchange()

  const teller = (el) => (text, error) => {
    el.textContent = text
    el.classList.toggle('error', !!error)
  }

  /* Waitlist, while billing is closed. */
  const waitlist = $('#waitlist-form')
  if (waitlist)
    waitlist.onsubmit = async (event) => {
      event.preventDefault()
      const tell = teller($('#waitlist-status'))
      const submit = $('button', waitlist)
      submit.disabled = true
      try {
        const response = await fetch('/api/waitlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: waitlist.elements.email.value.trim(), visit_id: await visitId() }),
        })
        if (response.status === 400) tell('That does not look like an email address.', true)
        else if (response.status === 429) tell((await response.json()).error, true)
        else if (!response.ok) throw new Error()
        else {
          waitlist.reset()
          tell('You are on the list.')
        }
      } catch {
        tell('That did not go through. Check your internet connection and try again.', true)
      } finally {
        submit.disabled = false
      }
    }

  /* Checkout for the key and the plan on this page. The tab opens at once, so popup blockers allow it. */
  let apiKey = 'YOUR_API_KEY'
  const checkout = $('#issued-checkout')
  const chosen = () => $(':checked', checkout)
  /* A payment link for an earlier key or plan would charge for the wrong one. */
  const resetCheckout = () => {
    $('#subscribe').textContent = 'Subscribe for ' + chosen().dataset.price
    $('#checkout-status').textContent = ''
  }
  if (checkout) checkout.onchange = resetCheckout
  if (checkout) $('#subscribe').onclick = async () => {
    const tell = teller($('#checkout-status'))
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    tell('Opening the payment page.')
    const payingKey = apiKey
    const plan = chosen().value
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + payingKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      if (payingKey !== apiKey || plan !== chosen().value) {
        if (tab) tab.close()
        return
      }
      if (tab) {
        tab.location = result.url
        tell('The payment page is open in a new tab. Keep this page open until you have saved your key.')
        return
      }
      /* The popup was blocked. Never leave this page, because it holds the only copy of the key. */
      const link = document.createElement('a')
      link.href = result.url
      link.target = '_blank'
      link.rel = 'noopener'
      link.textContent = 'Open the payment page'
      tell('Save your key first. ')
      $('#checkout-status').append(link)
    } catch {
      if (tab) tab.close()
      tell('The payment page did not open. Try again in a minute.', true)
    }
  }

  /* The form for a new key. */
  const form = $('#key-form')
  const say = teller($('#key-status'))
  form.onsubmit = async (event) => {
    event.preventDefault()
    const submit = $('button', form)
    submit.disabled = true
    say('Getting your key.')
    try {
      const response = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kindle_email: form.elements.kindle_email.value.trim(),
          visit_id: await visitId(),
          mode: form.elements.preview && form.elements.preview.checked ? 'test' : 'live',
        }),
      })
      if (response.status === 400) {
        say('That does not look like an email address. Your Kindle’s address ends in @kindle.com.', true)
        return
      }
      if (response.status === 429) {
        say((await response.json()).error, true)
        return
      }
      if (!response.ok) throw new Error()
      const key = await response.json()
      const live = key.mode === 'live'
      convert('SignUp', { conversion_id: crypto.randomUUID() })
      $$('#hosted .line span').forEach((word) => {
        word.textContent = word.textContent.replace(apiKey, key.api_key)
      })
      apiKey = key.api_key
      $('#key-hint').textContent = 'Your key is filled in. Treat it like a password.'
      $('#api-key').textContent = apiKey
      /* The boxes in step 3 that hold the key. */
      $$('[data-prefix]').forEach((el) => {
        el.textContent = el.dataset.prefix + apiKey
        for (const part of el.parentNode.children) part.hidden = part.matches('.wait')
      })
      $('#issued-preview').hidden = live
      $('#issued-note').textContent = key.note
        ? 'That address does not end in @kindle.com, so we cannot send to it. Get another key with your Kindle’s own address.'
        : ''
      if (checkout) {
        checkout.hidden = !live
        resetCheckout()
      }
      say('')
      $('#new-key').hidden = true
      $('#issued').hidden = false
      $('#issued-title').focus()
    } catch {
      say('That did not work. Check your internet connection and try again.', true)
    } finally {
      submit.disabled = false
    }
  }
  /* The last key stays in the snippets until a new one replaces it. */
  $('#another-key').onclick = () => {
    $('#issued').hidden = true
    $('#new-key').hidden = false
    form.elements.kindle_email.focus()
  }
})()
`
