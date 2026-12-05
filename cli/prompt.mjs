// @ts-check
/**
 * Run Claude Code from the viewer.
 *
 * `agentom --prompt` lets the viewer send a prompt. The server runs
 * `claude -p` in the folder agentom was started from; Claude Code's own
 * hooks then report the turn, so it shows up as an atom like any other.
 *
 * Claude may only use read-only tools unless agentom was started with
 * --allow-edits (file edits) or --allow-bash (shell commands). Follow-ups
 * go to the same session with --resume.
 */
import { spawn } from 'node:child_process'

export const READ_TOOLS = ['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'WebSearch', 'WebFetch', 'Task', 'Agent', 'TodoWrite']
export const EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']

/** Longest prompt the server takes */
export const MAX_PROMPT = 20_000

/**
 * The prompt itself goes in on stdin, never as an argument: a prompt that
 * starts with `--` would otherwise be read as one of claude's flags.
 *
 * @param {{ resume?: string, allowEdits?: boolean, allowBash?: boolean }} opts
 * @returns {string[]}
 */
export function buildArgs({ resume, allowEdits = false, allowBash = false } = {}) {
  const tools = [...READ_TOOLS, ...(allowEdits ? EDIT_TOOLS : []), ...(allowBash ? ['Bash'] : [])]
  // Denied outright too, in case the user's own settings already allow them
  const denied = [...(allowEdits ? [] : EDIT_TOOLS), ...(allowBash ? [] : ['Bash'])]
  return [
    '-p',
    '--output-format',
    'json',
    '--allowedTools',
    tools.join(','),
    ...(denied.length ? ['--disallowedTools', denied.join(',')] : []),
    ...(allowEdits ? ['--permission-mode', 'acceptEdits'] : []),
    ...(resume ? ['--resume', resume] : []),
  ]
}

/**
 * @typedef {{ state: 'running' | 'done' | 'error', error?: string }} PromptState
 *
 * @param {{
 *   cwd: string,
 *   bin?: string,
 *   allowEdits?: boolean,
 *   allowBash?: boolean,
 *   onState?: (s: PromptState) => void,
 * }} opts
 */
export function createRunner({ cwd, bin = process.env.AGENTOM_CLAUDE_BIN || 'claude', allowEdits = false, allowBash = false, onState }) {
  /** @type {string | undefined} the session to continue */
  let sessionId
  let busy = false
  /** @type {import('node:child_process').ChildProcess | null} */
  let current = null

  /**
   * Start one prompt. Returns false while another one is still running.
   * A follow-up resumes `resume` (the session of the atom picked in the
   * viewer) or else the session of the last prompt.
   * @param {string} prompt @param {{ followUp?: boolean, resume?: string }} [opts]
   */
  const run = (prompt, { followUp = false, resume } = {}) => {
    if (busy) return false
    busy = true
    onState?.({ state: 'running' })

    const args = buildArgs({ resume: followUp ? (resume ?? sessionId) : undefined, allowEdits, allowBash })
    let out = ''
    let err = ''
    let finished = false
    /** @param {PromptState} s */
    const finish = (s) => {
      if (finished) return
      finished = true
      busy = false
      onState?.(s)
    }

    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], shell: process.platform === 'win32' })
    current = child
    child.stdin.on('error', () => {}) // claude may exit before reading it
    child.stdin.end(prompt)
    child.stdout.on('data', (c) => (out += c))
    child.stderr.on('data', (c) => (err += c))
    child.on('error', (e) => {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code
      finish({ state: 'error', error: code === 'ENOENT' ? `\`${bin}\` was not found. Is Claude Code installed?` : String(e) })
    })
    child.on('close', (code, signal) => {
      current = null
      if (signal) return finish({ state: 'error', error: 'Stopped.' })
      /** @type {any} */
      let result
      try {
        result = JSON.parse(out)
      } catch {
        // not JSON: an error before Claude ran
      }
      if (result?.session_id) sessionId = result.session_id
      if (code === 0 && !result?.is_error) finish({ state: 'done' })
      else finish({ state: 'error', error: (result?.result || err || `claude exited with ${code}`).toString().trim().slice(0, 500) })
    })
    return true
  }

  /** Stop the running prompt. Returns false when nothing runs. */
  const stop = () => {
    if (!current) return false
    current.kill('SIGTERM')
    return true
  }

  return {
    run,
    stop,
    get busy() {
      return busy
    },
    get sessionId() {
      return sessionId
    },
  }
}
