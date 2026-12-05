// @ts-check
/**
 * The local agentom server.
 *
 *   POST /hook          Claude Code hook input (from hook.mjs)
 *   GET  /api/agentom   tells the viewer it runs in live (or replay) mode
 *   GET  /api/stream    Server-Sent Events: every turn so far, then live ones
 *   POST /api/prompt    run `claude -p` from the viewer (only with --prompt)
 *   POST /api/prompt/stop   stop that run
 *   GET  /*             the built viewer (dist/)
 *
 * It listens on 127.0.0.1 only, and answers only requests addressed to
 * 127.0.0.1 or localhost (so a web page can't reach it by DNS rebinding).
 * Running a prompt also needs a token that only the viewer can read: other
 * sites can't read /api/agentom because it sends no CORS headers.
 */
import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { createRunner, MAX_PROMPT } from './prompt.mjs'
import { createTranslator } from './translate.mjs'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

/** Hook bodies are small; this only guards against something odd */
const MAX_BODY = 5 * 1024 * 1024

/**
 * @param {{
 *   port: number,
 *   distDir: string,
 *   onReady?: (url: string) => void,
 *   mode?: 'live' | 'replay',
 *   onFirstViewer?: () => void,
 *   prompt?: { cwd: string, allowEdits?: boolean, allowBash?: boolean, bin?: string },
 * }} opts
 * @returns {import('node:http').Server & { ingest: (input: any) => void }}
 */
export function startServer({ port, distDir, onReady, mode = 'live', onFirstViewer, prompt }) {
  const { translate } = createTranslator()
  /** @type {any[]} every message so far, replayed to each new viewer */
  const history = []
  /** @type {Set<import('node:http').ServerResponse>} */
  const clients = new Set()
  const root = resolve(distDir)
  let viewed = false
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`])

  const token = randomBytes(24).toString('hex')
  /** @type {import('./prompt.mjs').PromptState | null} the last prompt state, sent to each new viewer */
  let promptState = null
  const runner = prompt
    ? createRunner({
        ...prompt,
        onState: (s) => {
          promptState = s
          send({ kind: 'prompt', ...s })
        },
      })
    : null

  /** One hook input, from Claude Code or from a replayed transcript */
  const ingest = (/** @type {any} */ input) => {
    for (const msg of translate(input)) broadcast(msg)
  }

  /** @param {any} msg */
  const broadcast = (msg) => {
    history.push(msg)
    send(msg)
  }

  /** To every viewer now, without keeping it in the history @param {any} msg */
  const send = (msg) => {
    const line = `data: ${JSON.stringify(msg)}\n\n`
    for (const res of clients) res.write(line)
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')

    if (!hosts.has(req.headers.host ?? '')) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('agentom only answers on 127.0.0.1 or localhost.')
      return
    }

    if (req.method === 'POST' && url.pathname === '/hook') {
      let size = 0
      /** @type {Buffer[]} */
      const chunks = []
      req.on('data', (c) => {
        size += c.length
        if (size > MAX_BODY) req.destroy()
        else chunks.push(c)
      })
      req.on('end', () => {
        try {
          ingest(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          // a malformed body is dropped
        }
        res.writeHead(204).end()
      })
      return
    }

    if (url.pathname === '/api/agentom') {
      const info = runner
        ? { enabled: true, token, allowEdits: !!prompt?.allowEdits, allowBash: !!prompt?.allowBash }
        : { enabled: false }
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ live: true, mode, prompt: info }))
      return
    }

    if (req.method === 'POST' && (url.pathname === '/api/prompt' || url.pathname === '/api/prompt/stop')) {
      const json = (/** @type {number} */ status, /** @type {any} */ body) =>
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
      if (!runner) return json(404, { error: 'Start agentom with --prompt to send prompts from the viewer.' })
      if (req.headers['x-agentom-token'] !== token) return json(403, { error: 'Bad token. Reload the page.' })
      if (url.pathname === '/api/prompt/stop') return json(runner.stop() ? 202 : 409, {})
      if (!String(req.headers['content-type']).startsWith('application/json')) return json(415, { error: 'JSON only.' })

      let size = 0
      /** @type {Buffer[]} */
      const chunks = []
      req.on('data', (c) => {
        size += c.length
        if (size > MAX_PROMPT * 4) req.destroy()
        else chunks.push(c)
      })
      req.on('end', () => {
        /** @type {any} */
        let body
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          return json(400, { error: 'Bad JSON.' })
        }
        const text = typeof body?.prompt === 'string' ? body.prompt.trim() : ''
        if (!text) return json(400, { error: 'Empty prompt.' })
        if (text.length > MAX_PROMPT) return json(413, { error: `Prompts are limited to ${MAX_PROMPT} characters.` })
        // only a session id (uuid-like), never something claude could read as a flag
        const resume = typeof body.sessionId === 'string' && /^[0-9a-f][0-9a-f-]{7,63}$/i.test(body.sessionId) ? body.sessionId : undefined
        if (!runner.run(text, { followUp: body.followUp === true, resume })) return json(409, { error: 'Claude is still working on the last prompt.' })
        json(202, {})
      })
      return
    }

    if (url.pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })
      res.write(`data: ${JSON.stringify({ kind: 'reset' })}\n\n`)
      for (const msg of history) res.write(`data: ${JSON.stringify(msg)}\n\n`)
      if (promptState) res.write(`data: ${JSON.stringify({ kind: 'prompt', ...promptState })}\n\n`)
      clients.add(res)
      if (!viewed) {
        viewed = true
        onFirstViewer?.()
      }
      const ping = setInterval(() => res.write(': ping\n\n'), 15000)
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(res)
      })
      return
    }

    serveStatic(root, url.pathname, res)
  })

  server.listen(port, '127.0.0.1', () => onReady?.(`http://127.0.0.1:${port}`))
  return Object.assign(server, { ingest })
}

/**
 * @param {string} root @param {string} pathname
 * @param {import('node:http').ServerResponse} res
 */
function serveStatic(root, pathname, res) {
  const safe = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '')
  let file = join(root, safe)
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
    file = join(root, 'index.html')
  }
  if (!existsSync(file)) {
    res.writeHead(500, { 'Content-Type': 'text/plain' }).end('The viewer is not built. Run `npm run build` first.')
    return
  }
  res.writeHead(200, { 'Content-Type': MIME[/** @type {keyof typeof MIME} */ (extname(file))] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
}
