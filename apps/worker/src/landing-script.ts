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

  /* Tabs for each assistant. */
  const tabs = $$('[role=tab]')
  const select = (tab) =>
    tabs.forEach((other) => {
      const chosen = other === tab
      other.setAttribute('aria-selected', String(chosen))
      other.tabIndex = chosen ? 0 : -1
      $('#' + other.getAttribute('aria-controls')).hidden = !chosen
    })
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

  /* The setup code for running it yourself. */
  const picker = $('#client')
  picker.onchange = () =>
    $$('[data-setup]').forEach((el) => (el.hidden = el.dataset.setup !== picker.value))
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
})()
`
