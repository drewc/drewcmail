/**
 * Drive the headless Chromium that `make -C test browser` starts (its DevTools port, CDP_PORT, 9333)
 * with a small script — clicks, keys, screenshots — for checking the UI in the sandbox.
 *
 *   bun test/cdp.ts <script.js>          (or: make -C test cdp SCRIPT=<script.js>)
 *
 * The script is the body of an async function, given:
 *   go(url)              navigate and reload — a URL that differs only in its #hash does not reload the page
 *   ev(js)               run js in the page (an async function body; `return` a JSON-able value); throws on errors.
 *                        Inside it: $(sel) / $$(sel) search through every shadow root, and
 *                        btn(host, text) finds a <button> by its text inside the shadow roots of <host> elements
 *   click(x, y, button?) a real mouse click ('left' | 'right') — e.g. at a rect ev() returned
 *   type(text)           insert text where the focus is;  press(key, modifiers?) a key (modifiers: 2 = Ctrl, 8 = Shift)
 *   shot(name)           a screenshot: $SHOTS/<name>.png (SHOTS defaults to .sandbox/shots)
 *   sleep(ms), send(method, params) (raw CDP), log(...) (console.log)
 * JavaScript dialogs (confirm/alert) are accepted and logged. The cache is off, so a rebuild is what loads.
 * See test/cdp/example.js.
 */
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const PORT = process.env.CDP_PORT ?? '9333'
const SHOTS = process.env.SHOTS ?? path.join(import.meta.dir, '..', '.sandbox', 'shots')
const file = process.argv[2]
if (!file) { console.error('usage: bun test/cdp.ts <script.js>'); process.exit(2) }

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`).catch(() => {
  console.error(`no browser on port ${PORT} — make -C test browser`); process.exit(1)
})).json() as { type: string; webSocketDebuggerUrl: string }[]
const ws = new WebSocket(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl)
await new Promise(r => { ws.onopen = r })

let seq = 0
const pending = new Map<number, (m: { result?: any; error?: any }) => void>()
ws.onmessage = e => {
  const m = JSON.parse(String(e.data))
  if (m.method === 'Page.javascriptDialogOpening') {
    console.log('dialog:', m.params.message)
    ws.send(JSON.stringify({ id: ++seq, method: 'Page.handleJavaScriptDialog', params: { accept: true } }))
  }
  pending.get(m.id)?.(m)
  pending.delete(m.id)
}
const send = (method: string, params: object = {}) =>
  new Promise<any>((resolve, reject) => {
    const id = ++seq
    pending.set(id, m => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })

const HELPERS = `const $$ = (sel, root = document) => { const out = [...root.querySelectorAll(sel)]
  for (const el of root.querySelectorAll('*')) if (el.shadowRoot) out.push(...$$(sel, el.shadowRoot)); return out }
const $ = sel => $$(sel)[0]
const btn = (host, text) => $$(host).flatMap(h => [...(h.shadowRoot ?? h).querySelectorAll('button')]).find(b => b.textContent.trim() === text);`

const ev = async (js: string) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${HELPERS} ${js} })()`, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const go = async (url: string) => { await send('Page.navigate', { url }); await sleep(300); await send('Page.reload', { ignoreCache: true }); await sleep(2500) }
const click = async (x: number, y: number, button: 'left' | 'right' = 'left') => {
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 })
}
const type = (text: string) => send('Input.insertText', { text })
const press = async (key: string, modifiers = 0) => {
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key
  const vk = key === 'Enter' ? 13 : key === 'Escape' ? 27 : key.toUpperCase().charCodeAt(0)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode: vk, ...(key.length === 1 && !modifiers ? { text: key } : {}) })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, modifiers })
}
const shot = async (name: string) => {
  mkdirSync(SHOTS, { recursive: true })
  const out = path.join(SHOTS, `${name}.png`)
  await Bun.write(out, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'))
  console.log('shot:', out)
}

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
await send('Network.setCacheDisabled', { cacheDisabled: true })
const body = await Bun.file(file).text()
try {
  await new Function('go', 'ev', 'click', 'type', 'press', 'shot', 'sleep', 'send', 'log', `return (async () => { ${body} })()`)(
    go, ev, click, type, press, shot, sleep, send, console.log)
} finally { ws.close() }
