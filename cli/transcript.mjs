// @ts-check
/**
 * Replay a past Claude Code session from its transcript.
 *
 * Claude Code keeps every session as JSON Lines under
 *   ~/.claude/projects/<project>/<session-id>.jsonl
 * and, in recent versions, each subagent's own lines under
 *   ~/.claude/projects/<project>/<session-id>/subagents/agent-<id>.jsonl
 * with a sibling agent-<id>.meta.json naming its type. Older versions keep
 * subagent lines in the main file, marked isSidechain.
 *
 * The format is internal to Claude Code and undocumented, so this reads it
 * defensively: unknown lines are skipped, and it only needs a handful of
 * fields (type, timestamp, message.content, isSidechain, agentId, isMeta).
 *
 * Each transcript line becomes the hook input Claude Code would have sent at
 * that moment, so a replay goes through the same translator as a live session.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const PROJECTS_DIR = join(homedir(), '.claude', 'projects')

/** @param {string} text */
function parseLines(text) {
  /** @type {any[]} */
  const out = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      out.push(JSON.parse(line))
    } catch {
      // a half-written last line, or something else; skip it
    }
  }
  return out
}

/** @param {any} line */
function timeOf(line) {
  const t = Date.parse(line?.timestamp ?? '')
  return Number.isFinite(t) ? t : null
}

/** @param {any} content @returns {any[]} */
const blocks = (content) => (Array.isArray(content) ? content : [])

/**
 * A user line that a person typed, as opposed to tool results, reminders,
 * slash-command output or the compaction summary.
 * @param {any} line
 * @returns {string | null}
 */
function promptOf(line) {
  if (line.type !== 'user' || line.isMeta || line.isCompactSummary || line.isSidechain) return null
  const content = line.message?.content
  let text = ''
  if (typeof content === 'string') text = content
  else {
    const list = blocks(content)
    if (list.some((b) => b?.type === 'tool_result')) return null
    text = list
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
  }
  text = text.trim()
  if (!text) return null
  if (/^<(local-command|command-stdout|system-reminder)/.test(text)) return null
  if (text.startsWith('[Request interrupted')) return null
  // "/review" and the like: show the command, not its XML wrapper
  const command = /<command-name>([^<]+)<\/command-name>/.exec(text)
  if (command) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1]?.trim()
    return args ? `${command[1]} ${args}` : command[1]
  }
  return text
}

/**
 * Hook inputs for one agent's lines (the main thread, or one subagent).
 * @param {any[]} lines
 * @param {string} sessionId
 * @param {string | undefined} agentId   undefined for the main thread
 * @param {string} agentType
 * @param {Map<string, string>} toolNames  tool_use_id -> tool name, shared
 */
function inputsFor(lines, sessionId, agentId, agentType, toolNames) {
  /** @type {any[]} */
  const out = []
  const who = agentId ? { agent_id: agentId, agent_type: agentType } : {}
  let lastText = ''
  let inTurn = false
  let lastTs = 0

  for (const line of lines) {
    const ts = timeOf(line)
    if (ts === null) continue

    if (!agentId) {
      const prompt = promptOf(line)
      if (prompt !== null) {
        // the turn ended at its own last line, not when the next prompt came
        if (inTurn) out.push({ hook_event_name: 'Stop', session_id: sessionId, last_assistant_message: lastText, ts: lastTs })
        lastTs = ts
        out.push({ hook_event_name: 'UserPromptSubmit', session_id: sessionId, prompt, ts })
        inTurn = true
        lastText = ''
        continue
      }
    }
    lastTs = ts

    if (line.type === 'assistant') {
      for (const b of blocks(line.message?.content)) {
        if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) lastText = b.text
        if (b?.type === 'tool_use' && b.id) {
          toolNames.set(b.id, String(b.name ?? 'tool'))
          out.push({
            hook_event_name: 'PreToolUse',
            session_id: sessionId,
            tool_name: String(b.name ?? 'tool'),
            tool_input: b.input ?? null,
            tool_use_id: b.id,
            ts,
            ...who,
          })
        }
      }
    } else if (line.type === 'user') {
      for (const b of blocks(line.message?.content)) {
        if (b?.type !== 'tool_result' || !b.tool_use_id) continue
        const toolName = toolNames.get(b.tool_use_id) ?? 'tool'
        const response = line.toolUseResult ?? b.content
        out.push({
          hook_event_name: b.is_error ? 'PostToolUseFailure' : 'PostToolUse',
          session_id: sessionId,
          tool_name: toolName,
          tool_use_id: b.tool_use_id,
          ...(b.is_error ? { error: textOf(b.content) || 'failed' } : { tool_response: response }),
          ts,
          ...who,
        })
      }
    }
  }

  if (agentId) {
    const first = lines.map(timeOf).find((t) => t !== null)
    if (first != null) out.unshift({ hook_event_name: 'SubagentStart', session_id: sessionId, ts: first, ...who })
    out.push({ hook_event_name: 'SubagentStop', session_id: sessionId, last_assistant_message: lastText, ts: lastTs, ...who })
  } else if (inTurn) {
    out.push({ hook_event_name: 'Stop', session_id: sessionId, last_assistant_message: lastText, ts: lastTs })
  }
  return out
}

/** @param {any} content */
function textOf(content) {
  if (typeof content === 'string') return content
  return blocks(content)
    .filter((b) => b?.type === 'text')
    .map((b) => b.text)
    .join('\n')
}

/**
 * Read a session transcript and return the hook inputs it amounts to,
 * oldest first, each with `ts` in epoch milliseconds.
 * @param {string} file  path to <session-id>.jsonl
 */
export function readTranscript(file) {
  const lines = parseLines(readFileSync(file, 'utf8'))
  const sessionId = lines.find((l) => typeof l?.sessionId === 'string')?.sessionId ?? basename(file, '.jsonl')
  /** @type {Map<string, string>} */
  const toolNames = new Map()

  // Older versions: subagent lines live in the main file
  /** @type {Map<string, any[]>} */
  const sidechains = new Map()
  /** @type {any[]} */
  const main = []
  for (const line of lines) {
    if (line?.isSidechain) {
      const id = typeof line.agentId === 'string' ? line.agentId : 'sidechain'
      const list = sidechains.get(id) ?? []
      list.push(line)
      sidechains.set(id, list)
    } else main.push(line)
  }

  /** @type {any[]} */
  const inputs = inputsFor(main, sessionId, undefined, '', toolNames)

  // Newer versions: one file per subagent
  const subDir = join(dirname(file), basename(file, '.jsonl'), 'subagents')
  if (existsSync(subDir)) {
    for (const name of readdirSync(subDir)) {
      const m = /^agent-(.+)\.jsonl$/.exec(name)
      if (!m) continue
      sidechains.set(m[1], parseLines(readFileSync(join(subDir, name), 'utf8')))
    }
  }

  for (const [agentId, subLines] of sidechains) {
    const type = subagentType(subDir, agentId) ?? 'subagent'
    inputs.push(...inputsFor(subLines, sessionId, agentId, type, toolNames))
  }

  // Merge by time. The sort is stable, so equal times keep their order and a
  // subagent's start stays after the Agent call that launched it.
  return inputs
    .map((input, i) => ({ input, i }))
    .sort((a, b) => a.input.ts - b.input.ts || a.i - b.i)
    .map(({ input }) => input)
}

/** @param {string} subDir @param {string} agentId */
function subagentType(subDir, agentId) {
  try {
    const meta = JSON.parse(readFileSync(join(subDir, `agent-${agentId}.meta.json`), 'utf8'))
    return typeof meta.agentType === 'string' ? meta.agentType : undefined
  } catch {
    return undefined
  }
}

/**
 * Recent sessions, newest first: the current project's, or every project's
 * when it has none (or `all` is set).
 * @param {{ cwd?: string, limit?: number, root?: string, all?: boolean }} [opts]
 * @returns {{ file: string, id: string, modified: Date, project: string }[]}
 */
export function listSessions({ cwd = process.cwd(), limit = 10, root = PROJECTS_DIR, all = false } = {}) {
  if (!existsSync(root)) return []
  const own = join(root, cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  const dirs = !all && existsSync(own) ? [own] : readdirSync(root).map((d) => join(root, d))

  /** @type {{ file: string, id: string, modified: Date, project: string }[]} */
  const found = []
  for (const dir of dirs) {
    /** @type {string[]} */
    let names = []
    try {
      if (!statSync(dir).isDirectory()) continue
      names = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue
      const file = join(dir, name)
      found.push({ file, id: basename(name, '.jsonl'), modified: statSync(file).mtime, project: basename(dir) })
    }
  }
  return found.sort((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, limit)
}

/**
 * The first prompt of a session, for listing it.
 * @param {string} file
 */
export function firstPrompt(file) {
  for (const line of parseLines(readFileSync(file, 'utf8'))) {
    const prompt = promptOf(line)
    if (prompt) return prompt.split('\n')[0]
  }
  return ''
}

/**
 * A session by path, by id or id prefix, or the newest one.
 * @param {string | undefined} which
 * @param {{ cwd?: string, root?: string }} [opts]
 */
export function findSession(which, opts = {}) {
  if (which && existsSync(which)) return which
  if (!which) return listSessions({ ...opts, limit: 1 })[0]?.file
  // an id can be from any project
  return listSessions({ ...opts, all: true, limit: Infinity }).find((s) => s.id.startsWith(which))?.file
}

/**
 * Wait times between replayed inputs: the real gaps, sped up, with long
 * pauses (the person reading, lunch) cut short so a replay keeps moving.
 * @param {any[]} inputs
 * @param {{ speed?: number, maxGap?: number }} [opts]  maxGap in ms
 * @returns {number[]} ms to wait before each input
 */
export function replayDelays(inputs, { speed = 8, maxGap = 1500 } = {}) {
  return inputs.map((input, i) => {
    if (i === 0) return 0
    const gap = Math.max(0, input.ts - inputs[i - 1].ts) / Math.max(speed, 0.01)
    return Math.min(gap, maxGap)
  })
}
