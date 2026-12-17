import { useState } from 'react'
import { ApiError, useDraftEditor, useQueueAction } from '../../api/client'
import {
  Badge,
  Disclosure,
  Error,
  Loading,
  Notice,
  Pending,
  formatDateTime,
} from '../../components/primitives'
import { ApprovalInterruptionNotice } from './ApprovalInterruptionNotice'
import { DraftEditor } from './DraftEditor'
import { GrowthFitPanel } from './GrowthFitPanel'
import { approvalInterruption, backgroundPublicationCopy, savedReviewUnits } from './postReviewView'

export function DraftPage({ draftId }: { draftId: number }) {
  const [editorBlocked, setEditorBlocked] = useState(false)
  const { data, isLoading, isFetching, error, refetch } = useDraftEditor(Number.isFinite(draftId) ? draftId : null)
  const review = useQueueAction('review')
  const approve = useQueueAction<{ key: string; reviewRevision: string }>('approve')
  const approvalErrorCode = approve.error instanceof ApiError ? approve.error.code : undefined
  const interruption = approvalInterruption(approvalErrorCode)

  async function checkLatestDraft() {
    const latest = await refetch()
    if (latest.isSuccess) approve.reset()
  }

  if (isLoading) {
    return <Loading message="Loading draft..." />
  }

  if (error && !data) {
    return <Error message={error.message} onRetry={() => refetch()} />
  }

  if (!data) {
    return <Error message="That draft is no longer available." />
  }

  const { flags, schedule, queueItem, reviewRevision, backgroundPublication } = data
  const background = backgroundPublicationCopy(backgroundPublication)
  const isReply = flags.engagementReply
  const actionError = (review.isError && review.error.message) || (!interruption && approve.isError && approve.error.message) || null
  const savedUnits = savedReviewUnits(data.draft.body, data.draft.threadParts || [], data.pipeline)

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
          {error && <Notice tone="warning" title="Could not check the latest draft">The editor is showing the last loaded version. <button type="button" onClick={checkLatestDraft} className="font-semibold underline">Refresh draft</button></Notice>}
          {editorBlocked && <Notice tone="warning" title="Save changes before review">Finish saving the editor changes before checking readiness or approving the saved text.</Notice>}
          <ApprovalInterruptionNotice code={approvalErrorCode} refreshing={isFetching} disabled={editorBlocked} onRefresh={checkLatestDraft} />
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
                disabled={editorBlocked || isFetching || review.isPending || approve.isPending || Boolean(interruption)}
                className="action-button" data-variant="secondary"
              >
                {review.isPending ? 'Checking…' : queueItem?.status === 'needs_review' ? 'Recheck readiness' : 'Check readiness'}
              </button>
              <div className="mt-1 text-xs text-slate-500">This checks whether the current draft is ready for human approval. It does not publish anything.</div>
            </div>
          )}

          {flags.canApprove && reviewRevision && (
            <section aria-labelledby="exact-approval-title" className="operator-surface space-y-3 p-4" data-tone="success">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 id="exact-approval-title" className="text-base font-semibold text-slate-900">Approve the saved version</h2>
                  <p id="exact-approval-help" className="mt-1 text-sm text-slate-600">Approval records this exact text and any attached media. It does not publish now.</p>
                </div>
                <Badge tone={background.tone}>{background.label}</Badge>
              </div>
              <p className="text-sm text-slate-600">{background.detail}</p>
              <Disclosure summary={data.pipeline === 'thread' ? 'Review saved thread parts' : 'Review saved text'} defaultOpen>
                <ol className="space-y-2">
                  {savedUnits.map((text, index) => (
                    <li key={index} className="break-words rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-800">
                      {data.pipeline === 'thread' && <div className="mb-1 text-xs font-semibold text-slate-500">Part {index + 1}</div>}
                      <p className="whitespace-pre-wrap">{text}</p>
                    </li>
                  ))}
                </ol>
                {data.pipeline === 'quote' && data.candidate.url && (
                  <a href={data.candidate.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-semibold underline">Review the quoted source ↗</a>
                )}
              </Disclosure>
              {approve.isPending ? <Pending label="Approving the saved version…" /> : (
                <button
                  type="button"
                  disabled={editorBlocked || isFetching || Boolean(error) || review.isPending || Boolean(interruption)}
                  onClick={() => approve.mutate({ key: data.candidate.key, reviewRevision })}
                  aria-describedby="exact-approval-help"
                  className="action-button" data-variant="success"
                >
                  Approve saved version
                </button>
              )}
            </section>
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
            <Notice tone={queueItem.status === 'unresolved' ? 'warning' : 'danger'} title={queueItem.status === 'unresolved' ? 'Recorded attempt details' : 'Publication did not complete'}>
              {queueItem.publishError}
            </Notice>
          )}
        </div>

        {schedule && flags.approvedMainFeed && (
          <Disclosure summary="Publishing plan details" defaultOpen>
            <div className="text-sm text-slate-700">
              Recommended: {schedule.recommendedAt == null ? 'not ready yet' : formatDateTime(schedule.recommendedAt)}
              {schedule.manualOnly ? ' · manual repost' : ''}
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
