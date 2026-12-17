export type BackgroundPublication = 'off' | 'configured' | 'unavailable' | null

export function backgroundPublicationCopy(value: BackgroundPublication) {
  if (value === 'configured') {
    return { tone: 'info', label: 'Official API configured', detail: 'A later cycle may publish this approved version when it is due and the account has been verified.' } as const
  }
  if (value === 'unavailable') {
    return { tone: 'warning', label: 'Requested, not available', detail: 'The official API cannot publish this draft with the current configuration.' } as const
  }
  if (value === 'off') {
    return { tone: 'neutral', label: 'Background posting off', detail: 'Nothing is sent in the background while it is off. This approval can still be used if it is enabled later.' } as const
  }
  return { tone: 'warning', label: 'Background status unknown', detail: 'Check publishing settings before relying on background posting.' } as const
}

export function approvalInterruption(code?: string) {
  if (code === 'APPROVAL_CONFLICT') {
    return {
      title: 'The saved version changed',
      detail: 'Approval was stopped. Load the latest draft and review the exact text again.',
      action: 'Load latest draft',
    }
  }
  if (code === 'REQUEST_TIMEOUT') {
    return {
      title: 'Approval status unknown',
      detail: 'The request may have completed. Check the saved status before trying again.',
      action: 'Check saved status',
    }
  }
  return null
}

export function draftLifecycle(status: string | null | undefined, readOnly: boolean) {
  if (status === 'unresolved') return 'uncertain'
  if (status === 'publishing') return 'publishing'
  return readOnly ? 'published' : 'editable'
}

export function savedReviewUnits(body: string, threadParts: readonly string[], pipeline: string) {
  return pipeline === 'thread' ? threadParts : [body]
}

export function countUnknownPosts(sections: readonly { id: string; items: readonly unknown[] }[]) {
  return sections.find(section => section.id === 'unresolved')?.items.length ?? 0
}
