import type { RunState } from './run'
import { tr } from '../i18n'
import { EDIT_TOOLS, describeCall, fileName, type ToolKind } from './toolLabel'

/**
 * One turn, summed up for the result card:
 * what was changed, how much work it took, and what failed.
 */
export interface TurnRecap {
  /** File names that Edit/Write touched, in the order they were first touched */
  filesChanged: string[]
  byKind: Record<ToolKind, number>
  toolCalls: number
  failed: number
  /** Agents other than the main one */
  subagents: number
  /** Seconds from the prompt to the last event */
  elapsed: number
  running: boolean
}

export function recapRun(run: RunState): TurnRecap {
  const byKind: Record<ToolKind, number> = { read: 0, edit: 0, run: 0, search: 0, web: 0, agent: 0, other: 0 }
  const files: string[] = []
  let toolCalls = 0
  let failed = 0
  let running = false

  for (const id of run.agentOrder) {
    const agent = run.agents[id]
    if (!agent) continue
    if (agent.status !== 'done' && agent.status !== 'error') running = true

    for (const call of agent.calls) {
      toolCalls += 1
      if (call.status === 'error') failed += 1
      byKind[describeCall(call.toolName, call.input).kind] += 1

      if (EDIT_TOOLS.has(call.toolName) && call.status !== 'error') {
        const args = (call.input ?? {}) as Record<string, unknown>
        const path = String(args.file_path ?? args.notebook_path ?? '')
        const name = fileName(path)
        if (name && !files.includes(name)) files.push(name)
      }
    }
  }

  return {
    filesChanged: files,
    byKind,
    toolCalls,
    failed,
    subagents: Math.max(0, run.agentOrder.length - 1),
    elapsed: run.clock,
    running,
  }
}

/** 133 -> "2분 13초" / "2m 13s", 9.4 -> "9초" / "9s" */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const m = Math.floor(s / 60)
  return m > 0 ? tr('duration.min', { m, s: s % 60 }) : tr('duration.sec', { s })
}
