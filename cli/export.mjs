// @ts-check
/**
 * Turn a Claude Code session into a recording the viewer can play without a
 * server, such as the demo on GitHub Pages:
 *
 *   { agentom: 1, title, duration, messages: [{ at, msg }] }
 *
 * `at` is when to show the message, in ms from the start of playback, already
 * sped up. `msg` is the same stream message the live server sends.
 *
 * A recording is meant to be shared, so it keeps only what the atom needs:
 * tool outputs are dropped, and tool inputs keep only the fields that name a
 * file, a command, a query or a URL. Prompts and Claude's replies stay, so
 * read the file before you publish it.
 */
import { replayDelays } from './transcript.mjs'
import { createTranslator } from './translate.mjs'

/** Input fields the viewer uses to label a call */
const KEEP_INPUT = ['file_path', 'notebook_path', 'path', 'command', 'pattern', 'url', 'query', 'subagent_type', 'description']
const FIELD_LIMIT = 300

/** @param {unknown} input */
function slimInput(input) {
  if (!input || typeof input !== 'object') return null
  /** @type {Record<string, string>} */
  const out = {}
  for (const key of KEEP_INPUT) {
    const value = /** @type {Record<string, unknown>} */ (input)[key]
    if (typeof value === 'string') out[key] = value.length > FIELD_LIMIT ? `${value.slice(0, FIELD_LIMIT)}…` : value
  }
  return out
}

/** @param {any} msg */
function slim(msg) {
  if (msg.kind !== 'event') return msg
  const ev = msg.event
  if (ev.type === 'tool.called') return { ...msg, event: { ...ev, input: slimInput(ev.input) } }
  if (ev.type === 'tool.result') return { ...msg, event: { ...ev, output: null } }
  return msg
}

/**
 * @param {any[]} inputs  hook inputs, as readTranscript returns them
 * @param {{ speed?: number, title?: string }} [opts]
 */
export function exportRecording(inputs, { speed = 8, title = '' } = {}) {
  const { translate } = createTranslator()
  const delays = replayDelays(inputs, { speed })
  /** @type {{ at: number, msg: any }[]} */
  const messages = []
  let at = 0
  inputs.forEach((input, i) => {
    at += delays[i]
    for (const msg of translate(input)) messages.push({ at: Math.round(at), msg: slim(msg) })
  })
  const firstOpen = messages.find((m) => m.msg.kind === 'open')
  return {
    agentom: 1,
    title: title || firstOpen?.msg.title || 'Claude Code session',
    duration: Math.round(at),
    messages,
  }
}
