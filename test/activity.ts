/**
 * What a drewcmail server is doing (GET /api/activity), for `make dev-activity` / `make dev-wait-idle`.
 *
 *   bun test/activity.ts [base-url]            print it: running/waiting jobs, the last sync
 *   bun test/activity.ts [base-url] --wait     wait (checking every 30 s) until no lieer push or pull runs —
 *                                              the dev server restarts on a change under server/, and a
 *                                              restart throws away a running push or pull
 */
type Activity = { what: string; detail?: string; waiting?: boolean; since: string }
const args = process.argv.slice(2)
const base = args.find(a => !a.startsWith('--')) ?? 'http://127.0.0.1:8026'
const wait = args.includes('--wait')

async function get() {
  const res = await fetch(`${base}/api/activity`).catch(() => null)
  if (!res?.ok) { console.error(`no drewcmail server on ${base}`); process.exit(1) }
  return res.json() as Promise<{ activity: Activity[]; sync: { last?: string; ok?: boolean; error?: string } }>
}
const lieer = (a: Activity) => !a.waiting && /^Gmail (push|pull)/.test(a.what)

if (!wait) {
  const { activity, sync } = await get()
  for (const a of activity) console.log(`${a.waiting ? 'waiting' : 'running'}  ${a.what}${a.detail ? ` — ${a.detail}` : ''}`)
  if (!activity.length) console.log('idle')
  console.log(`last sync ${sync.last ?? 'never'}${sync.ok === false ? ` — failed: ${sync.error}` : ''}`)
} else {
  for (;;) {
    const busy = (await get()).activity.filter(lieer)
    if (!busy.length) break
    console.log(`${new Date().toLocaleTimeString()}  ${busy.map(a => `${a.what}${a.detail ? ` — ${a.detail}` : ''}`).join('; ')}`)
    await new Promise(r => setTimeout(r, 30_000))
  }
  console.log('no lieer push or pull running')
}
