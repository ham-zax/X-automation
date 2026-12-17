import { useState } from 'react'
import { useDraftEditor, useQueueAction } from '../../api/client'
import {
  Badge,
  Disclosure,
  Error,
  Loading,
  Notice,
  Pending,
  formatDateTime,
} from '../../components/primitives'
import { DraftEditor } from './DraftEditor'
import { GrowthFitPanel } from './GrowthFitPanel'

export function DraftPage({ draftId }: { draftId: number }) {
  const [editorBlocked, setEditorBlocked] = useState(false)
  const { data, isLoading, error, refetch } = useDraftEditor(Number.isFinite(draftId) ? draftId : null)
  const review = useQueueAction('review')
  const approve = useQueueAction<{ key: string; reviewRevision: string }>('approve')

  if (isLoading) {
    return <Loading message="Loading draft..." />
  }

  if (error) {
    return <Error message={error.message} onRetry={() => refetch()} />
  }

  if (!data) {
    return <Error message="That draft is no longer available." />
  }

  const { flags, schedule, queueItem, reviewRevision, backgroundPublication } = data
  const approvalNote = backgroundPublication === 'configured'
    ? 'Background posting is enabled. A scheduled cycle may publish this exact draft if it is due and the API verifies the configured account.'
    : backgroundPublication === 'unavailable'
      ? 'Background posting is requested, but the configured API cannot publish this draft right now.'
      : backgroundPublication === 'off'
        ? 'Background posting is off right now. Approval may be used if it is enabled later.'
        : 'Verify publishing settings before relying on background publication.'
  const isReply = flags.engagementReply
  const actionError = (review.isError && review.error.message) || (approve.isError && approve.error.message) || null

  return (
    <div className="mx-auto max-w-[1040px] space-y-6">
      <div>
        <a href={isReply ? (queueItem ? `#/conversations/${encodeURIComponent(queueItem.candidateKey)}` : '#/conversations') : '#/create'} className="text-sm font-medium text-slate-500 hover:text-slate-700">
          ← {isReply ? 'Back to conversations' : 'Back to Posts'}
        </a>
      </div>

      <div className="operator-surface p-5 sm:p-6" data-tone="ai">
        <Disclosure summary={`Audience fit · ${data.growthFit.allowed ? 'within your topics' : 'needs attention'}`} defaultOpen={!data.growthFit.allowed}>
          <GrowthFitPanel
            growthFit={data.growthFit}
            queueItemId={queueItem?.id ?? null}
            readOnly={flags.readOnly || Boolean(queueItem?.humanApprovedAt)}
          />
        </Disclosure>
        <div className="mt-5"><DraftEditor key={data.draft.id} data={data} blocked={review.isPending || approve.isPending} onStateChange={setEditorBlocked} /></div>

        <div className="mt-6 space-y-3 border-t border-slate-100 pt-5">
          {editorBlocked && <Notice tone="warning" title="Save changes before review">Finish saving the editor changes before checking readiness or approving the saved text.</Notice>}
          {flags.canApproveReply && (
            <Notice tone="success" title="Ready for exact-reply approval">
              Use the conversation view to approve this exact text and reply target without sending anything.
              {queueItem && (
                <a href={`#/conversations/${encodeURIComponent(queueItem.candidateKey)}`} className="mt-2 inline-block text-sm font-semibold text-indigo-700 underline">Go to conversation →</a>
              )}
            </Notice>
          )}

          {flags.approvedReplyReadyForBrowser && (
            <Notice tone="success" title="Approved — not sent yet">
              The approval records the exact reply text and target. It has not been sent.
              {queueItem && (
                <a href={`#/conversations/${encodeURIComponent(queueItem.candidateKey)}`} className="mt-2 inline-block text-sm font-semibold text-indigo-700 underline">Go to conversation →</a>
              )}
            </Notice>
          )}

          {flags.replyApprovalNeedsReview && (
            <Notice tone="warning" title="Review this reply again">The previous approval does not match the current text and target. Check readiness to review it again.</Notice>
          )}
          {flags.canReview && (
            <div>
              <button
                onClick={() => review.mutate({ key: data.candidate.key })}
                disabled={editorBlocked || review.isPending || approve.isPending}
                className="action-button" data-variant="secondary"
              >
                {review.isPending ? 'Checking…' : queueItem?.status === 'needs_review' ? 'Recheck readiness' : 'Check readiness'}
              </button>
              <div className="mt-1 text-xs text-slate-500">This checks whether the current draft is ready for human approval. It does not publish anything.</div>
            </div>
          )}

          {flags.canApprove && reviewRevision && (
            <div className="operator-surface p-4" data-tone="success">
              {approve.isPending ? (
                <Pending label="Approving…" />
              ) : (
                <button
                  disabled={editorBlocked || review.isPending}
                  onClick={() => approve.mutate({ key: data.candidate.key, reviewRevision })}
                  className="action-button" data-variant="success"
                >
                  Approve for publishing
                </button>
              )}
              <div className="mt-1 text-xs text-slate-600">
                This approves the version shown here; it does not publish it now. {approvalNote}
              </div>
            </div>
          )}

          {flags.approvedMainFeed && (
            <Notice tone="success" title="Approved — not published yet">
              {schedule ? (
                <>
                  {' '}Recommended publishing time:{' '}
                  {schedule.recommendedAt == null ? 'not ready yet' : formatDateTime(schedule.recommendedAt)}.
                </>
              ) : null}
              {' '}The publishing plan lives in <a href="#/create" className="underline">Posts</a>.
            </Notice>
          )}

          {queueItem?.publishedAt && (
            <Notice tone="neutral" title="Published">
              {formatDateTime(queueItem.publishedAt)}
              {queueItem.outputUrl && <> · <a href={queueItem.outputUrl} target="_blank" rel="noopener noreferrer" className="text-sky-700 hover:underline">view post ↗</a></>}
            </Notice>
          )}

          {queueItem?.publishError && (
            <Notice tone="danger" title="A publishing attempt failed">{queueItem.publishError} The item remains inspectable for a human decision.</Notice>
          )}
        </div>

        {schedule && flags.approvedMainFeed && (
          <Disclosure summary="Publishing plan details" defaultOpen>
            <div className="text-sm text-slate-700">
              Recommended: {schedule.recommendedAt == null ? 'not ready yet' : formatDateTime(schedule.recommendedAt)}
              {schedule.manualOnly ? ' · repost via browser-agent or manual action' : ''}
              {schedule.scheduleSource === 'human' ? ' · you chose this time' : ''}
            </div>
            <div className="mt-1 text-xs text-slate-500">{schedule.reason}</div>
            <div className="mt-2"><Badge tone={schedule.eligible ? 'success' : 'warning'}>{schedule.eligible ? 'Ready' : 'Not ready'}</Badge></div>
          </Disclosure>
        )}
      </div>

      {actionError && (
        <Notice tone="danger" title="Action failed">{actionError}</Notice>
      )}
    </div>
  )
}
