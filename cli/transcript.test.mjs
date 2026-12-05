import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { findSession, listSessions, readTranscript, replayDelays } from './transcript.mjs'
import { createTranslator } from './translate.mjs'

const SID = 'abcdef12-0000-0000-0000-000000000000'
const at = (s) => new Date(Date.UTC(2026, 11, 4, 9, 0, s)).toISOString()
const jsonl = (lines) => lines.map((l) => JSON.stringify(l)).join('\n') + '\n'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'agentom-tr-'))
  const project = join(root, '-Users-me-app')
  mkdirSync(join(project, SID, 'subagents'), { recursive: true })

  writeFileSync(
    join(project, `${SID}.jsonl`),
    jsonl([
      { type: 'summary', summary: 'x' },
      { type: 'user', sessionId: SID, timestamp: at(0), isMeta: true, message: { role: 'user', content: 'Caveat: meta' } },
      { type: 'user', sessionId: SID, timestamp: at(1), message: { role: 'user', content: 'Fix the login bug' } },
      {
        type: 'assistant',
        sessionId: SID,
        timestamp: at(2),
        message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/app/src/login.ts' } }] },
      },
      {
        type: 'user',
        sessionId: SID,
        timestamp: at(3),
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'code' }] },
      },
      {
        type: 'assistant',
        sessionId: SID,
        timestamp: at(4),
        message: { content: [{ type: 'tool_use', id: 't2', name: 'Agent', input: { description: 'Review it', subagent_type: 'code-reviewer' } }] },
      },
      {
        type: 'user',
        sessionId: SID,
        timestamp: at(9),
        message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'looks fine' }] },
      },
      {
        type: 'assistant',
        sessionId: SID,
        timestamp: at(10),
        message: { content: [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm test' } }] },
      },
      {
        type: 'user',
        sessionId: SID,
        timestamp: at(11),
        message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: 'exit 1', is_error: true }] },
      },
      { type: 'assistant', sessionId: SID, timestamp: at(12), message: { content: [{ type: 'text', text: 'Fixed.' }] } },
      { type: 'user', sessionId: SID, timestamp: at(20), message: { role: 'user', content: [{ type: 'text', text: 'Thanks' }] } },
      { type: 'assistant', sessionId: SID, timestamp: at(21), message: { content: [{ type: 'text', text: 'Welcome!' }] } },
      '{"broken',
    ]),
  )

  writeFileSync(
    join(project, SID, 'subagents', 'agent-sub1.jsonl'),
    jsonl([
      { type: 'user', isSidechain: true, agentId: 'sub1', timestamp: at(5), message: { content: 'Review it' } },
      {
        type: 'assistant',
        isSidechain: true,
        agentId: 'sub1',
        timestamp: at(6),
        message: { content: [{ type: 'tool_use', id: 's1', name: 'Grep', input: { pattern: 'token' } }] },
      },
      {
        type: 'user',
        isSidechain: true,
        agentId: 'sub1',
        timestamp: at(7),
        message: { content: [{ type: 'tool_result', tool_use_id: 's1', content: '3 matches' }] },
      },
      { type: 'assistant', isSidechain: true, agentId: 'sub1', timestamp: at(8), message: { content: [{ type: 'text', text: 'looks fine' }] } },
    ]),
  )
  writeFileSync(join(project, SID, 'subagents', 'agent-sub1.meta.json'), JSON.stringify({ agentType: 'code-reviewer' }))

  return { root, file: join(project, `${SID}.jsonl`) }
}

test('a transcript becomes the hook inputs Claude Code would have sent', () => {
  const { file } = fixture()
  const inputs = readTranscript(file)
  const names = inputs.map((i) => `${i.hook_event_name}${i.agent_id ? '@' + i.agent_id : ''}`)

  assert.deepEqual(names, [
    'UserPromptSubmit',
    'PreToolUse',
    'PostToolUse',
    'PreToolUse',
    'SubagentStart@sub1',
    'PreToolUse@sub1',
    'PostToolUse@sub1',
    'SubagentStop@sub1',
    'PostToolUse',
    'PreToolUse',
    'PostToolUseFailure',
    'Stop',
    'UserPromptSubmit',
    'Stop',
  ])
  assert.equal(inputs[0].prompt, 'Fix the login bug')
  assert.equal(inputs[4].agent_type, 'code-reviewer')
  assert.equal(inputs[7].last_assistant_message, 'looks fine')
  assert.equal(inputs[10].error, 'exit 1')
  assert.equal(inputs[11].last_assistant_message, 'Fixed.')
  assert.equal(inputs[13].last_assistant_message, 'Welcome!')
  assert.ok(inputs.every((i) => i.session_id === SID && typeof i.ts === 'number'))
})

test('a replayed transcript translates into two bonded turns with a subagent', () => {
  const { file } = fixture()
  const { translate } = createTranslator()
  const msgs = readTranscript(file).flatMap((i) => translate(i))

  const opens = msgs.filter((m) => m.kind === 'open')
  assert.equal(opens.length, 2)
  assert.equal(opens[1].parentRunId, opens[0].runId)

  const first = msgs.filter((m) => m.kind === 'event' && m.runId === opens[0].runId).map((m) => m.event)
  assert.ok(first.some((e) => e.type === 'agent.started' && e.agentId === 'sub1' && e.label === 'code-reviewer'))
  assert.ok(first.some((e) => e.type === 'tool.result' && e.error === 'exit 1'))
  // real durations survive: the turn ran from 0:01 to 0:12
  assert.equal(Math.max(...first.map((e) => e.ts)), 11)
})

test('older transcripts keep subagent lines in the main file', () => {
  const root = mkdtempSync(join(tmpdir(), 'agentom-tr-'))
  const file = join(root, 'old.jsonl')
  writeFileSync(
    file,
    jsonl([
      { type: 'user', sessionId: 'old', timestamp: at(0), message: { content: 'Go' } },
      { type: 'user', sessionId: 'old', isSidechain: true, agentId: 'side', timestamp: at(1), message: { content: 'sub task' } },
      { type: 'assistant', sessionId: 'old', isSidechain: true, agentId: 'side', timestamp: at(2), message: { content: [{ type: 'text', text: 'done' }] } },
      { type: 'assistant', sessionId: 'old', timestamp: at(3), message: { content: [{ type: 'text', text: 'All done' }] } },
    ]),
  )
  const names = readTranscript(file).map((i) => i.hook_event_name)
  assert.deepEqual(names, ['UserPromptSubmit', 'SubagentStart', 'SubagentStop', 'Stop'])
})

test('sessions are found by project, by id prefix, and newest first', () => {
  const { root, file } = fixture()
  assert.equal(listSessions({ root, cwd: '/Users/me/app' })[0].file, file)
  assert.equal(findSession('abcdef', { root, cwd: '/elsewhere' }), file)
  assert.equal(findSession(undefined, { root, cwd: '/Users/me/app' }), file)
  assert.equal(findSession('zzz', { root }), undefined)
})

test('replay delays speed up real gaps and cut long pauses', () => {
  const inputs = [{ ts: 0 }, { ts: 800 }, { ts: 600_000 }]
  assert.deepEqual(replayDelays(inputs, { speed: 8, maxGap: 1500 }), [0, 100, 1500])
})
