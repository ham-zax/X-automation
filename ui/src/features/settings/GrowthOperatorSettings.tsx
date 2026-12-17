import { useState } from 'react'
import {
  useGrowthOperator,
  useGrowthOperatorAction,
  type GrowthOperatorData,
} from '../../api/client'
import { Badge, Error, Loading, formatDateTime, type SemanticTone } from '../../components/primitives'
import { operatorStatusView } from '../today/operatorStatus'

function timestamp(value: number | null) {
  return value ? formatDateTime(value) : 'Not recorded'
}

function ReadinessCell({ label, value, detail, tone = 'neutral' }: {
  label: string
  value: string
  detail: string
  tone?: SemanticTone
}) {
  return (
    <div className="operator-state-card">
      <dt>{label}</dt>
      <dd className="mt-2 space-y-2">
        <Badge tone={tone}>{value}</Badge>
        <p>{detail}</p>
      </dd>
    </div>
  )
}

function ConfigForm({ data }: { data: GrowthOperatorData }) {
  const configure = useGrowthOperatorAction('configure')
  const [mode, setMode] = useState(data.grant.mode)
  const [milestones, setMilestones] = useState(data.grant.milestones.join(', '))

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="text-sm font-semibold text-slate-900">Delegation configuration</div>
      <p className="mt-1 max-w-3xl text-sm text-slate-600">
        Configure the owner delegation itself. Saving a material change increments the delegation revision, so older mission-agent approvals cannot be claimed under a new authority revision.
      </p>

      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Mode</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {(['dry_run', 'live'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                className={`rounded-md border px-3 py-2 text-sm ${mode === value ? 'border-slate-900 bg-slate-50 font-medium text-slate-900' : 'border-slate-200 text-slate-600'}`}
              >
                {value === 'dry_run' ? 'Dry run' : 'Live delegated authority'}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Dry run preserves planning/measurement without mission-agent approval authority. Live enables bounded agent execution only while the delegation is Running.
          </p>
        </div>

        <label className="text-sm text-slate-700">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Growth milestones</span>
          <input
            type="text"
            value={milestones}
            onChange={(event) => setMilestones(event.target.value)}
            className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2"
            placeholder="1000, 10000, 100000"
          />
          <span className="mt-1 block text-xs text-slate-500">Milestones are observational goals for progress/strategy shifts. Reaching one does not revoke delegation or stop the agent.</span>
        </label>
      </div>

      <button
        type="button"
        disabled={configure.isPending}
        onClick={() => configure.mutate({
          mode,
          milestones: milestones.split(',').map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value > 0),
        })}
        className="mt-5 rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50"
      >
        {configure.isPending ? 'Saving…' : 'Save delegation'}
      </button>
      {configure.isError && <div className="mt-2 text-sm text-red-700">{configure.error.message}</div>}
      {configure.isSuccess && <div className="mt-2 text-sm text-emerald-700">Delegation saved. Revision {configure.data.grant.revision}.</div>}
    </section>
  )
}

export function GrowthOperatorSettings() {
  const query = useGrowthOperator()
  const start = useGrowthOperatorAction('start')
  const pause = useGrowthOperatorAction('pause')
  const stop = useGrowthOperatorAction('stop')

  if (query.isLoading) return <Loading message="Loading Growth Operator delegation…" />
  if (query.error) return <Error message={query.error.message} onRetry={() => query.refetch()} />
  if (!query.data) return <Error message="Growth Operator settings are unavailable." />

  const data = query.data
  const grant = data.grant
  const actionError = start.error?.message || pause.error?.message || stop.error?.message || null
  const actionSucceeded = start.isSuccess || pause.isSuccess || stop.isSuccess
  const stateTone = grant.state === 'running' ? 'success' : grant.state === 'paused' ? 'warning' : grant.state === 'completed' ? 'info' : 'neutral'
  const liveAuthorityActive = grant.state === 'running' && grant.mode === 'live'
  const readiness = data.readiness
  const status = operatorStatusView(readiness)
  const forYou = readiness.sensors.xForYou

  return (
    <div className="space-y-6">
      <div>
        <a href="#/settings" className="text-sm font-medium text-slate-500 hover:text-slate-700">← Settings</a>
        <h2 className="mt-2 text-2xl font-semibold text-slate-900">Growth Operator</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Manage the Growth Operator’s permission here. Agent activity, account checks, and publishing availability are separate.
        </p>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-slate-900">Delegation state</strong>
              <Badge tone={stateTone}>{grant.state.replaceAll('_', ' ')}</Badge>
              <Badge tone={grant.mode === 'live' ? 'info' : 'neutral'}>{grant.mode === 'live' ? 'Live' : 'Dry run'}</Badge>
            </div>
            <div className="mt-2 text-sm text-slate-600">Milestones {grant.milestones.map((value) => value.toLocaleString()).join(' → ')} · delegation revision {grant.revision}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => start.mutate({})}
              disabled={start.isPending || grant.state === 'running'}
              className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              {start.isPending ? 'Starting…' : grant.state === 'paused' ? 'Resume' : 'Start'}
            </button>
            <button
              type="button"
              onClick={() => pause.mutate({})}
              disabled={pause.isPending || grant.state !== 'running'}
              className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 disabled:opacity-40"
            >
              {pause.isPending ? 'Pausing…' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => stop.mutate({})}
              disabled={stop.isPending || grant.state === 'stopped' || grant.state === 'completed'}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40"
            >
              {stop.isPending ? 'Stopping…' : 'Stop'}
            </button>
          </div>
        </div>

        {actionError && <div className="mt-3 text-sm text-red-700">{actionError}</div>}
        {actionSucceeded && <div className="mt-3 text-sm text-emerald-700">Delegation state updated. Current revision {grant.revision}.</div>}

        <div className="mt-5 grid gap-3 text-sm text-slate-600 md:grid-cols-2 lg:grid-cols-5">
          <div><strong className="text-slate-800">Started</strong><br />{timestamp(grant.startedAt)}</div>
          <div><strong className="text-slate-800">Paused</strong><br />{timestamp(grant.pausedAt)}</div>
          <div><strong className="text-slate-800">Stopped</strong><br />{timestamp(grant.stoppedAt)}</div>
          <div><strong className="text-slate-800">Completed</strong><br />{timestamp(grant.completedAt)}</div>
          <div><strong className="text-slate-800">Last changed</strong><br />{timestamp(grant.updatedAt)}</div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Reported operator state</h3>
            <p className="mt-1 text-sm text-slate-600">These values describe what the app observed, not a guarantee that a run or publication will start.</p>
          </div>
          <span className="text-xs text-slate-500">Observed {formatDateTime(readiness.generatedAt)}</span>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Reported operator state">
          <ReadinessCell label="Delegation" value={status.permission.label} detail={status.permission.detail} tone={status.permission.tone} />
          <ReadinessCell label="Agent activity" value={status.agent.label} detail={status.agent.detail} tone={status.agent.tone} />
          <ReadinessCell label="X account evidence" value={status.evidence.label} detail={status.evidence.detail} tone={status.evidence.tone} />
          <ReadinessCell
            label="For You snapshot" tone={forYou.fresh ? 'info' : 'neutral'}
            value={forYou.fetchedAt ? `${forYou.count} stored · ${forYou.fresh ? 'fresh' : 'stale'}` : 'No snapshot recorded'}
            detail={forYou.fetchedAt ? `Saved ${timestamp(forYou.fetchedAt)}` : 'This is separate from current account verification.'}
          />
          <ReadinessCell
            label="Publication records" tone={status.open || status.unknown ? 'warning' : 'neutral'}
            value={`${status.open} open · ${status.unknown} unresolved`}
            detail={status.unknown ? 'Unknown results remain blocked. Do not resend them.' : 'An open attempt is not a confirmed send.'}
          />
          <ReadinessCell label="Growth Run schedule" value={status.schedule.label} detail={status.schedule.detail} tone={status.schedule.tone} />
        </dl>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
          <span>Background check: {status.backgroundCheckAt ? `${timestamp(status.backgroundCheckAt)}${status.backgroundStale ? ' · stale' : ''}` : 'not recorded'}</span>
          <span>Account health: {readiness.accountHealth.state}</span>
          {readiness.reasoningAgent.activeRunId && <span>Run {readiness.reasoningAgent.activeRunId.slice(0, 8)}…</span>}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-sky-200 bg-sky-50 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-sky-950">Delegated operator authority</strong>
            <Badge tone={liveAuthorityActive ? 'success' : 'neutral'}>{liveAuthorityActive ? 'Active' : 'Not active'}</Badge>
          </div>
          <p className="mt-2 text-sm text-sky-900">
            Live + Running lets the Growth Operator select, prepare, and approve eligible bounded work under this exact delegation revision. Individual content still must pass its own evidence, provenance, and deterministic gates.
          </p>
          <p className="mt-2 text-xs text-sky-800">The agent cannot start or restore delegation after the owner pauses/stops it. X mutation remains transport/policy-gated independently.</p>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="text-slate-900">Official API background publishing</strong>
            <Badge tone={status.publishing.tone}>{status.publishing.label}</Badge>
          </div>
          <p className="mt-2 text-sm text-slate-700">{status.publishing.detail}</p>
          <p className="mt-2 text-xs text-slate-500">A saved X observation cannot verify the official API account. Approval and the account check are still required.</p>
        </section>
      </div>

      <ConfigForm key={grant.revision} data={data} />
    </div>
  )
}
