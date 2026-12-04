#!/usr/bin/env node
// @ts-check
/**
 * Claude Code runs this on every hook event (in the background).
 * It forwards the hook input to the local agentom server and exits.
 *
 * It never fails loudly: if agentom is not running, the event is dropped
 * and Claude Code carries on as if nothing happened.
 */
const port = Number(process.env.AGENTOM_PORT) || 4317
const ts = Date.now()

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => (raw += chunk))
process.stdin.on('end', async () => {
  try {
    const input = JSON.parse(raw)
    input.ts = ts
    await fetch(`http://127.0.0.1:${port}/hook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(1500),
    })
  } catch {
    // agentom is not running, or the input was not JSON. Nothing to do.
  }
  process.exit(0)
})
