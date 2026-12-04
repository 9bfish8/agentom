#!/usr/bin/env node
// @ts-check
/**
 * agentom: watch your Claude Code agents as a live 3D atom.
 *
 *   agentom              start the viewer on http://127.0.0.1:4317
 *   agentom init         add agentom's hooks to ~/.claude/settings.json
 *   agentom init --project   ...to ./.claude/settings.json instead
 *   agentom uninstall    take the hooks out again
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './server.mjs'
import { install, uninstall } from './settings.mjs'

const args = process.argv.slice(2)
const command = args.find((a) => !a.startsWith('-')) ?? 'start'
const project = args.includes('--project')
const noOpen = args.includes('--no-open')
const port = Number(process.env.AGENTOM_PORT) || 4317

if (command === 'init') {
  const file = install({ project })
  console.log(`agentom hooks added to ${file}`)
  console.log('Restart Claude Code, then run `npx agentom` to open the viewer.')
} else if (command === 'uninstall') {
  const file = uninstall({ project })
  console.log(`agentom hooks removed from ${file}`)
} else if (command === 'start') {
  const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  const server = startServer({
    port,
    distDir,
    onReady: (url) => {
      console.log(`agentom is watching. Open ${url}`)
      console.log('Use Claude Code as usual; each prompt becomes an atom.')
      if (!noOpen) openBrowser(url)
    },
  })
  server.on('error', (err) => {
    console.error(
      /** @type {NodeJS.ErrnoException} */ (err).code === 'EADDRINUSE'
        ? `Port ${port} is busy. Is agentom already running? Set AGENTOM_PORT to use another port (and in Claude Code's environment too).`
        : String(err),
    )
    process.exit(1)
  })
} else {
  console.log('Usage: agentom [init [--project] | uninstall [--project]] [--no-open]')
  process.exit(command === 'help' ? 0 : 1)
}

/** @param {string} url */
function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
  try {
    spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
  } catch {
    // no browser to open; the URL is printed above
  }
}
