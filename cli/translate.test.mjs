import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTranslator, roleFor } from './translate.mjs'

const base = { session_id: 'abcdef1234', transcript_path: '/t', cwd: '/w' }
const events = (msgs) => msgs.filter((m) => m.kind === 'event').map((m) => m.event)

test('a prompt opens a turn with Claude at the nucleus', () => {
  const { translate } = createTranslator()
  const out = translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'Fix the login bug', ts: 1 })
  assert.equal(out[0].kind, 'open')
  assert.equal(out[0].runId, 'abcdef12-1')
  assert.equal(out[0].parentRunId, null)
  assert.equal(out[0].title, 'Fix the login bug')
  assert.deepEqual(
    events(out).map((e) => e.type),
    ['agent.started', 'agent.thinking'],
  )
})

test('a subagent joins, works and reports back', () => {
  const { translate } = createTranslator()
  translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'Review this PR', ts: 1_000 })
  const delegate = translate({
    ...base,
    hook_event_name: 'PreToolUse',
    tool_name: 'Agent',
    tool_use_id: 'call-1',
    tool_input: { description: 'Review auth changes', subagent_type: 'code-reviewer' },
    ts: 2_000,
  })
  assert.equal(events(delegate)[0].type, 'tool.called')

  const start = events(
    translate({ ...base, hook_event_name: 'SubagentStart', agent_id: 'sub-1', agent_type: 'code-reviewer', ts: 3_000 }),
  )
  assert.equal(start[0].type, 'agent.started')
  assert.equal(start[0].role, 'critic')
  assert.equal(start[0].parentId, 'abcdef12-1')
  assert.deepEqual(start[1], { type: 'message.sent', ts: 2, from: 'abcdef12-1', to: 'sub-1', content: 'Review auth changes' })

  const read = events(
    translate({ ...base, hook_event_name: 'PreToolUse', agent_id: 'sub-1', agent_type: 'code-reviewer', tool_name: 'Read', tool_use_id: 'call-2', tool_input: { file_path: 'a.ts' }, ts: 4_000 }),
  )
  assert.equal(read[0].agentId, 'sub-1')

  const stop = events(
    translate({ ...base, hook_event_name: 'SubagentStop', agent_id: 'sub-1', agent_type: 'code-reviewer', last_assistant_message: 'Two issues found.', stop_hook_active: false, agent_transcript_path: '/x', ts: 5_000 }),
  )
  assert.deepEqual(stop.map((e) => e.type), ['agent.thinking', 'message.sent', 'agent.finished'])
  assert.equal(stop[1].to, 'abcdef12-1')
})

test('a result for an unseen call opens the call first', () => {
  const { translate } = createTranslator()
  translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'x', ts: 1 })
  const out = events(
    translate({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'c9', tool_input: { command: 'ls' }, tool_response: { stdout: 'a' }, ts: 2 }),
  )
  assert.deepEqual(out.map((e) => e.type), ['tool.called', 'tool.result'])
})

test('a failed tool call carries the error', () => {
  const { translate } = createTranslator()
  translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'x', ts: 1 })
  translate({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'c1', tool_input: {}, ts: 2 })
  const [result] = events(
    translate({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_use_id: 'c1', tool_input: {}, error: 'exit 1', ts: 3 }),
  )
  assert.equal(result.error, 'exit 1')
})

test('Stop ends the turn; the next prompt bonds to it', () => {
  const { translate } = createTranslator()
  translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'first', ts: 1 })
  const stop = translate({ ...base, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Done.', ts: 2 })
  assert.equal(stop.at(-1).kind, 'done')
  const late = translate({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_use_id: 'late', tool_input: {}, tool_response: '', ts: 3 })
  assert.equal(late[0].runId, 'abcdef12-1', 'a late event stays in the ended turn')
  const next = translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'second', ts: 4 })
  assert.equal(next[0].kind, 'open')
  assert.equal(next[0].parentRunId, 'abcdef12-1')
})

test('event times are seconds since their turn opened', () => {
  const { translate } = createTranslator()
  const t0 = 1_796_376_752_791 // wall-clock ms, as hook.mjs sends
  const open = events(translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'x', ts: t0 }))
  assert.equal(open[0].ts, 0)
  const call = events(translate({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'c1', tool_input: {}, ts: t0 + 1_500 }))
  assert.equal(call[0].ts, 1.5)
  const early = events(translate({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'c0', tool_input: {}, tool_response: '', ts: t0 - 20 }))
  assert.equal(early[0].ts, 0, 'an out-of-order hook never goes before the turn')

  translate({ ...base, hook_event_name: 'Stop', stop_hook_active: false, ts: t0 + 3_000 })
  translate({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'y', ts: t0 + 60_000 })
  const late = translate({ ...base, hook_event_name: 'Notification', ts: t0 + 61_000 })
  assert.deepEqual(late, [])
  const second = events(translate({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_use_id: 'c2', tool_input: {}, ts: t0 + 62_000 }))
  assert.equal(second[0].ts, 2, 'the next turn counts from its own start')
})

test('a tool call before any prompt still gets a turn', () => {
  const { translate } = createTranslator()
  const out = translate({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_use_id: 'c1', tool_input: {}, ts: 1 })
  assert.equal(out[0].kind, 'open')
})

test('input without a session is ignored', () => {
  const { translate } = createTranslator()
  assert.deepEqual(translate({ hook_event_name: 'Stop' }), [])
  assert.deepEqual(translate(null), [])
})

test('roles come from the subagent type', () => {
  assert.equal(roleFor('code-reviewer'), 'critic')
  assert.equal(roleFor('Explore'), 'router')
  assert.equal(roleFor('general-purpose'), 'worker')
})
