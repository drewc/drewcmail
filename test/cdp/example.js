// make -C test cdp SCRIPT=test/cdp/example.js — the inbox, a right-click menu, an invitation, screenshots in .sandbox/shots
const base = process.env.SANDBOX_URL ?? 'http://127.0.0.1:8098'
await go(`${base}/#q=tag%3Ainbox`)
await shot('inbox')

// right-click the first conversation: its menu
const r = await ev(`const r = $$('mail-thread-list')[0].shadowRoot.querySelector('li').getBoundingClientRect(); return { x: r.x + 80, y: r.y + 15 }`)
await click(r.x, r.y, 'right')
await sleep(800)
log('menu:', await ev(`return $$('mail-thread-list')[0].shadowRoot.querySelectorAll('[role=menuitem]').length`), 'items')
await shot('menu')
await press('Escape')

// the Outlook-style invitation
await go(`${base}/#q=${encodeURIComponent('subject:"Introductory meeting"')}`)
await ev(`$$('mail-thread-list')[0].shadowRoot.querySelector('li').click()`)
await sleep(1500)
log('invite card:', await ev(`return !!$('mail-invite')?.shadowRoot?.querySelector('section')`))
await shot('invite')
