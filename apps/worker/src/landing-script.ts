// Runs in the browser. Avoid backslashes and template literals here: this is a string in a string.
export const copyScript = `/* A copy button names the text it copies. */
  $$('[data-copy]').forEach((button) => {
    const label = button.textContent
    const report = $('#copy-status')
    let timer
    button.onclick = async () => {
      const source = document.getElementById(button.dataset.copy)
      let said = 'Copied'
      try {
        await navigator.clipboard.writeText(source.textContent)
      } catch {
        /* Show the text, so the visitor can copy the selection by hand. */
        getSelection().selectAllChildren(source)
        said = 'Selected'
      }
      button.textContent = said
      report.textContent = said
      clearTimeout(timer)
      timer = setTimeout(() => {
        button.textContent = label
        report.textContent = ''
      }, 1600)
    }
  })`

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
     The first campaign is kept for 30 days, so a later waitlist signup still counts for it. */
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
        /* Removing the frame unloads the tag without reloading the page. */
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
          : 'Payment confirmed. Go back to your assistant and ask it to send something to your Kindle.'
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

  /* On a phone the gallery is a row to swipe. The buttons and arrow keys move it one page. */
  const strip = $('#strip')
  const tiles = $$('li', strip)
  const [previous, next] = [$('#previous'), $('#next')]
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  /* The shadows stick out of the grid a little, so ask whether it scrolls at all. */
  const end = () =>
    getComputedStyle(strip).overflowX === 'auto' ? strip.scrollWidth - strip.clientWidth : 0
  /* Where each page sits when it is the first one in view. */
  const stops = () => tiles.map((tile) => Math.min(tile.offsetLeft - tiles[0].offsetLeft, end()))
  const now = () => {
    const places = stops().map((left) => Math.abs(left - strip.scrollLeft))
    return places.indexOf(Math.min(...places))
  }
  const turn = (step) => {
    const at = Math.max(0, Math.min(tiles.length - 1, now() + step))
    strip.scrollTo({ left: stops()[at], behavior: calm.matches ? 'auto' : 'smooth' })
  }
  /* aria-disabled keeps the focus on a button that has nowhere left to go. */
  const settle = () => {
    previous.setAttribute('aria-disabled', strip.scrollLeft < 2)
    next.setAttribute('aria-disabled', strip.scrollLeft > end() - 2)
    /* The grid does not scroll, so it needs no stop for the Tab key. */
    if (end() > 1) strip.tabIndex = 0
    else strip.removeAttribute('tabindex')
  }
  previous.onclick = () => turn(-1)
  next.onclick = () => turn(1)
  strip.onkeydown = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step || end() < 2) return
    event.preventDefault()
    turn(step)
  }
  strip.addEventListener('scroll', settle, { passive: true })
  new ResizeObserver(settle).observe(strip)

  ${copyScript}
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
})()
`

/** The loops on /install. Each one loads when it comes into view, and stays still if asked to. */
export const installScript = `
(() => {
  const $ = (s, root = document) => root.querySelector(s)
  const $$ = (s, root = document) => [...root.querySelectorAll(s)]
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  $$('.loop').forEach((box) => {
    const video = $('video', box)
    const button = $('button', box)
    let wanted = !calm
    let loading = null
    /* Safari only streams from hosts that serve parts of a file, and ours does not. Fetch it whole. */
    const load = () =>
      (loading ??= fetch(video.dataset.src)
        .then((response) => {
          if (!response.ok) throw new Error()
          return response.blob()
        })
        .then((file) => {
          video.src = URL.createObjectURL(file)
        }))
    const label = () => {
      button.textContent = video.paused ? 'Play' : 'Pause'
    }
    const play = () =>
      load()
        .then(() => video.play())
        .catch(() => {
          if (!video.src) loading = null
        })
    video.onplay = video.onpause = label
    button.hidden = false
    button.onclick = () => {
      wanted = video.paused
      if (wanted) play()
      else video.pause()
    }
    new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && wanted) play()
        else video.pause()
      },
      { threshold: 0.35 },
    ).observe(box)
  })
  ${copyScript}
})()
`
