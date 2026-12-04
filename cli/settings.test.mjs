import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HOOK_EVENTS, withAgentomHooks, withoutAgentomHooks } from './settings.mjs'

const HOOK = '/home/me/.agentom/hook.mjs'

test('adds one async hook per event and keeps other settings', () => {
  const before = {
    model: 'opus',
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }] },
  }
  const after = withAgentomHooks(before, HOOK)
  assert.equal(after.model, 'opus')
  for (const event of HOOK_EVENTS) assert.ok(after.hooks[event], event)
  assert.equal(after.hooks.PreToolUse.length, 2)
  assert.deepEqual(after.hooks.PreToolUse[0], before.hooks.PreToolUse[0])
  assert.deepEqual(after.hooks.Stop[0].hooks[0], { type: 'command', command: 'node', args: [HOOK], async: true, timeout: 5 })
  assert.equal(before.hooks.PreToolUse.length, 1, 'the input is not changed')
})

test('installing twice does not duplicate', () => {
  const twice = withAgentomHooks(withAgentomHooks({}, HOOK), HOOK)
  assert.equal(twice.hooks.Stop.length, 1)
})

test('uninstall removes only agentom hooks', () => {
  const user = { matcher: 'Bash', hooks: [{ type: 'command', command: './guard.sh' }] }
  const installed = withAgentomHooks({ hooks: { PreToolUse: [user] } }, HOOK)
  const removed = withoutAgentomHooks(installed)
  assert.deepEqual(removed, { hooks: { PreToolUse: [user] } })
  assert.deepEqual(withoutAgentomHooks(withAgentomHooks({}, HOOK)), {})
})
