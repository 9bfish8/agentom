import type { AgentEvent } from '../entities/event'

/**
 * Live mode: the viewer is served by `npx agentom`, which turns Claude Code
 * hook events into turns and streams them over Server-Sent Events.
 *
 * The demo site has no such server, so detection simply fails there and the
 * app stays in mock mode.
 */
export type LiveMessage =
  | { kind: 'reset' }
  | {
      kind: 'open'
      runId: string
      sessionId: string
      parentRunId: string | null
      title: string
      createdAt: number
    }
  | { kind: 'event'; runId: string; event: AgentEvent }
  | { kind: 'done'; runId: string }
  | { kind: 'prompt'; state: PromptRunState; error?: string }

/** A prompt sent from the viewer (`npx agentom-3d --prompt`) */
export type PromptRunState = 'running' | 'done' | 'error'

/** What the server lets the viewer do. Only `--prompt` turns it on. */
export interface PromptConfig {
  token: string
  allowEdits: boolean
  allowBash: boolean
}

export interface LiveInfo {
  mode: LiveMode
  prompt: PromptConfig | null
}

/** live: `npx agentom` · replay: `agentom replay` · sample: a bundled recording, no server */
export type LiveMode = 'live' | 'replay' | 'sample'

/** `live` for `npx agentom`, `replay` for `npx agentom replay`, null on the demo site */
export async function detectLive(): Promise<LiveInfo | null> {
  try {
    const res = await fetch('/api/agentom', { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as {
      live?: unknown
      mode?: unknown
      prompt?: { enabled?: unknown; token?: unknown; allowEdits?: unknown; allowBash?: unknown }
    }
    if (data.live !== true) return null
    const p = data.prompt
    return {
      mode: data.mode === 'replay' ? 'replay' : 'live',
      prompt:
        p?.enabled === true && typeof p.token === 'string'
          ? { token: p.token, allowEdits: p.allowEdits === true, allowBash: p.allowBash === true }
          : null,
    }
  } catch {
    return null
  }
}

/**
 * Ask the agentom server to run `claude -p`. The turn then arrives like any
 * other, through Claude Code's hooks. Returns an error message, or null.
 */
export async function sendPrompt(
  config: PromptConfig,
  prompt: string,
  followUp: boolean,
  sessionId?: string,
): Promise<string | null> {
  try {
    const res = await fetch('/api/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agentom-Token': config.token },
      body: JSON.stringify({ prompt, followUp, sessionId }),
    })
    if (res.ok) return null
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    return data.error ?? `HTTP ${res.status}`
  } catch (e) {
    return String(e)
  }
}

export async function stopPrompt(config: PromptConfig): Promise<void> {
  await fetch('/api/prompt/stop', { method: 'POST', headers: { 'X-Agentom-Token': config.token } }).catch(() => {})
}

/** Returns a function that closes the stream. EventSource reconnects on its own. */
export function connectLive(
  onMessage: (msg: LiveMessage) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  const source = new EventSource('/api/stream')
  source.onopen = () => onStatus(true)
  source.onerror = () => onStatus(false)
  source.onmessage = (e) => {
    try {
      onMessage(JSON.parse(e.data as string) as LiveMessage)
    } catch {
      // a broken line is skipped
    }
  }
  return () => source.close()
}

/**
 * A recorded session (`agentom export`), played in the browser with no server.
 * The demo on GitHub Pages ships one as `demo-session.json`.
 */
export interface Recording {
  agentom: 1
  title: string
  /** ms */
  duration: number
  messages: { at: number; msg: LiveMessage }[]
}

export async function loadRecording(url: string): Promise<Recording | null> {
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as Partial<Recording>
    return data.agentom === 1 && Array.isArray(data.messages) ? (data as Recording) : null
  } catch {
    return null
  }
}

/** Seconds the finished session stays on screen before it plays again */
const LOOP_PAUSE_MS = 9000

/**
 * Play a recording, then start over after a pause, until the returned
 * function is called.
 */
export function playRecording(rec: Recording, onMessage: (msg: LiveMessage) => void): () => void {
  let timer: number | undefined
  let stopped = false

  const run = () => {
    if (stopped) return
    onMessage({ kind: 'reset' })
    const start = performance.now()
    let i = 0
    const step = () => {
      if (stopped) return
      const elapsed = performance.now() - start
      while (i < rec.messages.length && rec.messages[i].at <= elapsed) onMessage(rec.messages[i++].msg)
      timer =
        i < rec.messages.length
          ? window.setTimeout(step, Math.max(16, rec.messages[i].at - elapsed))
          : window.setTimeout(run, LOOP_PAUSE_MS)
    }
    step()
  }

  // a moment for the scene to load before the first atom appears
  timer = window.setTimeout(run, 700)
  return () => {
    stopped = true
    window.clearTimeout(timer)
  }
}
