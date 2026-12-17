import type { OperatorReadiness } from '../../api/client'

type Level = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
interface Status {
  label: string
  detail: string
  tone: Level
  at?: number
}

const postRoutes = ['original', 'thread', 'quote'] as const
const routeNames = { original: 'original posts', thread: 'threads', quote: 'quotes' }

function knownTime(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 8.64e15 ? value : undefined
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

function handle(value: string | null | undefined) {
  const cleaned = value?.replace(/^@/, '').trim()
  return cleaned && /^[a-z0-9_]{1,15}$/i.test(cleaned) ? cleaned : undefined
}

function permissionStatus({ permission }: OperatorReadiness): Status {
  if (permission.state === 'paused') return { label: 'Paused', detail: 'The Growth Operator does not have active permission.', tone: 'neutral' }
  if (permission.state === 'stopped') return { label: 'Stopped', detail: 'No Growth Operator permission is active.', tone: 'neutral' }
  if (permission.state === 'completed') return { label: 'Completed', detail: 'The prior delegation has ended.', tone: 'neutral' }
  if (permission.state === 'running' && permission.mode === 'dry_run') {
    return { label: 'Dry run', detail: 'Growth Operator decisions do not authorize public actions.', tone: 'info' }
  }
  if (permission.state === 'running' && permission.mode === 'live' && permission.live) {
    return { label: 'Live permission', detail: 'Permission is on. It does not mean a run is active or a post will be sent.', tone: 'info' }
  }
  return { label: 'Not confirmed', detail: 'The current permission could not be determined from this report.', tone: 'warning' }
}

function agentStatus({ reasoningAgent }: OperatorReadiness): Status {
  if (reasoningAgent.attached && reasoningAgent.runId && reasoningAgent.runId === reasoningAgent.activeRunId) {
    return { label: 'Run active', detail: 'An attached agent reported this exact active run.', at: knownTime(reasoningAgent.lastSeenAt), tone: 'info' }
  }
  if (reasoningAgent.activeRunId) {
    return { label: 'Run not confirmed', detail: 'The stored active run has no matching attached-agent report.', at: knownTime(reasoningAgent.lastSeenAt), tone: 'warning' }
  }
  if (reasoningAgent.attached) {
    return { label: 'Attached, idle', detail: 'The agent reported in, but has no active run.', at: knownTime(reasoningAgent.lastSeenAt), tone: 'neutral' }
  }
  return { label: 'Not attached', detail: 'No attached agent is confirmed by this report.', at: knownTime(reasoningAgent.lastSeenAt), tone: 'neutral' }
}

function scheduleStatus({ scheduler, generatedAt }: OperatorReadiness): Status {
  const schedule = scheduler.growthAgent
  if (schedule.lastError && schedule.enabled) {
    return { label: 'Problem reported', detail: 'The Growth Run scheduler reported a problem on its last check.', at: knownTime(schedule.lastInvocationAt), tone: 'warning' }
  }
  if (!schedule.configured) return { label: 'Not configured', detail: 'The app has no Growth Run schedule configured.', tone: 'neutral' }
  if (!schedule.enabled) return { label: 'Off', detail: 'The app reports the Growth Run schedule is disabled.', tone: 'neutral' }
  const nextAt = knownTime(schedule.nextInvocationAt)
  if (nextAt && knownTime(generatedAt) && nextAt <= generatedAt) {
    return { label: 'Reported wake passed', detail: 'The last reported wake time passed. No newer wake is recorded.', at: nextAt, tone: 'warning' }
  }
  return nextAt
    ? { label: 'Scheduled', detail: 'Next reported Growth Run wake. This does not guarantee a run or a post.', at: nextAt, tone: 'info' }
    : { label: 'No next wake reported', detail: 'The Growth Run schedule is enabled, but there is no upcoming time in this report.', tone: 'warning' }
}

function publishingStatus({ transports }: OperatorReadiness): Status {
  if (!transports.autoPostConfigured) return { label: 'Off', detail: 'Background publishing is not requested.', tone: 'neutral' }
  if (!transports.xApi.credentialsPresent) {
    return { label: 'Requested, not available', detail: 'No official X API user token is configured.', tone: 'warning' }
  }
  const available = postRoutes.filter(route => transports.xApi.pipelines[route]?.supported)
  if (available.length) {
    return {
      label: 'Configured, not verified',
      detail: `Configured for ${available.map(route => routeNames[route]).join(', ')}. The official API still checks the account before sending.`,
      tone: 'info',
    }
  }
  if (postRoutes.some(route => transports.xApi.pipelines[route]?.code === 'missing_account_identity')) {
    return { label: 'Requested, not available', detail: 'The expected account handle and stable account ID are not both configured.', tone: 'warning' }
  }
  return { label: 'Requested, not available', detail: 'This report does not show a supported official route.', tone: 'warning' }
}

function xEvidenceStatus(readiness: OperatorReadiness): Status {
  const { reasoningAgent: runtime, transports, sensors } = readiness
  const expected = handle(transports.browserAgent.accountExpected)
  const fromRuntime = handle(runtime.accountHandle)
  if (runtime.attached && transports.browserAgent.xAuthenticated && transports.browserAgent.accountVerified
    && expected && fromRuntime?.toLowerCase() === expected.toLowerCase()) {
    return { label: `Last reported as @${fromRuntime}`, detail: 'The attached agent reported the expected X account. This does not confirm official API access.', at: knownTime(runtime.lastSeenAt), tone: 'info' }
  }
  if (sensors.xForYou.authenticatedAccountVerified) {
    const historical = handle(sensors.xForYou.provenance?.accountHandle)
    return {
      label: historical ? `Saved snapshot · @${historical}` : 'Saved snapshot only',
      detail: 'A previous observation verified an identity. It does not confirm a current session.',
      at: knownTime(sensors.xForYou.fetchedAt),
      tone: 'neutral',
    }
  }
  return { label: 'No verified evidence', detail: 'This report does not confirm an X account or session.', tone: 'neutral' }
}

export function operatorStatusView(readiness: OperatorReadiness) {
  const agent = agentStatus(readiness)
  const permission = permissionStatus(readiness)
  const schedule = scheduleStatus(readiness)
  const publishing = publishingStatus(readiness)
  const unknown = count(readiness.reconciliation.closedUnresolvedCount)
  const open = count(readiness.reconciliation.activeCount)
  const toolFailures = count(readiness.scheduler.growthAgent.lastInvocationResult?.toolFailures)
  const concerns: { title: string; detail: string; href?: string; link?: string }[] = []

  if (unknown) concerns.push({
    title: unknown === 1 ? '1 publication outcome unknown' : `${unknown} publication outcomes unknown`,
    detail: 'Verify the original outcome before taking another action. Do not retry an uncertain send.',
    href: '#/create', link: 'Open Posts',
  })
  if (readiness.accountHealth.constrained) concerns.push({
    title: 'Account actions limited', detail: 'Account health currently limits public actions.', href: '/legacy?source=health', link: 'Review account health',
  })
  if (open && !readiness.reasoningAgent.attached) concerns.push({
    title: open === 1 ? '1 open attempt, no attached agent' : `${open} open attempts, no attached agent`,
    detail: 'These are recorded attempts, not confirmed sends.',
  })
  if (toolFailures) concerns.push({
    title: toolFailures === 1 ? 'The last run reported 1 tool failure' : `The last run reported ${toolFailures} tool failures`,
    detail: 'Tool failures and confirmed publications are tracked separately.',
  })

  return {
    checkedAt: knownTime(readiness.generatedAt), permission, agent, schedule, publishing,
    evidence: xEvidenceStatus(readiness), concerns, unknown, open,
    backgroundCheckAt: knownTime(readiness.scheduler.backgroundAutomation.heartbeatAt),
    backgroundStale: readiness.scheduler.backgroundAutomation.stale === true,
  }
}

export function lastActionSummary(actions: { replies: number; quotes: number; reposts: number; originals: number; total: number }) {
  const buckets = [[count(actions.replies), 'reply', 'replies'], [count(actions.quotes), 'quote', 'quotes'],
    [count(actions.reposts), 'repost', 'reposts'], [count(actions.originals), 'post', 'posts']] as const
  const labels = buckets.flatMap(([num, singular, plural]) => num ? [`${num} ${num === 1 ? singular : plural}`] : [])
  return labels.join(' · ') || (count(actions.total) ? `${count(actions.total)} confirmed actions` : 'No confirmed public actions')
}
