import type { AgentEvent } from '../entities/event'
import type { LiveMessage } from './live'

/**
 * Prompts on the demo site (GitHub Pages).
 *
 * There is no server and no Claude there. A prompt plays one of a few
 * scenes written in advance: the same messages a real Claude Code turn
 * produces, so the atom, the follow-up bond and a new session behave
 * exactly as they do live. Nothing is sent anywhere.
 */

type Step =
  | { at: number; tool: string; input: Record<string, unknown>; by?: string; fail?: string; took?: number }
  | { at: number; spawn: string; label: string; task: string }
  | { at: number; finish: string }

interface Scene {
  match: RegExp
  steps: Step[]
}

const SCENES: Scene[] = [
  {
    // several subagents in parallel
    match: /subagent|parallel|review|서브|리뷰|나눠/i,
    steps: [
      { at: 300, tool: 'Glob', input: { pattern: '**/*.{ts,tsx}' } },
      { at: 700, tool: 'Agent', input: { subagent_type: 'Explore', description: 'Review the CLI' } },
      { at: 900, spawn: 'a1', label: 'Explore', task: 'Review the CLI' },
      { at: 1100, tool: 'Agent', input: { subagent_type: 'Explore', description: 'Review the 3D viewer' } },
      { at: 1300, spawn: 'a2', label: 'Explore', task: 'Review the 3D viewer' },
      { at: 1500, tool: 'Agent', input: { subagent_type: 'code-reviewer', description: 'Review the tests' } },
      { at: 1700, spawn: 'a3', label: 'code-reviewer', task: 'Review the tests' },
      { at: 2000, by: 'a1', tool: 'Read', input: { file_path: 'cli/server.mjs' } },
      { at: 2200, by: 'a2', tool: 'Read', input: { file_path: 'src/features/graph3d/AtomScene.tsx' } },
      { at: 2400, by: 'a3', tool: 'Glob', input: { pattern: 'cli/*.test.mjs' } },
      { at: 2700, by: 'a1', tool: 'Read', input: { file_path: 'cli/hook.mjs' } },
      { at: 2900, by: 'a2', tool: 'Read', input: { file_path: 'src/features/graph3d/atom.ts' } },
      { at: 3100, by: 'a3', tool: 'Read', input: { file_path: 'cli/translate.test.mjs' } },
      { at: 3400, by: 'a1', tool: 'Grep', input: { pattern: 'AGENTOM_PORT' } },
      { at: 3600, by: 'a2', tool: 'Grep', input: { pattern: 'useFrame' } },
      { at: 3800, by: 'a3', tool: 'Bash', input: { command: 'npm test' }, took: 1400 },
      { at: 4300, by: 'a1', tool: 'Read', input: { file_path: 'cli/translate.mjs' } },
      { at: 4600, by: 'a2', tool: 'Read', input: { file_path: 'src/stores/runStore.ts' } },
      { at: 5000, finish: 'a1' },
      { at: 5600, by: 'a3', tool: 'Read', input: { file_path: 'cli/transcript.test.mjs' } },
      { at: 6000, finish: 'a2' },
      { at: 6500, finish: 'a3' },
      { at: 7000, finish: 'root' },
    ],
  },
  {
    // the web
    match: /web|search|latest|release|news|검색|최신|웹/i,
    steps: [
      { at: 300, tool: 'WebSearch', input: { query: 'three.js latest release notes' } },
      { at: 1300, tool: 'WebFetch', input: { url: 'https://github.com/mrdoob/three.js/releases' } },
      { at: 2400, tool: 'WebFetch', input: { url: 'https://threejs.org/docs/' } },
      { at: 3400, tool: 'Read', input: { file_path: 'package.json' } },
      { at: 3900, tool: 'Grep', input: { pattern: 'from "three"' } },
      { at: 4500, tool: 'Read', input: { file_path: 'src/features/graph3d/AtomScene.tsx' } },
      { at: 5300, finish: 'root' },
    ],
  },
  {
    // a bug hunt, with a failed run
    match: /.*/,
    steps: [
      { at: 300, tool: 'Grep', input: { pattern: 'TODO|FIXME' } },
      { at: 800, tool: 'Read', input: { file_path: 'src/App.tsx' } },
      { at: 1300, tool: 'Read', input: { file_path: 'src/transport/live.ts' } },
      { at: 1800, tool: 'Bash', input: { command: 'npm test' }, fail: '1 test failed: replay keeps the order', took: 1200 },
      { at: 3300, tool: 'Read', input: { file_path: 'cli/transcript.mjs' } },
      { at: 3800, tool: 'Grep', input: { pattern: 'lastTs' } },
      { at: 4300, tool: 'Read', input: { file_path: 'cli/transcript.test.mjs' } },
      { at: 4900, tool: 'Bash', input: { command: 'npm test -- --test-name-pattern replay' }, took: 900 },
      { at: 6200, finish: 'root' },
    ],
  },
]

/** Questions offered on the demo, one per scene */
export const DEMO_EXAMPLES = {
  en: [
    'Use three subagents in parallel to review the CLI, the 3D viewer and the tests',
    'Search the web for the latest three.js release and check if it matters here',
    'Find out why the replay test fails',
  ],
  ko: [
    '서브에이전트 3개로 CLI, 3D 뷰어, 테스트를 나눠서 리뷰해 줘',
    '웹에서 최신 three.js 릴리스를 검색하고 여기에 영향이 있는지 봐 줘',
    'replay 테스트가 왜 실패하는지 찾아 줘',
  ],
}

let session = ''
let turnInSession = 0
let lastRunId: string | null = null

const newSession = () => {
  session = `demo-${Math.random().toString(16).slice(2, 10)}`
  turnInSession = 0
  lastRunId = null
}

/**
 * The messages one demo prompt plays, with when (ms from now) each one
 * arrives. A follow-up continues the last session and bonds to its turn.
 */
export function demoTurn(prompt: string, followUp: boolean): { at: number; msg: LiveMessage }[] {
  if (!followUp || !session) newSession()
  turnInSession += 1
  const runId = `${session}-${turnInSession}`
  const parentRunId = followUp ? lastRunId : null
  lastRunId = runId

  const scene = SCENES.find((s) => s.match.test(prompt)) ?? SCENES[SCENES.length - 1]
  const out: { at: number; msg: LiveMessage }[] = []
  const ev = (at: number, event: AgentEvent) => out.push({ at, msg: { kind: 'event', runId, event } })
  const sec = (ms: number) => Math.round(ms / 100) / 10
  const id = (agent?: string) => (agent ? `${runId}:${agent}` : runId)

  out.push({
    at: 0,
    msg: { kind: 'open', runId, sessionId: session, parentRunId, title: prompt, createdAt: Date.now() },
  })
  ev(0, { type: 'agent.started', ts: 0, agentId: runId, label: 'Claude', role: 'orchestrator' })
  ev(0, { type: 'agent.thinking', ts: 0, agentId: runId, summary: prompt.slice(0, 80), detail: prompt })

  let n = 0
  for (const step of scene.steps) {
    if ('tool' in step) {
      const callId = `c${++n}`
      const agentId = id(step.by)
      const took = step.took ?? 350
      ev(step.at, { type: 'tool.called', ts: sec(step.at), agentId, callId, toolName: step.tool, input: step.input })
      ev(step.at + took, {
        type: 'tool.result',
        ts: sec(step.at + took),
        agentId,
        callId,
        output: null,
        ...(step.fail ? { error: step.fail } : {}),
      })
    } else if ('spawn' in step) {
      const agentId = id(step.spawn)
      ev(step.at, { type: 'agent.started', ts: sec(step.at), agentId, label: step.label, role: 'worker', parentId: runId })
      ev(step.at, { type: 'message.sent', ts: sec(step.at), from: runId, to: agentId, content: step.task })
    } else {
      const agentId = step.finish === 'root' ? runId : id(step.finish)
      ev(step.at, {
        type: 'agent.finished',
        ts: sec(step.at),
        agentId,
        status: 'ok',
        result: step.finish === 'root' ? 'Done. (Demo: no real Claude ran.)' : 'Done.',
      })
    }
  }
  const end = Math.max(...out.map((m) => m.at)) + 200
  out.push({ at: end, msg: { kind: 'done', runId } })
  return out.sort((a, b) => a.at - b.at)
}

/** Play scripted messages; returns a function that stops them */
export function playTurn(
  messages: { at: number; msg: LiveMessage }[],
  onMessage: (msg: LiveMessage) => void,
  onEnd: () => void,
): () => void {
  const timers = messages.map(({ at, msg }) => window.setTimeout(() => onMessage(msg), at))
  const end = window.setTimeout(onEnd, (messages.at(-1)?.at ?? 0) + 50)
  return () => {
    timers.forEach((t) => window.clearTimeout(t))
    window.clearTimeout(end)
  }
}
