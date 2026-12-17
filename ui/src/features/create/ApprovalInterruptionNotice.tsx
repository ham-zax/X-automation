import { useEffect, useRef } from 'react'
import { approvalInterruption } from './postReviewView'

export function ApprovalInterruptionNotice({
  code,
  refreshing,
  disabled,
  onRefresh,
}: {
  code?: string
  refreshing: boolean
  disabled: boolean
  onRefresh: () => void
}) {
  const message = approvalInterruption(code)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (approvalInterruption(code)) panelRef.current?.focus()
  }, [code])

  if (!message) return null
  return (
    <div ref={panelRef} tabIndex={-1} role="alert" className="notice" data-tone="warning">
      <div className="notice-title">{message.title}</div>
      <p className="notice-body">{message.detail}</p>
      <button type="button" className="action-button mt-3" disabled={refreshing || disabled} onClick={onRefresh}>
        {refreshing ? 'Checking…' : message.action}
      </button>
    </div>
  )
}
