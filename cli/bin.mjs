#!/usr/bin/env node
// @ts-check
/**
 * agentom: watch your Claude Code agents as a live 3D atom.
 *
 *   agentom              start the viewer on http://127.0.0.1:4317
 *   agentom --prompt     ...and let the viewer send prompts to Claude Code (read-only tools)
 *     --allow-edits      ...that may also edit files
 *     --allow-bash       ...that may also run shell commands
 *   agentom init         add agentom's hooks to ~/.claude/settings.json
 *   agentom init --project   ...to ./.claude/settings.json instead
 *   agentom uninstall    take the hooks out again
 *   agentom replay [id|file] [--speed 8]   replay a past session (newest by default)
 *   agentom sessions     list recent sessions of this project
 *   agentom export [id|file] [-o out.json] [--speed 8]   save a session as a recording to share
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from './server.mjs'
import { writeFileSync } from 'node:fs'
import { exportRecording } from './export.mjs'
import { install, uninstall } from './settings.mjs'
import { findSession, firstPrompt, listSessions, readTranscript, replayDelays } from './transcript.mjs'

const args = process.argv.slice(2)
/** @param {string} name */
const option = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const optionValues = new Set(['--speed', '-o'].map(option).filter(Boolean))
const positional = args.filter((a) => !a.startsWith('-') && !optionValues.has(a))
const command = positional[0] ?? 'start'
const project = args.includes('--project')
const noOpen = args.includes('--no-open')
const allowEdits = args.includes('--allow-edits')
const allowBash = args.includes('--allow-bash')
// either --allow flag turns prompting on too
const promptOn = args.includes('--prompt') || allowEdits || allowBash
const port = Number(process.env.AGENTOM_PORT) || 4317

if (command === 'init') {
  const file = install({ project })
  console.log(`agentom hooks added to ${file}`)
  console.log('Restart Claude Code, then run `npx agentom-3d` to open the viewer.')
} else if (command === 'uninstall') {
  const file = uninstall({ project })
  console.log(`agentom hooks removed from ${file}`)
} else if (command === 'sessions') {
  const sessions = listSessions({ limit: 15 })
  if (sessions.length === 0) console.log('No Claude Code sessions found in ~/.claude/projects.')
  for (const s of sessions) {
    const when = s.modified.toLocaleString()
    console.log(`${s.id.slice(0, 8)}  ${when}  ${firstPrompt(s.file).slice(0, 60)}`)
  }
  if (sessions.length) console.log('\nReplay one with: agentom replay <id>')
} else if (command === 'export') {
  const file = findSession(positional[1])
  if (!file) {
    console.error(positional[1] ? `No session matches "${positional[1]}". Try \`agentom sessions\`.` : 'No Claude Code sessions found.')
    process.exit(1)
  }
  const recording = exportRecording(readTranscript(file), { speed: Number(option('--speed')) || 8 })
  const json = JSON.stringify(recording)
  const out = option('-o')
  if (out) {
    writeFileSync(out, json)
    console.error(`Saved ${recording.messages.length} messages (${Math.round(recording.duration / 1000)}s) to ${out}.`)
    console.error('It keeps your prompts and Claude\'s replies. Read it before you publish it.')
  } else process.stdout.write(json)
} else if (command === 'start' || command === 'replay') {
  const replay = command === 'replay'
  /** @type {any[]} */
  let inputs = []
  if (replay) {
    const file = findSession(positional[1])
    if (!file) {
      console.error(positional[1] ? `No session matches "${positional[1]}". Try \`agentom sessions\`.` : 'No Claude Code sessions found.')
      process.exit(1)
    }
    inputs = readTranscript(file)
    console.log(`Replaying ${file}`)
  }

  const speed = Number(option('--speed')) || 8
  const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')
  const server = startServer({
    port,
    distDir,
    mode: replay ? 'replay' : 'live',
    prompt: promptOn && !replay ? { cwd: process.cwd(), allowEdits, allowBash } : undefined,
    // A replay waits for the viewer, so it plays from the start on screen
    onFirstViewer: replay ? () => play(server.ingest, inputs, speed) : undefined,
    onReady: (url) => {
      if (replay) console.log(`Open ${url} to watch the replay (${speed}x). Live sessions still show up too.`)
      else {
        console.log(`agentom is watching. Open ${url}`)
        console.log('Use Claude Code as usual; each prompt becomes an atom.')
        if (promptOn) {
          const can = ['read', allowEdits && 'edit files', allowBash && 'run commands'].filter(Boolean).join(', ')
          console.log(`Prompts from the viewer run \`claude -p\` in ${process.cwd()} (Claude may: ${can}).`)
        }
      }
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
  console.log(
    'Usage: agentom [init [--project] | uninstall [--project] | sessions | replay [id] [--speed 8] | export [id] [-o file]] [--prompt [--allow-edits] [--allow-bash]] [--no-open]',
  )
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

/**
 * Feed a transcript's hook inputs at a sped-up pace.
 * @param {(input: any) => void} ingest @param {any[]} inputs @param {number} speed
 */
async function play(ingest, inputs, speed) {
  const delays = replayDelays(inputs, { speed })
  // a moment for the viewer to settle before the first atom appears
  await new Promise((r) => setTimeout(r, 800))
  for (let i = 0; i < inputs.length; i++) {
    if (delays[i] > 0) await new Promise((r) => setTimeout(r, delays[i]))
    // original times are kept, so the result card shows how long it really took
    ingest(inputs[i])
  }
  console.log('Replay finished.')
}
