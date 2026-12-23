// make -C test cdp SCRIPT=test/cdp/undo.js — Undo through the toast: right-click bulk → Mark all as read, then Undo.
// Expects fresh fixtures (make -C test up): bulk has 30 unread of 60.
const base = process.env.SANDBOX_URL ?? 'http://127.0.0.1:8098'
const unread = async () => (await (await fetch(`${base}/api/count?q=${encodeURIComponent('tag:bulk and tag:unread')}`)).json())['tag:bulk and tag:unread']
await go(`${base}/#q=tag%3Ainbox`)
log('bulk unread before:', await unread())
const r = await ev(`const a = [...$$('mail-sidebar')[0].shadowRoot.querySelectorAll('a')].find(a => a.textContent.trim().startsWith('bulk'))
  const r = a.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }`)
await click(r.x, r.y, 'right')
await sleep(500)
await ev(`[...$$('mail-sidebar')[0].shadowRoot.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim().startsWith('Mark all as read')).click()`)
await sleep(1500)
log('after Mark all as read:', await unread())
await shot('undo-toast')
await ev(`btn('mail-app', 'Undo').click()`)
await sleep(1500)
log('after Undo:', await unread(), '(30 expected: the ones that were unread, not all 60)')
