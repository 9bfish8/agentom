/**
 * Turns a raw tool call into something a person can read at a glance.
 *
 *   Edit {file_path: "/repo/src/App.tsx"}   ->  edit · "Edit · App.tsx"
 *   Bash {command: "cd web && npm test"}    ->  run  · "Bash · npm test"
 *
 * The kind drives the color of the tool's orb, so reading, changing and
 * running things look different in the atom.
 */

export type ToolKind = 'read' | 'edit' | 'run' | 'search' | 'web' | 'agent' | 'other'

export interface CallLabel {
  kind: ToolKind
  /** What the call works on: a file name, a command, a query. May be empty. */
  target: string
  /** Short label for the orb */
  label: string
}

const KIND_BY_NAME: Record<string, ToolKind> = {
  Read: 'read',
  NotebookRead: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  BashOutput: 'run',
  PowerShell: 'run',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Agent: 'agent',
  Task: 'agent',
}

/** Tools that change files. Their targets go into the turn's "files changed". */
export const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

const TARGET_MAX = 24

export function describeCall(toolName: string, input: unknown): CallLabel {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : '')

  // MCP tools: mcp__github__create_issue -> "github · create_issue"
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName)
  if (mcp) {
    return { kind: 'other', target: mcp[2], label: `${mcp[1]} · ${clip(mcp[2])}` }
  }

  const kind = KIND_BY_NAME[toolName] ?? guessKind(toolName)
  let target = ''

  switch (toolName) {
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      target = fileName(str('file_path'))
      break
    case 'NotebookRead':
    case 'NotebookEdit':
      target = fileName(str('notebook_path'))
      break
    case 'Bash':
    case 'PowerShell':
      target = shortCommand(str('command'))
      break
    case 'Grep':
    case 'Glob':
      target = str('pattern')
      break
    case 'LS':
      target = fileName(str('path'))
      break
    case 'WebFetch':
      target = hostOf(str('url'))
      break
    case 'WebSearch':
      target = str('query')
      break
    case 'Agent':
    case 'Task':
      target = str('subagent_type') || str('description')
      break
    default:
      target = str('file_path') ? fileName(str('file_path')) : str('description') || str('query') || str('url')
  }

  target = target.trim()
  return { kind, target, label: target ? `${toolName} · ${clip(target)}` : toolName }
}

/** Demo and other backends use their own names (web_search, fetch_page...). */
function guessKind(name: string): ToolKind {
  const n = name.toLowerCase()
  if (/search|grep|glob|find/.test(n)) return 'search'
  if (/fetch|web|http|url|browse/.test(n)) return 'web'
  if (/read|open|load/.test(n)) return 'read'
  if (/write|edit|patch|save|compose/.test(n)) return 'edit'
  if (/run|exec|shell|bash|test/.test(n)) return 'run'
  return 'other'
}

export function fileName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

/** "cd web && npm test -- --run" -> "npm test -- --run" */
function shortCommand(command: string): string {
  const line = command.trim().split('\n')[0] ?? ''
  const steps = line.split(/\s*(?:&&|;)\s*/).filter(Boolean)
  const meaningful = steps.filter((s) => !/^(cd|export|set|source)\b/.test(s))
  return meaningful[0] ?? steps[0] ?? ''
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function clip(text: string): string {
  return text.length > TARGET_MAX ? `${text.slice(0, TARGET_MAX)}…` : text
}
