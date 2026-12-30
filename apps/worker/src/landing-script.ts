// Runs in the browser. Avoid backslashes and template literals here: this is a string in a string.
export const clientScript = `
(() => {
  const $ = (s, root = document) => root.querySelector(s)
  const $$ = (s, root = document) => [...root.querySelectorAll(s)]
  const data = JSON.parse($('#page-data').textContent)

  /* Campaign attribution. Records only the parameters named here, and only when one is present. */
  const query = new URLSearchParams(location.search)
  const visit = {}
  for (const name of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'ref']) {
    const value = query.get(name)
    if (value) visit[name] = value.slice(0, 256)
  }
  if (Object.keys(visit).length) {
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(visit),
      keepalive: true,
    }).catch(() => {})
  }
  $('#paid').hidden = query.get('checkout') !== 'success'

  /* Specimen reader. Long chapters flow into CSS columns, one column per Kindle page. */
  const screen = $('.screen')
  const chapters = $$('.book')
  let chapter = 0
  let leaf = 0
  const pitch = () => {
    const style = getComputedStyle(chapters[chapter])
    return chapters[chapter].clientWidth + (parseFloat(style.columnGap) || 0)
  }
  const leaves = () =>
    chapter === 0 ? 1 : Math.max(1, Math.round(chapters[chapter].scrollWidth / pitch() + 0.1))
  const leafOf = (el) =>
    Math.max(0, Math.floor((el.getBoundingClientRect().left - chapters[chapter].getBoundingClientRect().left + 2) / pitch()))
  function show(nextChapter, nextLeaf, target) {
    chapters.forEach((el, i) => (el.hidden = i !== nextChapter))
    chapter = nextChapter
    screen.classList.toggle('cover-open', chapter === 0)
    const total = leaves()
    leaf = target ? leafOf(target) : nextLeaf < 0 ? total - 1 : Math.min(nextLeaf, total - 1)
    chapters[chapter].style.transform = 'translateX(' + -leaf * pitch() + 'px)'
    $('#folio-title').textContent = chapters[chapter].dataset.title
    $('#folio-page').textContent = 'Page ' + (leaf + 1) + ' of ' + total
    const figure = $('.figure-block', chapters[chapter])
    const name =
      ['cover', 'nav'][chapter] || (figure && leafOf(figure) === leaf ? 'figure' : 'article')
    $$('.reader-tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.open === name)))
    $('.turn.back').disabled = chapter === 0
    $('.turn.next').disabled = chapter === chapters.length - 1 && leaf === total - 1
  }
  function turn(...args) {
    screen.classList.remove('refresh')
    void screen.offsetWidth
    screen.classList.add('refresh')
    show(...args)
  }
  const forward = () => {
    if (leaf < leaves() - 1) turn(chapter, leaf + 1)
    else if (chapter < chapters.length - 1) turn(chapter + 1, 0)
  }
  const back = () => {
    if (leaf > 0) turn(chapter, leaf - 1)
    else if (chapter > 0) turn(chapter - 1, -1)
  }
  $('.turn.next').onclick = forward
  $('.turn.back').onclick = back
  $('.reader').addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') forward()
    else if (event.key === 'ArrowLeft') back()
  })
  const chapterOf = (id) => chapters.findIndex((el) => el.id === id)
  $$('.reader-tabs button').forEach((button) => {
    button.onclick = () => {
      const name = button.dataset.open
      if (name === 'figure') {
        const figure = $('.book .figure-block')
        turn(chapters.indexOf(figure.closest('.book')), 0, figure)
      } else turn(chapterOf(name === 'article' ? 'book-article-01' : 'book-' + name), 0)
    }
  })
  screen.addEventListener('click', (event) => {
    const link = event.target.closest('.book a')
    if (!link) {
      const box = screen.getBoundingClientRect()
      const side = (event.clientX - box.left) / box.width
      if (event.detail && side > 0.6) forward()
      else if (event.detail && side < 0.4) back()
      return
    }
    event.preventDefault()
    const target = document.getElementById(link.getAttribute('href').slice(1))
    if (target) turn(chapters.indexOf(target.closest('.book')), 0, target)
  })
  addEventListener('resize', () => show(chapter, leaf))
  show(0, 0)

  /* Copy buttons read the element named in data-copy. */
  $$('[data-copy]').forEach((button) => {
    const label = button.textContent
    button.onclick = async () => {
      const source = document.getElementById(button.dataset.copy)
      try {
        await navigator.clipboard.writeText(source.textContent)
        button.textContent = 'Copied'
      } catch {
        getSelection().selectAllChildren(source)
        button.textContent = 'Selected'
      }
      setTimeout(() => (button.textContent = label), 1600)
    }
  })

  /* Client configuration tabs. */
  const setups = { hosted: data.hosted, self: data.self }
  const where = {
    claude_code: 'Run in your terminal',
    claude_desktop: 'claude_desktop_config.json',
    cursor: '~/.cursor/mcp.json',
    codex: '~/.codex/config.toml',
  }
  const chosen = { host: 'hosted', client: 'claude_code' }
  function renderSetup() {
    for (const kind of ['host', 'client'])
      $$('[data-' + kind + ']').forEach((tab) => {
        const on = tab.dataset[kind] === chosen[kind]
        tab.setAttribute('aria-selected', String(on))
        tab.tabIndex = on ? 0 : -1
        if (on && kind === 'client') $('#setup').setAttribute('aria-labelledby', tab.id)
      })
    $('#where').textContent = where[chosen.client]
    $('#config').textContent = setups[chosen.host][chosen.client]
    $('#hosted-note').hidden = chosen.host !== 'hosted'
    $('#self-note').hidden = chosen.host !== 'self'
  }
  $$('[role=tablist]').forEach((list) => {
    const tabs = $$('[role=tab]', list)
    const select = (tab) => {
      Object.assign(chosen, tab.dataset)
      renderSetup()
    }
    tabs.forEach((tab, i) => {
      tab.onclick = () => select(tab)
      tab.onkeydown = (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
        if (!step) return
        event.preventDefault()
        const next = tabs[(i + step + tabs.length) % tabs.length]
        next.focus()
        select(next)
      }
    })
  })
  $$('[data-show]').forEach((link) => {
    link.addEventListener('click', () => {
      chosen.host = link.dataset.show
      renderSetup()
    })
  })
  renderSetup()

  const teller = (el) => (text, error) => {
    el.textContent = text
    el.classList.toggle('error', !!error)
  }

  /* Waitlist, while billing is closed. */
  const waitlist = $('#waitlist')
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
          body: JSON.stringify({ email: waitlist.elements.email.value.trim() }),
        })
        if (response.status === 400) tell('Enter a valid email address.', true)
        else if (response.status === 429) tell((await response.json()).error, true)
        else if (!response.ok) throw new Error()
        else {
          waitlist.reset()
          tell('You are on the list.')
        }
      } catch {
        tell('That did not go through. Check your connection and try again.', true)
      } finally {
        submit.disabled = false
      }
    }

  /* Checkout for the key on this page. The tab opens at once, so popup blockers allow it. */
  let apiKey = ''
  $('#subscribe').onclick = async () => {
    const tell = teller($('#checkout-status'))
    const tab = window.open('', '_blank')
    if (tab) tab.opener = null
    tell('Opening checkout.')
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey },
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      if (tab) tab.location = result.url
      else location.assign(result.url)
      tell('Checkout is open in a new tab. Keep this page until you have saved your key.')
    } catch {
      if (tab) tab.close()
      tell('Checkout did not open. Try again in a minute.', true)
    }
  }

  /* API key form. */
  const form = $('#key-form')
  const say = teller($('#key-status'))
  form.onsubmit = async (event) => {
    event.preventDefault()
    const submit = $('button', form)
    submit.disabled = true
    say('Creating your key.')
    try {
      const response = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kindle_email: form.elements.kindle_email.value.trim(),
          mode: form.elements.preview && form.elements.preview.checked ? 'test' : 'live',
        }),
      })
      if (response.status === 400) {
        say('Enter a valid email address. Your Send-to-Kindle address ends in @kindle.com, and step 2 below shows where to find it.', true)
        return
      }
      if (response.status === 429) {
        say((await response.json()).error, true)
        return
      }
      if (!response.ok) throw new Error()
      const key = await response.json()
      apiKey = key.api_key
      setups.hosted = key.setup
      chosen.host = 'hosted'
      renderSetup()
      $('#api-key').textContent = key.api_key
      $('#issued').hidden = false
      const live = key.mode === 'live'
      $('#issued-checkout').hidden = !live
      $('#issued-preview').hidden = live
      $('#sender').textContent = key.sender
      say('Key created. The setup snippets now include it. This page shows the key once, so copy it before you leave.' + (key.note ? ' ' + key.note : ''))
    } catch {
      say('The key was not created. Check your connection and try again.', true)
    } finally {
      submit.disabled = false
    }
  }
})()
`
