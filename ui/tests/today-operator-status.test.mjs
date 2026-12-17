import test from 'node:test'
import assert from 'node:assert/strict'
import { lastActionSummary, operatorStatusView } from '../src/features/today/operatorStatus.ts'
import { revealNavOffset } from '../src/components/workspaceNavLayout.ts'

const NOW = Date.UTC(2026, 11, 17, 12, 0)

function statusFixture() {
  return {
    generatedAt: NOW,
    permission: { state: 'stopped', mode: 'dry_run', live: false },
    accountHealth: { constrained: false },
    reasoningAgent: { attached: false, runId: '', activeRunId: '', lastSeenAt: null },
    sensors: { xForYou: { fetchedAt: null, fresh: false, authenticatedAccountVerified: false, provenance: null } },
    transports: {
      autoPostConfigured: false,
      xApi: { credentialsPresent: false, pipelines: {} },
      browserAgent: { accountExpected: 'fixture_owner', accountVerified: false, xAuthenticated: false },
    },
    reconciliation: { activeCount: 0, closedUnresolvedCount: 0 },
    scheduler: {
      growthAgent: { configured: false, enabled: false, nextInvocationAt: null, lastInvocationAt: null, lastInvocationResult: null, lastError: null },
      backgroundAutomation: { stale: true, heartbeatAt: null },
    },
  }
}

test('stopped and dry-run permission are explicit, not painted as active growth or urgent action', () => {
  const state = statusFixture()
  const stopped = operatorStatusView(state)
  assert.equal(stopped.permission.label, 'Stopped')
  assert.equal(stopped.agent.label, 'Not attached')
  assert.deepEqual(stopped.concerns, [])
  state.permission = { state: 'running', mode: 'dry_run', live: false }
  assert.equal(operatorStatusView(state).permission.label, 'Dry run')
  assert.deepEqual(operatorStatusView(state).concerns, [])
})

test('permission, attached activity, and the scheduler can report different states', () => {
  const state = statusFixture()
  state.permission = { state: 'running', mode: 'live', live: true }
  state.reasoningAgent = { attached: true, runId: 'a', activeRunId: 'b', lastSeenAt: NOW - 1_000 }
  Object.assign(state.scheduler.growthAgent, { configured: true, enabled: false, nextInvocationAt: NOW + 600_000 })
  const mismatched = operatorStatusView(state)
  assert.equal(mismatched.permission.label, 'Live permission')
  assert.equal(mismatched.agent.label, 'Run not confirmed')
  assert.equal(mismatched.schedule.label, 'Off')
  state.reasoningAgent.runId = 'b'
  assert.equal(operatorStatusView(state).agent.label, 'Run active')
})

test('a stale recorded wake does not claim the host scheduler is active', () => {
  const state = statusFixture()
  Object.assign(state.scheduler.growthAgent, { configured: true, enabled: true, nextInvocationAt: NOW - 60_000 })
  assert.equal(operatorStatusView(state).schedule.label, 'Reported wake passed')
  state.scheduler.growthAgent.nextInvocationAt = NOW + 60_000
  assert.equal(operatorStatusView(state).schedule.label, 'Scheduled')
  state.scheduler.growthAgent.nextInvocationAt = null
  assert.equal(operatorStatusView(state).schedule.label, 'No next wake reported')
})

test('background publishing distinguishes off, missing credentials, missing account ID, and unverified configuration', () => {
  const state = statusFixture()
  assert.equal(operatorStatusView(state).publishing.label, 'Off')
  state.transports.autoPostConfigured = true
  assert.match(operatorStatusView(state).publishing.detail, /No official X API user token/)
  state.transports.xApi.credentialsPresent = true
  state.transports.xApi.pipelines.original = { supported: false, code: 'missing_account_identity' }
  assert.match(operatorStatusView(state).publishing.detail, /stable account ID/)
  state.transports.xApi.pipelines.original = { supported: true }
  state.transports.xApi.pipelines.repost = { supported: true } // Do not claim support for an unsupported route.
  assert.equal(operatorStatusView(state).publishing.label, 'Configured, not verified')
  assert.doesNotMatch(operatorStatusView(state).publishing.detail, /repost/)
})

test('a previously verified X snapshot is not a currently verified browser account', () => {
  const state = statusFixture()
  state.reasoningAgent.attached = true
  state.transports.browserAgent.accountVerified = true
  state.transports.browserAgent.xAuthenticated = true
  state.sensors.xForYou = { fetchedAt: NOW - 90_000, authenticatedAccountVerified: true, provenance: { accountHandle: 'fixture_owner' } }
  assert.match(operatorStatusView(state).evidence.label, /Saved snapshot/)
  assert.match(operatorStatusView(state).evidence.detail, /does not confirm a current session/)
  state.reasoningAgent.accountHandle = 'fixture_owner'
  assert.equal(operatorStatusView(state).evidence.label, 'Last reported as @fixture_owner')
})

test('an unknown outcome remains the first concern even when the permission switch is paused', () => {
  const state = statusFixture()
  state.permission.state = 'paused'
  state.accountHealth.constrained = true
  state.reconciliation = { activeCount: 1, closedUnresolvedCount: 2 }
  state.scheduler.growthAgent.lastInvocationResult = { toolFailures: 1 }
  const view = operatorStatusView(state)
  assert.equal(view.permission.label, 'Paused')
  assert.equal(view.concerns.length, 4)
  assert.equal(view.concerns[0].title, '2 publication outcomes unknown')
  assert.match(view.concerns[0].detail, /Do not retry/)
  assert.equal(view.concerns[0].href, '#/create')
})

test('an ended run with no confirmed action does not imply any new send', () => {
  assert.equal(lastActionSummary({ replies: 0, quotes: 0, reposts: 0, originals: 0, total: 0 }), 'No confirmed public actions')
  assert.equal(lastActionSummary({ replies: 1, quotes: 0, reposts: 0, originals: 2, total: 3 }), '1 reply · 2 posts')
})

test('the mobile rail only scrolls when necessary and aligns a wider link from its left edge', () => {
  const rail = { left: 10, right: 210 }
  assert.equal(revealNavOffset(rail, { left: 15, right: 105 }), 0)
  assert.equal(revealNavOffset(rail, { left: -45, right: 35 }), -55)
  assert.equal(revealNavOffset(rail, { left: 175, right: 235 }), 25)
  assert.equal(revealNavOffset(rail, { left: 30, right: 350 }), 20)
})
