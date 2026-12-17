import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  useBehaviorSelect,
  useDraftAction,
  useDraftMediaRemove,
  useDraftMediaUpload,
  useSession,
  type BehaviorDecision,
  type DraftEditorData,
  type GrowthPackagingReview,
} from '../../api/client'
import {
  Badge,
  Disclosure,
  GatePanel,
  Notice,
  Pending,
  QualityBreakdown,
  TechnicalDetails,
  useDebounced,
} from '../../components/primitives'
import { useUnsavedChanges } from '../../router'
import { WritingApproachPanel } from './WritingApproachPanel'
import { draftLifecycle, savedReviewUnits } from './postReviewView'

const MEDIA_TYPE_OPTIONS = [
  ['none', 'No visual'],
  ['screenshot', 'Screenshot'],
  ['chart', 'Chart'],
  ['code', 'Code sample'],
  ['diagram', 'Diagram'],
] as const

interface PreviewResult {
  score: number
  gatesView: { passed: boolean; approvalFailures: { message: string }[]; warnings: { message: string }[] }
  breakdown: Record<string, number>
  weightedLength: number | null
  growthPackaging: GrowthPackagingReview | null
}

function displayRiskFlags(flags: string[], growthFitAllowed: boolean): string {
  return flags
    .filter((flag) => !(growthFitAllowed && /^weak niche fit\.?$/i.test(flag.trim())))
    .join(' · ')
}

function GrowthPackagingPanel({ review }: { review: GrowthPackagingReview | null }) {
  if (!review) return null
  const rows = [
    ['Stopping power', review.items.stoppingPower],
    ['Reader payoff', review.items.readerPayoff],
    ['Distribution leverage', review.items.distributionLeverage],
    ['Source / action path', review.items.sourceActionPath],
    ['Interaction opening', review.items.interactionOpening],
    ['Media opportunity', review.items.mediaOpportunity],
    ['Strategy state', review.items.strategyState],
  ] as const
  return (
    <Disclosure
      summary={`Growth packaging · ${review.ready ? 'ready' : `${review.blockers.length} blocker${review.blockers.length === 1 ? '' : 's'}`}`}
      className="operator-surface compact-disclosure p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm text-slate-600">Reader payoff and distribution packaging, separate from writing correctness.</div>
        <Badge tone={review.ready ? 'success' : 'warning'}>{review.ready ? 'Ready' : 'Needs work'}</Badge>
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {rows.map(([label, item]) => (
          <div key={label} className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-xs text-slate-800">{label}</strong>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{item.status.replaceAll('_', ' ')}</span>
            </div>
            <div className="mt-1 text-xs leading-5 text-slate-600">{item.detail}</div>
          </div>
        ))}
      </div>
      {review.blockers.length > 0 && (
        <div className="mt-3">
          <Notice tone="danger" title="Approval blockers">
            <ul className="list-disc space-y-1 pl-5">
              {review.blockers.map((blocker) => <li key={blocker.code}>{blocker.message}</li>)}
            </ul>
          </Notice>
        </div>
      )}
    </Disclosure>
  )
}

function humanizeBehaviorValue(value: string | null | undefined): string {
  if (!value) return 'Not selected'
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function BehaviorPanel({ data, readOnly, onStateChange }: { data: DraftEditorData; readOnly: boolean; onStateChange: (dirty: boolean, pending: boolean) => void }) {
  const session = useSession()
  const selectBehavior = useBehaviorSelect()
  const current = useMemo<BehaviorDecision | null>(() => {
    const queueBehavior = data.queueItem?.behavior
    if (queueBehavior?.decision === 'ACT') return queueBehavior
    const draftBehavior = data.draft.behavior || data.draft.editor?.behavior
    return draftBehavior?.decision === 'ACT' ? draftBehavior : null
  }, [data])
  const options = session.data?.labels.behavior
  const purposes = options?.purposes || ['technical_value', 'profile_proof', 'discovery', 'relationship', 'support', 'celebration', 'humor', 'taste', 'judgment', 'learning', 'correction', 'de_escalation', 'social_presence']
  const modes = options?.socialModes || ['builder', 'experimenter', 'explainer', 'curious_peer', 'enthusiast', 'skeptic', 'opinionated_peer', 'taste_maker', 'supporter', 'humorist', 'listener', 'personal_update']
  const affects = options?.affectStrategies || ['neutral', 'match', 'amplify', 'contrast', 'de_escalate', 'bridge', 'reward', 'energize', 'understate']
  const affectSources = options?.affectProvenance || ['none', 'known', 'inferred', 'strategic']
  const depths = options?.informationDepths || ['social_only', 'judgment', 'compact_reason', 'technical_explanation', 'reusable_artifact']
  const stages = options?.conversationStages || ['initial', 'reciprocal', 'ongoing', 'familiar', 'self_extension']

  const [primaryPurpose, setPrimaryPurpose] = useState(current?.primaryPurpose || 'technical_value')
  const [secondaryPurposes, setSecondaryPurposes] = useState<string[]>(current?.secondaryPurposes || [])
  const [socialMode, setSocialMode] = useState(current?.socialMode || 'explainer')
  const [affectStrategy, setAffectStrategy] = useState(current?.affectStrategy || 'neutral')
  const [affectProvenance, setAffectProvenance] = useState(current?.affectProvenance || 'none')
  const [informationDepth, setInformationDepth] = useState(current?.informationDepth || 'compact_reason')
  const [conversationStage, setConversationStage] = useState(current?.conversationStage || 'initial')
  const [reasonToExist, setReasonToExist] = useState(current?.reasonToExist || data.queueItem?.routingReason || '')
  const [saved, setSaved] = useState(false)
  const [dirty, setDirty] = useState(false)
  useEffect(() => { onStateChange(dirty, selectBehavior.isPending) }, [dirty, selectBehavior.isPending, onStateChange])

  useEffect(() => {
    if (dirty || selectBehavior.isPending) return
    setPrimaryPurpose(current?.primaryPurpose || 'technical_value')
    setSecondaryPurposes(current?.secondaryPurposes || [])
    setSocialMode(current?.socialMode || 'explainer')
    setAffectStrategy(current?.affectStrategy || 'neutral')
    setAffectProvenance(current?.affectProvenance || 'none')
    setInformationDepth(current?.informationDepth || 'compact_reason')
    setConversationStage(current?.conversationStage || 'initial')
    setReasonToExist(current?.reasonToExist || data.queueItem?.routingReason || '')
    setSaved(false)
    // Preserve local behavior edits until the next authoritative response.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, data.queueItem?.routingReason])

  const toggleSecondary = (purpose: string) => {
    setSaved(false); setDirty(true)
    setSecondaryPurposes((values) => values.includes(purpose)
      ? values.filter((value) => value !== purpose)
      : [...values, purpose])
  }

  const saveBehavior = () => {
    if (!reasonToExist.trim() || !data.queueItem) return
    selectBehavior.mutate({
      key: data.draft.candidateKey,
      behavior: {
        decision: 'ACT',
        pipeline: data.pipeline,
        primaryPurpose,
        secondaryPurposes: secondaryPurposes.filter((purpose) => purpose !== primaryPurpose),
        socialMode,
        affectStrategy,
        affectProvenance,
        informationDepth,
        conversationStage,
        reasonToExist: reasonToExist.trim(),
        selectionSource: 'human',
        personaModelVersion: current?.personaModelVersion || '',
        provenance: current?.provenance
          ? { ...current.provenance, ownerFactsAllowed: false, ownerExperienceAllowed: false }
          : {},
        selectedAt: Date.now(),
      },
    }, { onSuccess: () => { setSaved(true); setDirty(false) } })
  }

  if (readOnly) {
    return (
      <Disclosure summary={`Purpose & voice · ${humanizeBehaviorValue(current?.primaryPurpose)} · ${humanizeBehaviorValue(current?.socialMode)} · ${humanizeBehaviorValue(current?.informationDepth)}`}>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Purpose</dt><dd className="mt-1 text-slate-800">{humanizeBehaviorValue(current?.primaryPurpose)}</dd></div>
          <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Mode</dt><dd className="mt-1 text-slate-800">{humanizeBehaviorValue(current?.socialMode)}</dd></div>
          <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Affect</dt><dd className="mt-1 text-slate-800">{humanizeBehaviorValue(current?.affectStrategy)} ({humanizeBehaviorValue(current?.affectProvenance)})</dd></div>
          <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Depth</dt><dd className="mt-1 text-slate-800">{humanizeBehaviorValue(current?.informationDepth)}</dd></div>
          <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Conversation</dt><dd className="mt-1 text-slate-800">{humanizeBehaviorValue(current?.conversationStage)}</dd></div>
          <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-400">Persona</dt><dd className="mt-1 text-slate-800">{current?.personaModelVersion || data.draft.personaModelVersion || 'Legacy / unknown'}</dd></div>
        </dl>
        <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm leading-6 text-slate-700">{current?.reasonToExist || 'No behavior rationale was recorded.'}</div>
      </Disclosure>
    )
  }

  return (
    <fieldset disabled={selectBehavior.isPending} className="min-w-0">
    <Disclosure summary={`Purpose & voice · ${humanizeBehaviorValue(primaryPurpose)} · ${humanizeBehaviorValue(socialMode)} · ${humanizeBehaviorValue(informationDepth)}`}>
      <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
        <div className="text-sm font-semibold text-slate-900">Choose the act before editing the prose</div>
        <p className="mt-1 text-sm leading-6 text-slate-600">Every action needs a purpose. A social-only reply may be complete; a technical correction still needs evidence. Saving a change invalidates stale review gates but does not approve or publish.</p>
        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm font-medium text-slate-700">Primary purpose
            <select value={primaryPurpose} onChange={(event) => { setPrimaryPurpose(event.target.value); setSaved(false); setDirty(true) }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {purposes.map((value) => <option key={value} value={value}>{humanizeBehaviorValue(value)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Social mode
            <select value={socialMode} onChange={(event) => { setSocialMode(event.target.value); setSaved(false); setDirty(true) }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {modes.map((value) => <option key={value} value={value}>{humanizeBehaviorValue(value)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Information depth
            <select value={informationDepth} onChange={(event) => { setInformationDepth(event.target.value); setSaved(false); setDirty(true) }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {depths.map((value) => <option key={value} value={value}>{humanizeBehaviorValue(value)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Affect strategy
            <select value={affectStrategy} onChange={(event) => {
              const value = event.target.value
              setAffectStrategy(value)
              if (value !== 'neutral' && affectProvenance === 'none') setAffectProvenance('strategic')
              if (value === 'neutral' && affectProvenance === 'strategic') setAffectProvenance('none')
              setSaved(false); setDirty(true)
            }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {affects.map((value) => <option key={value} value={value}>{humanizeBehaviorValue(value)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Affect provenance
            <select value={affectProvenance} onChange={(event) => { setAffectProvenance(event.target.value); setSaved(false); setDirty(true) }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {affectSources.map((value) => <option key={value} value={value}>{humanizeBehaviorValue(value)}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Conversation stage
            <select value={conversationStage} onChange={(event) => { setConversationStage(event.target.value); setSaved(false); setDirty(true) }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              {stages.map((value) => <option key={value} value={value}>{humanizeBehaviorValue(value)}</option>)}
            </select>
          </label>
        </div>
        <label className="mt-4 block text-sm font-medium text-slate-700">Reason to exist
          <textarea value={reasonToExist} onChange={(event) => { setReasonToExist(event.target.value); setSaved(false); setDirty(true) }} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" placeholder="Why this exact action belongs in this exact context" />
        </label>
        <div className="mt-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Secondary purposes</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {purposes.filter((purpose) => purpose !== primaryPurpose).map((purpose) => {
              const selected = secondaryPurposes.includes(purpose)
              return (
                <button key={purpose} type="button" onClick={() => toggleSecondary(purpose)} className={`rounded-full border px-3 py-1 text-xs font-medium ${selected ? 'border-indigo-400 bg-indigo-100 text-indigo-800' : 'border-slate-200 bg-white text-slate-600'}`}>
                  {humanizeBehaviorValue(purpose)}
                </button>
              )
            })}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={saveBehavior} disabled={!data.queueItem || !reasonToExist.trim() || selectBehavior.isPending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {selectBehavior.isPending ? 'Saving behavior…' : 'Save behavior'}
          </button>
          <span className="text-xs text-slate-500">Persona: {current?.personaModelVersion || data.draft.personaModelVersion || 'active model on save'}</span>
          {saved && <span className="text-xs font-semibold text-emerald-700">Behavior saved; review gates reset.</span>}
          {selectBehavior.error && <span className="text-xs text-red-700">{selectBehavior.error.message}</span>}
        </div>
      </div>
    </Disclosure>
    </fieldset>
  )
}

export function DraftEditor({ data, blocked = false, onStateChange }: { data: DraftEditorData; blocked?: boolean; onStateChange?: (blocked: boolean) => void }) {
  const { draft, pipeline, flags } = data
  const isThread = pipeline === 'thread'
  const readOnly = flags.readOnly
  const lifecycle = draftLifecycle(data.queueItem?.status, readOnly)
  const heading = lifecycle === 'uncertain' ? 'Publication outcome unknown'
    : lifecycle === 'publishing' ? 'Publication in progress'
    : readOnly ? (flags.engagementReply ? 'Sent reply' : 'Published post')
    : flags.engagementReply ? 'Edit reply' : isThread ? 'Edit thread' : 'Edit post'
  const editorMeta = (draft.editor || {}) as {
    decision?: string
    riskFlags?: string[]
    semanticAnchors?: string[]
    evidenceUsed?: string[]
    operatorContext?: string
    ownerEvidence?: {
      factsConfirmed?: boolean
      experienceConfirmed?: boolean
      claimSummary?: string
      attestedBy?: string
      attestedAt?: number
      textHash?: string
    }
    media?: {
      required?: boolean
      type?: string
      reason?: string
      source?: string
      altText?: string
      attachment?: { fileName?: string; mimeType?: string; size?: number; attachedAt?: number; provenance?: string }
    }
  }

  const editRevision = useRef(draft.updatedAt)
  const [body, setBody] = useState(draft.body)
  const [threadParts, setThreadParts] = useState<string[]>(draft.threadParts?.length ? draft.threadParts : ['', ''])
  const [operatorContext, setOperatorContext] = useState(editorMeta.operatorContext || '')
  const [contextDirty, setContextDirty] = useState(false)
  const [ownerEvidenceConfirmed, setOwnerEvidenceConfirmed] = useState(Boolean(editorMeta.ownerEvidence?.experienceConfirmed))
  const [ownerEvidenceNote, setOwnerEvidenceNote] = useState(editorMeta.ownerEvidence?.claimSummary || '')
  const [mediaRequired, setMediaRequired] = useState(Boolean(editorMeta.media?.required))
  const [mediaType, setMediaType] = useState(editorMeta.media?.type || 'none')
  const [mediaReason, setMediaReason] = useState(editorMeta.media?.reason || '')
  const [mediaSource, setMediaSource] = useState(editorMeta.media?.source || '')
  const [mediaAltText, setMediaAltText] = useState(editorMeta.media?.altText || '')
  const [dirty, setDirty] = useState(false)
  const [generationOutcome, setGenerationOutcome] = useState<{ decision: string; riskFlags: string[] } | null>(null)

  const [behaviorDirty, setBehaviorDirty] = useState(false)
  const [behaviorPending, setBehaviorPending] = useState(false)
  const handleBehaviorState = useCallback((dirty: boolean, pending: boolean) => {
    setBehaviorDirty(dirty)
    setBehaviorPending(pending)
  }, [])
  const [generating, setGenerating] = useState(false)
  useEffect(() => {
    if (dirty || contextDirty) return
    editRevision.current = draft.updatedAt
    setBody(draft.body)
    setThreadParts(draft.threadParts?.length ? draft.threadParts : ['', ''])
    setOperatorContext(editorMeta.operatorContext || '')
    setOwnerEvidenceConfirmed(Boolean(editorMeta.ownerEvidence?.experienceConfirmed))
    setOwnerEvidenceNote(editorMeta.ownerEvidence?.claimSummary || '')
    setMediaRequired(Boolean(editorMeta.media?.required))
    setMediaType(editorMeta.media?.type || 'none')
    setMediaReason(editorMeta.media?.reason || '')
    setMediaSource(editorMeta.media?.source || '')
    setMediaAltText(editorMeta.media?.altText || '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, dirty, contextDirty])

  const previewPayload = useMemo(() => ({
    ...(isThread ? { threadParts } : { body }),
    confirmOwnerEvidence: ownerEvidenceConfirmed,
    ...(ownerEvidenceNote ? { ownerEvidenceNote } : {}),
    mediaRequired,
    mediaType,
    ...(mediaReason ? { mediaReason } : {}),
    ...(mediaSource ? { mediaSource } : {}),
    ...(mediaAltText ? { mediaAltText } : {}),
  }), [isThread, body, threadParts, ownerEvidenceConfirmed, ownerEvidenceNote, mediaRequired, mediaType, mediaReason, mediaSource, mediaAltText])

  const debouncedPayload = useDebounced(previewPayload, 600)
  const [preview, setPreview] = useState<PreviewResult | null>(null)
  const [previewPending, setPreviewPending] = useState(false)

  const save = useDraftAction(draft.id, 'save')
  const [copyStatus, setCopyStatus] = useState('')
  const saveConflict = save.error instanceof ApiError && save.error.code === 'DRAFT_CONFLICT'
  const generate = useDraftAction(draft.id, 'generate')
  const mediaUpload = useDraftMediaUpload(draft.id)
  const mediaRemove = useDraftMediaRemove(draft.id)
  const previewMutation = useDraftAction(draft.id, 'preview')

  const pending = behaviorPending || generating || save.isPending || generate.isPending || mediaUpload.isPending || mediaRemove.isPending
  const unsaved = dirty || contextDirty || behaviorDirty
  useUnsavedChanges(unsaved || pending)
  useEffect(() => { onStateChange?.(unsaved || pending) }, [unsaved, pending, onStateChange])

  useEffect(() => {
    if (!dirty) {
      setPreview(null)
      return
    }
    let cancelled = false
    setPreviewPending(true)
    previewMutation.mutate(debouncedPayload as never, {
      onSuccess: (result) => {
        if (cancelled) return
        setPreview(result as PreviewResult)
        setPreviewPending(false)
      },
      onError: () => {
        if (!cancelled) setPreviewPending(false)
      },
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedPayload, dirty])

  const gatesView = dirty && preview ? preview.gatesView : data.draft.gatesView ?? data.analysis.gatesView
  const score = dirty && preview ? preview.score : data.draft.qualityScore
  const breakdown = dirty && preview ? preview.breakdown : data.analysis.breakdown
  const growthPackaging = dirty && preview ? preview.growthPackaging : (data.analysis.growthPackaging ?? data.draft.growthPackaging)
  const reviewFailures = [
    ...(gatesView?.approvalFailures || []),
    ...(score < 40 ? [{ message: `Improve the draft before review. Writing quality is ${score}/50; approval requires at least 40/50.` }] : []),
    ...(growthPackaging?.blockers || []),
  ]
  const reviewGates = {
    passed: gatesView?.passed === true && reviewFailures.length === 0,
    approvalFailures: reviewFailures.filter((failure, index) => reviewFailures.findIndex((item) => item.message === failure.message) === index),
    warnings: gatesView?.warnings || [],
  }

  const hasDraftContent = isThread
    ? threadParts.some((part) => String(part || '').trim())
    : Boolean(body.trim())

  const markDirty = () => setDirty(true)
  const markTextDirty = () => {
    setDirty(true)
    setOwnerEvidenceConfirmed(false)
    setCopyStatus('')
  }

  async function copyLocalText() {
    try {
      await navigator.clipboard.writeText(savedReviewUnits(body, threadParts, pipeline).join('\n\n'))
      setCopyStatus('Text copied.')
    } catch {
      setCopyStatus('Clipboard unavailable. Select and copy your text in the editor.')
    }
  }

  const handleSave = () => {
    if (pending || blocked) return
    setCopyStatus('')
    save.mutate({ ...previewPayload, operatorContext, expectedUpdatedAt: editRevision.current }, {
      onSuccess: () => {
        setDirty(false)
        setContextDirty(false)
      },
    })
  }

  const handleGenerate = async () => {
    if (pending || blocked || behaviorDirty) return
    if (dirty && !window.confirm('Regenerate with AI? Your unsaved edits will be replaced by a new generated draft.')) return
    let expectedUpdatedAt = editRevision.current
    setGenerating(true)
    setGenerationOutcome(null)
    if (contextDirty) {
      try {
        const saved = await save.mutateAsync({ operatorContext, expectedUpdatedAt }) as { editor: DraftEditorData }
        expectedUpdatedAt = saved.editor.draft.updatedAt
        setContextDirty(false)
      } catch {
        setGenerating(false)
        return
      }
    }
    generate.mutate({ expectedUpdatedAt }, {
      onSettled: () => setGenerating(false),
      onSuccess: (result) => {
        const generated = result as {
          output?: { decision?: string; riskFlags?: string[] }
          editor?: DraftEditorData | null
        }
        const nextDraft = generated.editor?.draft
        if (nextDraft) {
          const nextEditor = (nextDraft.editor || {}) as typeof editorMeta
          setBody(nextDraft.body)
          setThreadParts(nextDraft.threadParts?.length ? nextDraft.threadParts : ['', ''])
          setOperatorContext(nextEditor.operatorContext || '')
          setOwnerEvidenceConfirmed(Boolean(nextEditor.ownerEvidence?.experienceConfirmed))
          setOwnerEvidenceNote(nextEditor.ownerEvidence?.claimSummary || '')
          setMediaRequired(Boolean(nextEditor.media?.required))
          setMediaType(nextEditor.media?.type || 'none')
          setMediaReason(nextEditor.media?.reason || '')
          setMediaSource(nextEditor.media?.source || '')
          setMediaAltText(nextEditor.media?.altText || '')
        }
        setGenerationOutcome({
          decision: generated.output?.decision || 'POST',
          riskFlags: generated.output?.riskFlags || [],
        })
        setDirty(false)
      },
    })
  }

  return (
    <fieldset disabled={pending || blocked} className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {readOnly ? 'Read-only publication record' : flags.engagementReply ? 'Reply draft' : 'Post draft'}
          </div>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900">{heading}</h1>
          <p className="mt-1 line-clamp-2 text-sm text-slate-500">{data.candidate.title}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span>{data.pipelineLabel}</span>
            <span>·</span>
            <span>{data.queueItem?.statusLabel || draft.status}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.candidate.url && (
            <a
              href={data.candidate.url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Open source ↗
            </a>
          )}
        </div>
      </div>

      {readOnly && (
        <Notice tone={lifecycle === 'uncertain' ? 'warning' : 'neutral'} title="Saved text is locked">
          {lifecycle === 'uncertain'
            ? 'This is what the attempt intended to send, not proof that it appeared on X. Verify the original outcome before taking another action.'
            : lifecycle === 'publishing'
              ? 'This version is being tracked. Do not send it again while the attempt is in progress.'
              : 'This snapshot records what was published and cannot be edited.'}
          {lifecycle === 'published' && data.queueItem?.outputUrl && (
            <> <a href={data.queueItem.outputUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-sky-700 underline">View on X ↗</a></>
          )}
        </Notice>
      )}

      <div>
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="text-base font-semibold text-slate-800">{flags.engagementReply ? 'Reply text' : isThread ? 'Thread parts' : 'Post text'}</div>
          {preview?.weightedLength != null && <span className="text-sm text-slate-500">{preview.weightedLength}/280</span>}
        </div>
        {isThread ? (
          <div className="space-y-4">
            {threadParts.map((part, index) => (
              <div key={index}>
                <label className="mb-2 block text-sm font-medium text-slate-600" htmlFor={`thread-part-${index}`}>Thread part {index + 1}</label>
                <textarea
                  id={`thread-part-${index}`}
                  rows={4}
                  value={part}
                  readOnly={readOnly}
                  onChange={(event) => {
                    markTextDirty()
                    setThreadParts((parts) => parts.map((p, i) => (i === index ? event.target.value : p)))
                  }}
                  className="w-full rounded-xl border border-slate-300 p-4 text-base text-slate-900"
                />
              </div>
            ))}
            {!readOnly && (
              <div className="flex gap-2">
                <button
                  onClick={() => { markTextDirty(); setThreadParts((parts) => parts.length < 6 ? [...parts, ''] : parts) }}
                  disabled={threadParts.length >= 6}
                  className="action-button"
                >Add part</button>
                <button
                  onClick={() => { markTextDirty(); setThreadParts((parts) => parts.length > 2 ? parts.slice(0, -1) : parts) }}
                  disabled={threadParts.length <= 2}
                  className="action-button"
                >Remove last</button>
              </div>
            )}
          </div>
        ) : (
          <textarea
            aria-label={flags.engagementReply ? 'Reply text' : 'Post text'}
            rows={7}
            value={body}
            readOnly={readOnly}
            onChange={(event) => { markTextDirty(); setBody(event.target.value) }}
            placeholder="Generate a draft or edit the final text here."
            className="w-full rounded-xl border border-slate-300 p-4 text-base text-slate-900"
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="max-w-2xl text-sm text-slate-500">
          {!readOnly && (flags.engagementReply
            ? 'Saving changes does not send a reply. Approval records the exact text and target.'
            : 'Saving a draft does not publish it. Review and approval are separate steps.')}
        </div>
        {!readOnly && (
          <div className="flex items-center gap-3">
            {(dirty || contextDirty) ? <span role="status" className="text-xs text-amber-600">Unsaved changes</span> : save.isSuccess && <span role="status" className="text-xs text-emerald-700">Saved</span>}
            <button
              onClick={handleSave}
              disabled={save.isPending || saveConflict || (!dirty && !contextDirty)}
              className="action-button" data-variant="primary"
            >
              {save.isPending ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        )}
      </div>

      {saveConflict ? (
        <Notice tone="warning" title="Your copy was not saved">
          <p role="alert">The saved draft changed while you were editing. Your text is still here. Copy it before reloading the page to review the latest version.</p>
          <button type="button" onClick={copyLocalText} className="action-button mt-3">Copy my text</button>
          {copyStatus && <p role="status" className="mt-2">{copyStatus}</p>}
        </Notice>
      ) : save.isError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{save.error.message}</div>
      )}
      {generate.isError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{generate.error.message}</div>
      )}

      {!readOnly && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-700">Ready for review?</span>
            <Badge tone={reviewGates?.passed ? 'success' : 'warning'}>{dirty && previewPending ? 'Checking…' : reviewGates?.passed ? 'Checks passed' : 'Needs attention'}</Badge>
          </div>
          {reviewGates?.approvalFailures[0] && <p className="text-sm text-slate-600">{reviewGates.approvalFailures[0].message}</p>}
          <Disclosure summary={`Review checks${reviewGates?.approvalFailures.length ? ` · ${reviewGates.approvalFailures.length} to resolve` : ''}`}>
            <GatePanel gates={reviewGates} />
          </Disclosure>
        </div>
      )}

      <WritingApproachPanel
        data={data}
        hasDraftContent={hasDraftContent}
        generating={generate.isPending}
        onGenerate={handleGenerate}
      />

      <Disclosure summary="More options & details" className="operator-surface p-4">
        <div className="space-y-4">
          <BehaviorPanel data={data} readOnly={readOnly} onStateChange={handleBehaviorState} />

          <Disclosure
            summary={`AI context · ${operatorContext.trim() ? 'added' : 'optional'}`}
            className="operator-surface compact-disclosure p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-3xl text-sm text-slate-600">Optional thread details, documentation, corrections, or facts for Writer. Human-supplied; not independently verified.</p>
              <span className="text-xs text-slate-400">{operatorContext.length}/12,000</span>
            </div>
            <textarea
              rows={4}
              value={operatorContext}
              readOnly={readOnly}
              maxLength={12000}
              onChange={(event) => {
                setOperatorContext(event.target.value)
                setContextDirty(true)
              }}
              placeholder="Add missing context before generating…"
              className={`mt-3 w-full px-3 py-2 text-sm ${readOnly ? 'bg-slate-50' : 'bg-white'}`}
            />
            {!readOnly && contextDirty && <div className="mt-2 text-xs text-amber-700">Saved automatically before the next Generate/Regenerate action.</div>}
          </Disclosure>



          {!readOnly && (
            <>
              {generate.isPending && (
                <div className="rounded-lg border border-violet-200 bg-violet-50 p-4">
                  <Pending label="Generating a draft with AI…" />
                </div>
              )}

              {generationOutcome && !generate.isPending && (
                generationOutcome.decision === 'DO_NOT_POST' ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                    <strong>AI caution: review this draft.</strong>
                    <div className="mt-1">{displayRiskFlags(generationOutcome.riskFlags, data.growthFit.allowed) || 'The Writer could not find a useful thesis from the current context.'}</div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                    <strong>Generation completed.</strong> The post text has been updated. Review it before approval.
                  </div>
                )
              )}

              {!generationOutcome && (editorMeta.decision === 'DO_NOT_POST' ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <strong>AI caution: review this draft.</strong>
                  <div className="mt-1">{displayRiskFlags(editorMeta.riskFlags || [], data.growthFit.allowed) || 'The Writer could not find a useful thesis from the current context.'}</div>
                </div>
              ) : (editorMeta.decision || body) ? (
                <div className="text-sm text-slate-500">
                  AI prepared this candidate. Review the exact text and complete the confirmations that apply before approval.
                </div>
              ) : null)}

            </>
          )}

          <Disclosure summary={`Owner facts / experience · ${editorMeta.ownerEvidence?.experienceConfirmed && readOnly ? 'confirmed' : ownerEvidenceConfirmed ? 'confirm on save' : 'not confirmed'}`}>
            {readOnly ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                {editorMeta.ownerEvidence?.experienceConfirmed ? (
                  <>
                    <strong>Human-attested for this exact published text.</strong>
                    <div className="mt-1">{editorMeta.ownerEvidence.claimSummary || 'No note recorded.'}</div>
                  </>
                ) : (
                  <span>No owner factual/experience attestation was recorded for this text.</span>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <label className="flex items-start gap-3 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={ownerEvidenceConfirmed}
                    onChange={(event) => { setOwnerEvidenceConfirmed(event.target.checked); markDirty() }}
                    className="mt-1"
                  />
                  <span>
                    <strong>I confirm that any first-person factual or experience claims in this exact draft are mine and true.</strong>
                    <span className="mt-1 block text-xs leading-5 text-slate-500">Behavior selection cannot grant this authority. Editing the post text clears the confirmation until you attest the new exact text again.</span>
                  </span>
                </label>
                <label className="mt-3 block text-sm text-slate-600">
                  What owner fact or experience is being confirmed?
                  <input
                    value={ownerEvidenceNote}
                    onChange={(event) => { setOwnerEvidenceNote(event.target.value); markDirty() }}
                    maxLength={1000}
                    placeholder="Example: I have used this SDK in my project for two weeks."
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                {ownerEvidenceConfirmed && !ownerEvidenceNote.trim() && (
                  <div className="mt-2 text-xs font-medium text-amber-700">Add a short factual note before saving the attestation.</div>
                )}
              </div>
            )}
          </Disclosure>

          <Disclosure
            summary={`Writing quality · ${score}/50`}
            className="operator-surface compact-disclosure p-4"
          >
            {readOnly ? (
              <div className="text-sm text-slate-600">
                Recorded at completion: <strong>{draft.qualityScore}/50</strong>. This was never a growth or virality prediction.
              </div>
            ) : hasDraftContent
              ? <QualityBreakdown breakdown={breakdown} />
              : <div className="text-sm text-slate-600">Quality feedback appears after AI writes a draft or you start typing.</div>}
            {!readOnly && <div className="mt-2 text-xs text-slate-500">Writing dimensions are normalized to 50. Growth Packaging and Growth fit are separate checks.</div>}
          </Disclosure>

          {!readOnly && <GrowthPackagingPanel review={growthPackaging} />}

          {!readOnly && !flags.engagementReply && (
            <Disclosure summary="Visual plan">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={mediaRequired} onChange={(event) => { markDirty(); setMediaRequired(event.target.checked) }} />
                This post needs a visual before publishing
              </label>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label className="text-sm text-slate-600">
                  Visual type
                  <select value={mediaType} onChange={(event) => { markDirty(); setMediaType(event.target.value) }} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm">
                    {MEDIA_TYPE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="text-sm text-slate-600">
                  Why add it?
                  <input value={mediaReason} onChange={(event) => { markDirty(); setMediaReason(event.target.value) }} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
                </label>
                <label className="text-sm text-slate-600">
                  Source or file reference
                  <input value={mediaSource} onChange={(event) => { markDirty(); setMediaSource(event.target.value) }} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
                </label>
                <label className="text-sm text-slate-600">
                  Description for accessibility
                  <input value={mediaAltText} onChange={(event) => { markDirty(); setMediaAltText(event.target.value) }} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm" />
                </label>
              </div>
              <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-sm font-semibold text-slate-800">Attached image</div>
                <div className="mt-1 text-xs text-slate-500">JPEG, PNG, WebP, or GIF up to 5 MB. The attachment stays local and previewable here. The agent can attach this exact image when publishing through the browser. API publishing does not support images yet.</div>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  disabled={mediaUpload.isPending}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    if (file) mediaUpload.mutate(file)
                    event.currentTarget.value = ''
                  }}
                  className="mt-3 block w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700"
                />
                {mediaUpload.isPending && <div className="mt-2"><Pending label="Attaching image…" /></div>}
                {mediaUpload.error && <div className="mt-2 text-xs text-red-700">{mediaUpload.error.message}</div>}
                {editorMeta.media?.attachment && (
                  <div className="mt-3">
                    <img
                      src={`/api/drafts/${draft.id}/media?v=${editorMeta.media.attachment.attachedAt || 0}`}
                      alt={mediaAltText || 'Attached draft media preview'}
                      className="max-h-72 rounded-lg border border-slate-200 object-contain"
                    />
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span>
                        {editorMeta.media.attachment.fileName || 'Attached image'}
                        {editorMeta.media.attachment.size ? ` · ${(editorMeta.media.attachment.size / 1024).toFixed(0)} KB` : ''}
                        {' · operator upload'}
                      </span>
                      <button
                        type="button"
                        disabled={mediaRemove.isPending}
                        onClick={() => mediaRemove.mutate()}
                        className="font-semibold text-red-600 hover:text-red-700 disabled:opacity-50"
                      >
                        {mediaRemove.isPending ? 'Removing…' : 'Remove image'}
                      </button>
                    </div>
                    {mediaRemove.error && <div className="mt-1 text-xs text-red-700">{mediaRemove.error.message}</div>}
                  </div>
                )}
                {mediaRequired && !editorMeta.media?.attachment && (
                  <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    This visual is required, so approval remains blocked until an image is attached and the visual plan is complete.
                  </div>
                )}
              </div>
            </Disclosure>
          )}

          <Disclosure summary="AI draft details">
            <TechnicalDetails>
              <div><strong>How AI built this draft</strong></div>
              <div className="mt-1"><strong>Key topics:</strong> {(editorMeta.semanticAnchors || []).join(', ') || 'None recorded'}</div>
              <div><strong>Source material used:</strong> {(editorMeta.evidenceUsed || []).join('; ') || 'None recorded'}</div>
              <div><strong>AI decision:</strong> {editorMeta.decision || 'n/a'}</div>
            </TechnicalDetails>
          </Disclosure>

        </div>
      </Disclosure>

      {data.relationship && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
          Talking to <strong>@{data.relationship.username}</strong> · relationship stage {data.relationship.stage.replaceAll('_', ' ')} ·
          {' '}{data.relationship.theirRepliesToUs} prior replies · {data.relationship.meaningfulInteractions} useful interactions
        </div>
      )}
    </fieldset>
  )
}
