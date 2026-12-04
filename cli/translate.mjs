// @ts-check
/**
 * Claude Code hook input -> agentom stream messages.
 *
 * One Claude Code session becomes a chain of turns. Every prompt the user
 * submits opens a new turn (a new atom), bonded to the previous turn of the
 * same session, so a session reads as one molecule.
 *
 * Hooks run in the background (async), so they can arrive slightly out of
 * order. The translator is forgiving: a tool result for a call it never saw
 * opens that call first, and a tool call outside any turn opens a turn.
 *
 * Messages:
 *   { kind: 'open', runId, sessionId, parentRunId, title, createdAt }
 *   { kind: 'event', runId, event }   event = one of the six AgentEvent types
 *
 * Hook inputs carry wall-clock milliseconds (`ts`), and `createdAt` stays in
 * them. Event `ts` is what the viewer expects: seconds since the turn opened.
 *   { kind: 'done', runId }
 */

const TEXT_LIMIT = 4000
const OUTPUT_LIMIT = 2000

/** @param {unknown} value @param {number} limit */
function clip(value, limit) {
  const text = typeof value === 'string' ? value : safeJson(value)
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** @param {unknown} value */
function safeJson(value) {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return String(value)
  }
}

/** First line, short enough for a node card */
/** @param {string} text */
function headline(text) {
  const line = text.trim().split('\n').find((l) => l.trim()) ?? ''
  return line.length > 80 ? `${line.slice(0, 80)}…` : line
}

/**
 * Subagent type -> role. Only words a type name actually uses.
 * @param {string} type
 * @returns {'orchestrator' | 'worker' | 'critic' | 'router'}
 */
export function roleFor(type) {
  const t = type.toLowerCase()
  if (/review|critic|verif|audit|check/.test(t)) return 'critic'
  if (/plan|explore|route|search/.test(t)) return 'router'
  return 'worker'
}

/** Tools that hand work to a subagent */
const DELEGATING_TOOLS = new Set(['Agent', 'Task'])

export function createTranslator() {
  /**
   * @typedef {{
   *   turn: number,
   *   runId: string | null,
   *   open: boolean,
   *   lastRunId: string | null,
   *   agents: Set<string>,
   *   calls: Set<string>,
   *   delegations: string[],
   * }} Session
   */
  /** @type {Map<string, Session>} */
  const sessions = new Map()
  /** runId -> the wall-clock ms its turn opened at, the origin of its event times */
  /** @type {Map<string, number>} */
  const turnStart = new Map()

  /** @param {string} id */
  function sessionOf(id) {
    let s = sessions.get(id)
    if (!s) {
      s = { turn: 0, runId: null, open: false, lastRunId: null, agents: new Set(), calls: new Set(), delegations: [] }
      sessions.set(id, s)
    }
    return s
  }

  /**
   * @param {Session} s
   * @param {string} sessionId
   * @param {string} title
   * @param {number} ts
   * @param {any[]} out
   */
  function openTurn(s, sessionId, title, ts, out) {
    if (s.runId && s.open) out.push({ kind: 'done', runId: s.runId })
    s.turn += 1
    const runId = `${sessionId.slice(0, 8)}-${s.turn}`
    out.push({
      kind: 'open',
      runId,
      sessionId,
      parentRunId: s.lastRunId,
      title: clip(title, 200),
      createdAt: ts,
    })
    turnStart.set(runId, ts)
    s.runId = runId
    s.open = true
    s.lastRunId = runId
    s.agents = new Set([runId])
    s.calls = new Set()
    s.delegations = []
    out.push({
      kind: 'event',
      runId,
      event: { type: 'agent.started', ts, agentId: runId, label: 'Claude', role: 'orchestrator' },
    })
    return runId
  }

  /**
   * Make sure an agent exists in the current turn before it acts.
   * @param {Session} s @param {string} runId @param {string} agentId
   * @param {string} label @param {number} ts @param {any[]} out
   */
  function ensureAgent(s, runId, agentId, label, ts, out) {
    if (s.agents.has(agentId)) return
    s.agents.add(agentId)
    out.push({
      kind: 'event',
      runId,
      event: {
        type: 'agent.started',
        ts,
        agentId,
        label,
        role: roleFor(label),
        parentId: runId,
      },
    })
  }

  /**
   * @param {any} input  the JSON a Claude Code hook received on stdin, plus `ts`
   * @returns {any[]}    stream messages, in order
   */
  function translate(input) {
    const out = translateRaw(input)
    for (const msg of out) {
      if (msg.kind !== 'event') continue
      const start = turnStart.get(msg.runId) ?? msg.event.ts
      // Async hooks can land a little out of order: never before the turn opened
      msg.event = { ...msg.event, ts: Math.max(0, Math.round(msg.event.ts - start)) / 1000 }
    }
    return out
  }

  /**
   * Same as translate, with event times still in wall-clock ms.
   * @param {any} input
   * @returns {any[]}
   */
  function translateRaw(input) {
    /** @type {any[]} */
    const out = []
    if (!input || typeof input !== 'object' || typeof input.session_id !== 'string') return out

    const sessionId = input.session_id
    const s = sessionOf(sessionId)
    const ts = typeof input.ts === 'number' ? input.ts : Date.now()
    const name = input.hook_event_name

    if (name === 'UserPromptSubmit') {
      const prompt = typeof input.prompt === 'string' ? input.prompt : ''
      const runId = openTurn(s, sessionId, prompt || 'Claude Code', ts, out)
      if (prompt) {
        out.push({
          kind: 'event',
          runId,
          event: { type: 'agent.thinking', ts, agentId: runId, summary: headline(prompt), detail: clip(prompt, TEXT_LIMIT) },
        })
      }
      return out
    }

    // Anything else needs a turn. agentom may have started mid-session.
    // A late event after Stop still belongs to the turn that just ended.
    const runId = s.runId ?? openTurn(s, sessionId, 'Claude Code session', ts, out)
    const agentId = typeof input.agent_id === 'string' && input.agent_id ? input.agent_id : runId
    const agentLabel = typeof input.agent_type === 'string' && input.agent_type ? input.agent_type : 'subagent'

    switch (name) {
      case 'PreToolUse': {
        ensureAgent(s, runId, agentId, agentLabel, ts, out)
        const callId = String(input.tool_use_id ?? `${input.tool_name}-${ts}`)
        if (s.calls.has(callId)) break
        s.calls.add(callId)
        out.push({
          kind: 'event',
          runId,
          event: { type: 'tool.called', ts, agentId, callId, toolName: String(input.tool_name ?? 'tool'), input: input.tool_input ?? null },
        })
        if (DELEGATING_TOOLS.has(input.tool_name)) {
          const ti = input.tool_input ?? {}
          s.delegations.push(clip(ti.description || ti.prompt || 'delegated a task', 300))
        }
        break
      }

      case 'PostToolUse':
      case 'PostToolUseFailure': {
        ensureAgent(s, runId, agentId, agentLabel, ts, out)
        const callId = String(input.tool_use_id ?? `${input.tool_name}-${ts}`)
        if (!s.calls.has(callId)) {
          s.calls.add(callId)
          out.push({
            kind: 'event',
            runId,
            event: { type: 'tool.called', ts, agentId, callId, toolName: String(input.tool_name ?? 'tool'), input: input.tool_input ?? null },
          })
        }
        const failed = name === 'PostToolUseFailure'
        out.push({
          kind: 'event',
          runId,
          event: {
            type: 'tool.result',
            ts,
            agentId,
            callId,
            output: failed ? null : clip(input.tool_response, OUTPUT_LIMIT),
            ...(failed ? { error: clip(input.error ?? 'failed', 500) } : {}),
          },
        })
        break
      }

      case 'SubagentStart': {
        if (!input.agent_id) break
        ensureAgent(s, runId, input.agent_id, agentLabel, ts, out)
        out.push({
          kind: 'event',
          runId,
          event: {
            type: 'message.sent',
            ts,
            from: runId,
            to: input.agent_id,
            content: s.delegations.shift() ?? `${agentLabel} started`,
          },
        })
        break
      }

      case 'SubagentStop': {
        if (!input.agent_id) break
        ensureAgent(s, runId, input.agent_id, agentLabel, ts, out)
        const last = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : ''
        if (last) {
          out.push(
            {
              kind: 'event',
              runId,
              event: { type: 'agent.thinking', ts, agentId: input.agent_id, summary: headline(last), detail: clip(last, TEXT_LIMIT) },
            },
            {
              kind: 'event',
              runId,
              event: { type: 'message.sent', ts, from: input.agent_id, to: runId, content: clip(last, 300) },
            },
          )
        }
        out.push({
          kind: 'event',
          runId,
          event: { type: 'agent.finished', ts, agentId: input.agent_id, status: 'ok', ...(last ? { result: clip(last, TEXT_LIMIT) } : {}) },
        })
        break
      }

      case 'Stop': {
        const last = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : ''
        if (last) {
          out.push({
            kind: 'event',
            runId,
            event: { type: 'agent.thinking', ts, agentId: runId, summary: headline(last), detail: clip(last, TEXT_LIMIT) },
          })
        }
        out.push(
          {
            kind: 'event',
            runId,
            event: { type: 'agent.finished', ts, agentId: runId, status: 'ok', ...(last ? { result: clip(last, TEXT_LIMIT) } : {}) },
          },
        )
        if (s.open) out.push({ kind: 'done', runId })
        s.open = false
        break
      }
    }

    return out
  }

  return { translate }
}
