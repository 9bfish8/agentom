// @ts-check
/**
 * The local agentom server.
 *
 *   POST /hook          Claude Code hook input (from hook.mjs)
 *   GET  /api/agentom   tells the viewer it runs in live mode
 *   GET  /api/stream    Server-Sent Events: every turn so far, then live ones
 *   GET  /*             the built viewer (dist/)
 *
 * It listens on 127.0.0.1 only. Nothing leaves the machine.
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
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
 * @param {{ port: number, distDir: string, onReady?: (url: string) => void }} opts
 */
export function startServer({ port, distDir, onReady }) {
  const { translate } = createTranslator()
  /** @type {any[]} every message so far, replayed to each new viewer */
  const history = []
  /** @type {Set<import('node:http').ServerResponse>} */
  const clients = new Set()
  const root = resolve(distDir)

  /** @param {any} msg */
  const broadcast = (msg) => {
    history.push(msg)
    const line = `data: ${JSON.stringify(msg)}\n\n`
    for (const res of clients) res.write(line)
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')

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
          for (const msg of translate(JSON.parse(Buffer.concat(chunks).toString('utf8')))) broadcast(msg)
        } catch {
          // a malformed body is dropped
        }
        res.writeHead(204).end()
      })
      return
    }

    if (url.pathname === '/api/agentom') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ live: true }))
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
      clients.add(res)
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
  return server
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
