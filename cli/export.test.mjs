import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportRecording } from './export.mjs'

const SID = 'feedbeef-0000'
const inputs = [
  { hook_event_name: 'UserPromptSubmit', session_id: SID, prompt: 'Fix it', ts: 1000 },
  {
    hook_event_name: 'PreToolUse',
    session_id: SID,
    tool_name: 'Edit',
    tool_use_id: 't1',
    tool_input: { file_path: '/app/a.ts', old_string: 'SECRET', new_string: 'x' },
    ts: 3000,
  },
  { hook_event_name: 'PostToolUse', session_id: SID, tool_name: 'Edit', tool_use_id: 't1', tool_response: 'SECRET diff', ts: 4000 },
  { hook_event_name: 'Stop', session_id: SID, last_assistant_message: 'Done', ts: 600000 },
]

test('a recording is paced, sped up, and keeps only what the atom needs', () => {
  const rec = exportRecording(inputs, { speed: 2 })
  assert.equal(rec.agentom, 1)
  assert.equal(rec.title, 'Fix it')
  assert.deepEqual([...new Set(rec.messages.map((m) => m.at))], [0, 1000, 1500, 3000])
  assert.equal(rec.duration, 3000)

  const json = JSON.stringify(rec)
  assert.ok(!json.includes('SECRET'), 'file contents and tool output are dropped')
  const call = rec.messages.find((m) => m.msg.event?.type === 'tool.called')
  assert.deepEqual(call.msg.event.input, { file_path: '/app/a.ts' })
  assert.ok(rec.messages.some((m) => m.msg.kind === 'done'))
})
