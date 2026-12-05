import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildArgs, createRunner } from './prompt.mjs'
import { startServer } from './server.mjs'

test('read-only by default', () => {
  const args = buildArgs()
  const tools = args[args.indexOf('--allowedTools') + 1].split(',')
  assert.ok(tools.includes('Read'))
  assert.ok(!tools.includes('Edit'))
  assert.ok(!tools.includes('Bash'))
  assert.ok(!args.includes('--permission-mode'))
  assert.deepEqual(args[args.indexOf('--disallowedTools') + 1].split(','), ['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash'])
  assert.ok(!args.includes('--resume'))
  assert.equal(args[0], '-p')
})

test('edits and bash are opt-in, follow-ups resume', () => {
  const args = buildArgs({ allowEdits: true, allowBash: true, resume: 'abc' })
  const tools = args[args.indexOf('--allowedTools') + 1].split(',')
  assert.ok(tools.includes('Edit') && tools.includes('Write') && tools.includes('Bash'))
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits')
  assert.ok(!args.includes('--disallowedTools'))
  assert.equal(args[args.indexOf('--resume') + 1], 'abc')
})

/** A stand-in for `claude` that logs its arguments and prints a result */
function fakeClaude(dir, { fail = false } = {}) {
  const bin = join(dir, 'claude')
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const stdin = require('fs').readFileSync(0, 'utf8')
require('fs').appendFileSync(${JSON.stringify(join(dir, 'calls.log'))}, JSON.stringify([...process.argv.slice(2), 'stdin:' + stdin]) + '\\n')
console.log(JSON.stringify({ type: 'result', is_error: ${fail}, result: ${fail ? '"boom"' : '"ok"'}, session_id: 'sess-1' }))
process.exit(${fail ? 1 : 0})
`,
  )
  chmodSync(bin, 0o755)
  return bin
}

const calls = (dir) =>
  readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))

/** @returns {Promise<any[]>} states until done or error */
const runOnce = (runner, prompt, opts, states) =>
  new Promise((resolve) => {
    const before = states.length
    const wait = setInterval(() => {
      const last = states.at(-1)
      if (states.length > before && last.state !== 'running') {
        clearInterval(wait)
        resolve(states.slice(before))
      }
    }, 10)
    assert.equal(runner.run(prompt, opts), true)
  })

test('runner keeps the session for follow-ups and runs one at a time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentom-'))
  const states = []
  const runner = createRunner({ cwd: dir, bin: fakeClaude(dir), onState: (s) => states.push(s) })

  const first = runOnce(runner, '--dangerously-skip-permissions', {}, states)
  assert.equal(runner.run('again'), false, 'a second prompt waits for the first')
  assert.deepEqual(await first, [{ state: 'running' }, { state: 'done' }])
  assert.equal(runner.sessionId, 'sess-1')

  await runOnce(runner, 'two', { followUp: true }, states)
  await runOnce(runner, 'three', { followUp: false }, states)
  const [a, b, c] = calls(dir)
  assert.ok(!a.includes('--resume'))
  assert.ok(!a.includes('--dangerously-skip-permissions'), 'the prompt is never an argument')
  assert.equal(a.at(-1), 'stdin:--dangerously-skip-permissions')
  assert.equal(b[b.indexOf('--resume') + 1], 'sess-1')
  assert.ok(!c.includes('--resume'))
})

test('runner reports errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentom-'))
  const states = []
  const failing = createRunner({ cwd: dir, bin: fakeClaude(dir, { fail: true }), onState: (s) => states.push(s) })
  assert.deepEqual((await runOnce(failing, 'x', {}, states)).at(-1), { state: 'error', error: 'boom' })

  const missing = createRunner({ cwd: dir, bin: join(dir, 'nope'), onState: (s) => states.push(s) })
  assert.match((await runOnce(missing, 'x', {}, states)).at(-1).error, /not found/)
})

test('server guards the prompt endpoint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentom-'))
  const port = 43000 + Math.floor(Math.random() * 1000)
  const server = startServer({ port, distDir: dir, prompt: { cwd: dir, bin: fakeClaude(dir) } })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${port}`
  try {
    const info = await (await fetch(`${base}/api/agentom`)).json()
    assert.equal(info.prompt.enabled, true)
    assert.equal(info.prompt.allowEdits, false)

    const post = (headers, body = { prompt: 'hi' }) =>
      fetch(`${base}/api/prompt`, { method: 'POST', headers, body: JSON.stringify(body) })
    assert.equal((await post({ 'Content-Type': 'application/json' })).status, 403, 'no token')
    assert.equal((await post({ 'Content-Type': 'text/plain', 'X-Agentom-Token': info.prompt.token })).status, 415)
    assert.equal(
      (await post({ 'Content-Type': 'application/json', 'X-Agentom-Token': info.prompt.token }, { prompt: ' ' })).status,
      400,
    )
    assert.equal((await post({ 'Content-Type': 'application/json', 'X-Agentom-Token': info.prompt.token })).status, 202)

    // a page on another host name (DNS rebinding) is refused outright
    const { request } = await import('node:http')
    const status = await new Promise((resolve) =>
      request({ port, host: '127.0.0.1', path: '/api/agentom', headers: { Host: `evil.example:${port}` } }, (res) =>
        resolve(res.statusCode),
      ).end(),
    )
    assert.equal(status, 403)
  } finally {
    server.close()
  }
})

test('without --prompt the endpoint is off', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentom-'))
  const port = 44000 + Math.floor(Math.random() * 1000)
  const server = startServer({ port, distDir: dir })
  await new Promise((r) => server.once('listening', r))
  try {
    const info = await (await fetch(`http://127.0.0.1:${port}/api/agentom`)).json()
    assert.deepEqual(info.prompt, { enabled: false })
    const res = await fetch(`http://127.0.0.1:${port}/api/prompt`, { method: 'POST', body: '{}' })
    assert.equal(res.status, 404)
  } finally {
    server.close()
  }
})
