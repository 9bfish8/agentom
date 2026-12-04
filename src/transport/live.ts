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

export type LiveMode = 'live' | 'replay'

/** `live` for `npx agentom`, `replay` for `npx agentom replay`, null on the demo site */
export async function detectLive(): Promise<LiveMode | null> {
  try {
    const res = await fetch('/api/agentom', { headers: { Accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as { live?: unknown; mode?: unknown }
    if (data.live !== true) return null
    return data.mode === 'replay' ? 'replay' : 'live'
  } catch {
    return null
  }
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
