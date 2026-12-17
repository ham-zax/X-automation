import { useGrowthOperator } from '../../api/client'
import { Badge, Disclosure, Notice, formatDateTime } from '../../components/primitives'
import { lastActionSummary, operatorStatusView } from './operatorStatus'

export function OperatorOverview() {
  const operator = useGrowthOperator()
  const readiness = operator.data?.readiness
  const view = readiness ? operatorStatusView(readiness) : null
  const refreshFailed = Boolean(operator.error)
  const lastRun = readiness?.lastRun
  const rows = view ? [
    { name: 'Growth Operator permission', status: view.permission, clock: '' },
    { name: 'Agent activity', status: view.agent, clock: 'Last report' },
    { name: 'Growth Run schedule', status: view.schedule, clock: view.schedule.label === 'Problem reported' ? 'Last check' : 'Reported wake' },
    { name: 'Background publishing', status: view.publishing, clock: '' },
  ] : []

  return (
    <section className="operator-surface operator-overview" aria-labelledby="operator-overview-title">
      <div className="operator-overview-heading">
        <div>
          <h2 id="operator-overview-title">Operator status</h2>
          <p>Permission, agent activity, and publishing are separate. Use this report to see which is available.</p>
          {view?.checkedAt && (
            <p className="text-xs" role="status">{refreshFailed ? 'Showing last available report' : 'Last checked'} · {formatDateTime(view.checkedAt)}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="action-button" disabled={operator.isFetching} onClick={() => void operator.refetch()}>
            {operator.isFetching ? 'Checking…' : refreshFailed ? 'Retry status' : 'Refresh status'}
          </button>
          <a href="#/settings/growth-operator" className="action-button">Delegation settings</a>
        </div>
      </div>

      {refreshFailed && (
        <div role="status" className="mt-4">
          <Notice tone="warning" title={view ? 'Could not refresh operator status' : 'Operator status unavailable'}>
            {view ? 'The details below are from the last report, not a current check.' : 'Planning can continue, but current readiness could not be verified.'}
          </Notice>
        </div>
      )}

      {!view && !refreshFailed && <p role="status" className="mt-4 text-sm text-slate-600">Checking operator status…</p>}

      {view && (
        <>
          {view.concerns.length > 0 && (
            <div className="mt-4">
              <Notice tone="warning" title="Needs a closer look">
                <ul className="space-y-3">
                  {view.concerns.map(item => (
                    <li key={item.title} className="space-y-0.5">
                      <strong>{item.title}</strong>
                      <p>{item.detail}</p>
                      {item.href && <a href={item.href} className="inline-block font-semibold underline">{item.link}</a>}
                    </li>
                  ))}
                </ul>
              </Notice>
            </div>
          )}

          <dl className="operator-state-cards mt-4" aria-label="Reported operator state">
            {rows.map(({ name, status, clock }) => (
              <div key={name} className="operator-state-card">
                <dt>{name}</dt>
                <dd className="mt-2 space-y-2">
                  <Badge tone={status.tone}>{status.label}</Badge>
                  <p>{status.detail}</p>
                  {status.at && <p className="operator-state-clock">{clock} · {formatDateTime(status.at)}</p>}
                </dd>
              </div>
            ))}
          </dl>

          <Disclosure summary="Evidence and last run" className="mt-4 border-t border-slate-200 pt-2">
            <dl className="grid gap-4 text-sm text-slate-600 sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-slate-900">X account evidence</dt>
                <dd className="mt-1">
                  <Badge tone={view.evidence.tone}>{view.evidence.label}</Badge>
                  <p className="mt-1">{view.evidence.detail}</p>
                  {view.evidence.at && <p className="mt-1 text-xs">Observed {formatDateTime(view.evidence.at)}</p>}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-900">Background check</dt>
                <dd className="mt-1">
                  {view.backgroundCheckAt ? formatDateTime(view.backgroundCheckAt) : 'No background check recorded'}
                  {view.backgroundCheckAt && view.backgroundStale && <p className="mt-1">No recent check has been recorded.</p>}
                  <p className="mt-1">{view.open} open · {view.unknown} unresolved attempts</p>
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-900">Last recorded run</dt>
                <dd className="mt-1">
                  {lastRun ? lastActionSummary(lastRun.actions) : 'No completed run recorded'}
                  {lastRun?.finishedAt && <p className="mt-1 text-xs">{formatDateTime(lastRun.finishedAt)}</p>}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-900">Reply budget</dt>
                <dd className="mt-1">
                  {readiness?.permission.autonomousReply.remainingBudget == null
                    ? 'No remaining budget reported'
                    : `${readiness.permission.autonomousReply.remainingBudget} remaining`}
                </dd>
              </div>
            </dl>
          </Disclosure>
        </>
      )}
    </section>
  )
}
