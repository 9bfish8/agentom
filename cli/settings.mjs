// @ts-check
/**
 * Adds agentom's hooks to a Claude Code settings file, or takes them out.
 *
 * Only entries whose command points at agentom's hook script are touched.
 * Everything else in the file stays as it was, and a backup is written first.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const HOOK_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStart',
  'SubagentStop',
  'Stop',
]

/** Where the hook script is copied to, so it outlives the npx cache */
export const HOOK_PATH = join(homedir(), '.agentom', 'hook.mjs')

/** @param {{ project?: boolean, cwd?: string }} opts */
export function settingsPath(opts = {}) {
  return opts.project
    ? join(opts.cwd ?? process.cwd(), '.claude', 'settings.json')
    : join(homedir(), '.claude', 'settings.json')
}

/** @param {any} hook */
const isOurs = (hook) =>
  hook &&
  typeof hook === 'object' &&
  Array.isArray(hook.args) &&
  hook.args.some((a) => typeof a === 'string' && a.endsWith(join('.agentom', 'hook.mjs')))

/**
 * Pure: settings object in, settings object out.
 * @param {any} settings @param {string} hookPath
 */
export function withAgentomHooks(settings, hookPath) {
  const next = withoutAgentomHooks(settings)
  next.hooks = next.hooks ?? {}
  for (const event of HOOK_EVENTS) {
    const groups = Array.isArray(next.hooks[event]) ? next.hooks[event] : []
    groups.push({
      hooks: [{ type: 'command', command: 'node', args: [hookPath], async: true, timeout: 5 }],
    })
    next.hooks[event] = groups
  }
  return next
}

/** @param {any} settings */
export function withoutAgentomHooks(settings) {
  const next = structuredClone(settings ?? {})
  if (!next.hooks || typeof next.hooks !== 'object') return next
  for (const [event, groups] of Object.entries(next.hooks)) {
    if (!Array.isArray(groups)) continue
    const kept = groups
      .map((g) => (g && Array.isArray(g.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g))
      .filter((g) => !g || !Array.isArray(g.hooks) || g.hooks.length > 0)
    if (kept.length > 0) next.hooks[event] = kept
    else delete next.hooks[event]
  }
  if (Object.keys(next.hooks).length === 0) delete next.hooks
  return next
}

/** @param {string} file */
function readSettings(file) {
  if (!existsSync(file)) return {}
  const text = readFileSync(file, 'utf8').trim()
  return text ? JSON.parse(text) : {}
}

/** @param {string} file @param {any} settings */
function writeSettings(file, settings) {
  mkdirSync(dirname(file), { recursive: true })
  if (existsSync(file)) copyFileSync(file, `${file}.agentom-backup`)
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`)
}

/** @param {{ project?: boolean }} opts */
export function install(opts = {}) {
  mkdirSync(dirname(HOOK_PATH), { recursive: true })
  copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'hook.mjs'), HOOK_PATH)
  const file = settingsPath(opts)
  writeSettings(file, withAgentomHooks(readSettings(file), HOOK_PATH))
  return file
}

/** @param {{ project?: boolean }} opts */
export function uninstall(opts = {}) {
  const file = settingsPath(opts)
  if (!existsSync(file)) return file
  writeSettings(file, withoutAgentomHooks(readSettings(file)))
  return file
}
