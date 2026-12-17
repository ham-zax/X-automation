import { DomainValidationError } from './errors.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeBehaviorDecision } from './behavior.js';
import { applyWriterOutput, buildWriterPacket, createDraftScaffold, scoreDraft } from './drafting.js';
import { sendAutonomousEngagementReply } from './pipeline.js';
import { assessActionRelevance } from './strategy.js';
import { generateWriterOutput } from './writer_runtime.js';
import {
  claimAutonomousReplyDecision,
  getAccountHealthSummary,
  getAutonomousReplyDecisionForTarget,
  getAutonomousReplyGrantState,
  getAutonomousReplyRuntimeState,
  getCandidate,
  getDraftByCandidate,
  getRelationshipProfile,
  hasCandidateAction,
  listAutonomousReplyDecisions,
  listEngagementItems,
  listRecentOurConversationPosts,
  listRecentPublishedContent,
  listRelationshipEvents,
  recordAutonomousReplyDecision,
  runStoreTransaction,
  saveAutonomousReplyGrantState,
  saveAutonomousReplyRuntimeState,
  updateAutonomousReplyDecision,
} from './store.js';

export const AUTONOMOUS_REPLY_SOURCE_CLASSES = Object.freeze(['active', 'momentum', 'normal']);
export const AUTONOMOUS_REPLY_INTENTS = Object.freeze([
  'technical_insight',
  'useful_question',
  'constructive_feedback',
  'caveat_edge_case',
  'verified_correction',
  'comparison',
  'synthesis',
  'resource_pointer',
  'social_reaction',
]);
export const AUTONOMOUS_REPLY_TONES = Object.freeze(['direct', 'warm', 'conversational', 'light_humor', 'dry_wit']);
export const AUTONOMOUS_REPLY_MIN_REFRESH_MINUTES = 5;
const AUTONOMOUS_COLD_PRIORITY_MIN = 25;
const AUTONOMOUS_ACTIVE_PRIORITY_MIN = 25;
const HUMOR_TONES = new Set(['light_humor', 'dry_wit']);

const ARCHETYPE_TO_INTENT = Object.freeze({
  implementation_detail: 'technical_insight',
  benchmark_or_result: 'technical_insight',
  caveat_or_edge_case: 'caveat_edge_case',
  comparison: 'comparison',
  correction: 'verified_correction',
  independent_judgment: 'constructive_feedback',
  informed_question: 'useful_question',
  synthesis: 'synthesis',
  reproduction: 'technical_insight',
  personal_experience: 'technical_insight',
  direct_answer: 'social_reaction',
  direct_technical_answer: 'technical_insight',
  status_response: 'social_reaction',
  agreement: 'social_reaction',
  gratitude: 'social_reaction',
  support: 'social_reaction',
  celebration: 'social_reaction',
  enthusiasm: 'social_reaction',
  humor: 'social_reaction',
  social_observation: 'social_reaction',
  de_escalation: 'social_reaction',
  relationship_callback: 'social_reaction',
});

function boundedReason(code, reason) {
  return { code: String(code || 'UNKNOWN'), reason: String(reason || '').slice(0, 500) };
}

function defaultGrant() {
  return {
    state: 'stopped',
    mode: 'dry_run',
    allowedSources: [...AUTONOMOUS_REPLY_SOURCE_CLASSES],
    allowedIntents: [...AUTONOMOUS_REPLY_INTENTS],
    allowedTones: ['direct', 'warm', 'conversational'],
    humorAllowed: false,
    liveBudget: null,
    budgetUsed: 0,
    refreshMinutes: AUTONOMOUS_REPLY_MIN_REFRESH_MINUTES,
    revision: 0,
    updatedAt: null,
    startedAt: null,
    pausedAt: null,
    stoppedAt: null,
    discoveryWatermarkAt: null,
  };
}

function defaultRuntime() {
  return {
    lastAttemptAt: null,
    lastSuccessfulRefreshAt: null,
    nextExpectedRefreshAt: null,
    lastError: '',
    lastDecisionCounts: { sent: 0, review: 0, skipped: 0 },
  };
}

function enumList(value, allowed, fallback) {
  const input = value === undefined ? fallback : value;
  if (!Array.isArray(input)) throw new DomainValidationError('Autonomous reply selections must be arrays.');
  const selected = [...new Set(input.map((item) => String(item)))];
  const invalid = selected.filter((item) => !allowed.includes(item));
  if (invalid.length) throw new DomainValidationError(`Unsupported autonomous reply selection: ${invalid.join(', ')}.`);
  if (!selected.length) throw new DomainValidationError('Choose at least one autonomous reply option in each enabled category.');
  return selected;
}

function integerBudget(value, fallback = null) {
  if (value === undefined) return fallback;
  if (value === null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new DomainValidationError('Live autonomous reply budget must be a positive whole number.');
  return number;
}

export function getAutonomousReplyGrant() {
  return { ...defaultGrant(), ...(getAutonomousReplyGrantState() || {}) };
}

export function getAutonomousReplyRuntime() {
  return { ...defaultRuntime(), ...(getAutonomousReplyRuntimeState() || {}) };
}

export function configureAutonomousReplyGrant(input = {}, { actor = 'human' } = {}) {
  if (actor !== 'human') throw new DomainValidationError('Autonomous reply configuration requires an explicit human action.');
  return runStoreTransaction(() => configureReplyGrantInTransaction(input));
}

function configureReplyGrantInTransaction(input) {
  const current = getAutonomousReplyGrant();
  const refreshMinutes = input.refreshMinutes === undefined ? current.refreshMinutes : Number(input.refreshMinutes);
  if (!Number.isInteger(refreshMinutes) || refreshMinutes < AUTONOMOUS_REPLY_MIN_REFRESH_MINUTES) {
    throw new DomainValidationError(`Autonomous reply refresh cadence must be at least ${AUTONOMOUS_REPLY_MIN_REFRESH_MINUTES} minutes for the current daemon poll policy.`);
  }
  const nextMode = input.mode === undefined ? current.mode : String(input.mode);
  if (current.state === 'running' && nextMode !== current.mode) {
    throw new DomainValidationError('Pause autonomous replies before changing Dry run / Live mode.');
  }
  const next = {
    ...current,
    mode: nextMode,
    allowedSources: enumList(input.allowedSources, AUTONOMOUS_REPLY_SOURCE_CLASSES, current.allowedSources),
    allowedIntents: enumList(input.allowedIntents, AUTONOMOUS_REPLY_INTENTS, current.allowedIntents),
    allowedTones: enumList(input.allowedTones, AUTONOMOUS_REPLY_TONES, current.allowedTones),
    humorAllowed: input.humorAllowed === undefined ? current.humorAllowed : input.humorAllowed === true,
    liveBudget: integerBudget(input.liveBudget, current.liveBudget),
    refreshMinutes,
    revision: current.revision + 1,
    updatedAt: Date.now(),
  };
  if (!['dry_run', 'live'].includes(next.mode)) throw new DomainValidationError(`Unsupported autonomous reply mode: ${next.mode}.`);
  if (!next.humorAllowed) next.allowedTones = next.allowedTones.filter((tone) => !HUMOR_TONES.has(tone));
  if (!next.allowedTones.length) throw new DomainValidationError('Choose a non-humor tone when humor is disabled.');
  return saveAutonomousReplyGrantState(next);
}

function transitionGrant(action, { actor = 'human' } = {}) {
  if (actor !== 'human') throw new DomainValidationError('Autonomous reply Start/Pause/Stop requires an explicit human action.');
  return runStoreTransaction(() => transitionReplyGrantInTransaction(action));
}

function transitionReplyGrantInTransaction(action) {
  const current = getAutonomousReplyGrant();
  const now = Date.now();
  if (action === 'start') {
    if (current.mode === 'live') {
      if (!Number.isInteger(Number(current.liveBudget)) || Number(current.liveBudget) <= 0) {
        throw new DomainValidationError('Set an explicit positive live safety budget before starting live autonomous replies.');
      }
    }
    const fromStopped = current.state === 'stopped';
    return saveAutonomousReplyGrantState({
      ...current,
      state: 'running',
      budgetUsed: fromStopped ? 0 : Number(current.budgetUsed || 0),
      startedAt: fromStopped ? now : current.startedAt,
      discoveryWatermarkAt: fromStopped ? now : current.discoveryWatermarkAt,
      pausedAt: null,
      stoppedAt: null,
      revision: current.revision + 1,
      updatedAt: now,
    });
  }
  if (action === 'pause') {
    return saveAutonomousReplyGrantState({ ...current, state: 'paused', pausedAt: now, revision: current.revision + 1, updatedAt: now });
  }
  if (action === 'stop') {
    return saveAutonomousReplyGrantState({ ...current, state: 'stopped', stoppedAt: now, pausedAt: null, revision: current.revision + 1, updatedAt: now });
  }
  throw new DomainValidationError(`Unsupported autonomous reply transition: ${action}.`);
}

export function startAutonomousReplies(options = {}) {
  const grant = transitionGrant('start', options);
  saveAutonomousReplyRuntimeState({ ...getAutonomousReplyRuntime(), nextExpectedRefreshAt: null });
  return grant;
}

export function pauseAutonomousReplies(options = {}) {
  const grant = transitionGrant('pause', options);
  saveAutonomousReplyRuntimeState({ ...getAutonomousReplyRuntime(), nextExpectedRefreshAt: null });
  return grant;
}

export function stopAutonomousReplies(options = {}) {
  const grant = transitionGrant('stop', options);
  saveAutonomousReplyRuntimeState({ ...getAutonomousReplyRuntime(), nextExpectedRefreshAt: null });
  return grant;
}

function sourceClassFor(item, candidate) {
  const persisted = String(item?.engagement?.sourceClass || '');
  if (AUTONOMOUS_REPLY_SOURCE_CLASSES.includes(persisted)) return persisted;
  if (item?.engagementKind && item.engagementKind !== 'initial_reply') return 'active';
  if (item?.engagement?.source === 'target_response') return 'active';
  const tier = String(candidate?.viral?.tier || '').toLowerCase();
  if (['viral', 'breakout'].includes(tier) || item?.engagement?.source === 'x_momentum') return 'momentum';
  return 'normal';
}

function unsafeHumorContext(text) {
  return /\b(?:death|died|dead|fatal|injur\w*|disaster|layoff\w*|laid off|harass\w*|assault|abuse|victim|suicid\w*|ransomware|breach|exploit|vulnerab\w*|race|racial|religion|gender|sexuality|disabil\w*|appearance|body|identity|private|doxx\w*)\b/i.test(String(text || ''));
}

function playfulContext(text) {
  return /(?:😂|😅|\blol\b|\bhaha\b|\bjoke\b|\bfunny\b|\bmeme\b|\bship it\b|\bworks on my machine\b|\byak shave\b)/i.test(String(text || ''));
}

function replyShingles(text) {
  const words = String(text || '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[a-z0-9][a-z0-9+.#/-]*/g) || [];
  if (words.length < 2) return new Set(words);
  return new Set(words.slice(0, -1).map((word, index) => `${word} ${words[index + 1]}`));
}

function replySimilarity(left, right) {
  const a = replyShingles(left);
  const b = replyShingles(right);
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const value of a) if (b.has(value)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function priorAutonomousDuplicate(text, excludeDecisionId = null) {
  const normalized = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  let best = 0;
  for (const decision of listAutonomousReplyDecisions({ limit: 100 })) {
    if (excludeDecisionId != null && Number(decision.id) === Number(excludeDecisionId)) continue;
    const prior = String(decision.exactReply || '').trim();
    if (!prior) continue;
    if (normalized && normalized === prior.toLowerCase().replace(/\s+/g, ' ')) return { duplicate: true, similarity: 1 };
    best = Math.max(best, replySimilarity(text, prior));
  }
  return { duplicate: best >= 0.75, similarity: best };
}

function chooseIntent(item, candidate, grant) {
  const text = String(candidate?.text || '');
  const allowed = new Set(grant.allowedIntents);
  if (/\b(?:feedback|what would you change|what should we improve)\b/i.test(text) && allowed.has('constructive_feedback')) return 'constructive_feedback';
  if (item.engagementKind !== 'initial_reply' && /\b(?:shipped|launched|released|milestone|finally live)\b/i.test(text) && allowed.has('social_reaction')) return 'social_reaction';
  const mapped = ARCHETYPE_TO_INTENT[String(item.replyArchetype || '')] || null;
  if (mapped) return allowed.has(mapped) ? mapped : null;
  // Operator-created items can arrive without a reply archetype; fall back to an intent the grant allows.
  return ['technical_insight', 'constructive_feedback', 'social_reaction'].find((intent) => allowed.has(intent)) || null;
}

function chooseTone(intent, candidate, grant, behavior = {}) {
  const text = String(candidate?.text || '');
  const allowed = new Set(grant.allowedTones);
  const humorSafe = !unsafeHumorContext(text);
  const affect = String(behavior?.affectStrategy || 'neutral');
  const mode = String(behavior?.socialMode || '');
  const wantsHumor = ['contrast', 'de_escalate'].includes(affect) || mode === 'humorist' || playfulContext(text);
  if (grant.humorAllowed && humorSafe && wantsHumor) {
    if (allowed.has('light_humor')) return { tone: 'light_humor', humorSafe };
    if (allowed.has('dry_wit')) return { tone: 'dry_wit', humorSafe };
  }
  const assertive = ['judgment', 'correction', 'taste'].includes(String(behavior?.primaryPurpose || ''))
    || ['opinionated_peer', 'skeptic', 'taste_maker'].includes(mode);
  const preferred = assertive
    ? ['direct', 'conversational', 'warm']
    : ['reward', 'energize', 'match', 'amplify'].includes(affect)
      ? ['warm', 'conversational', 'direct']
      : intent === 'constructive_feedback' || intent === 'social_reaction'
        ? ['conversational', 'warm', 'direct']
        : intent === 'useful_question' || intent === 'synthesis'
          ? ['conversational', 'warm', 'direct']
          : ['direct', 'conversational', 'warm'];
  const tone = preferred.find((item) => allowed.has(item)) || null;
  return { tone, humorSafe };
}

function relationshipContext(profile) {
  if (!profile) return {};
  return {
    stage: profile.relationshipStage || 'observed',
    targetScore: Number(profile.targetScore || 0),
    meaningfulInteractions: Number(profile.meaningfulInteractions || 0),
    theirRepliesToUs: Number(profile.theirRepliesToUs || 0),
    ourRepliesToThem: Number(profile.ourRepliesToThem || 0),
  };
}

function preGenerationDecision(item, candidate, profile, grant, sourceClass, intent, tone, behavior, {
  allowOperatorDraft = false,
} = {}) {
  if (!item.targetTweetId) return { decision: 'skipped', reason: boundedReason('MISSING_TARGET_TWEET_ID', 'A real X target tweet ID is required.') };
  if (!grant.allowedSources.includes(sourceClass)) return { decision: 'skipped', reason: boundedReason('SOURCE_CLASS_NOT_ALLOWED', `${sourceClass} sources are not enabled by the current grant.`) };
  if (!intent) return { decision: 'review', reason: boundedReason('NO_ALLOWED_REPLY_INTENT', 'The current contribution does not map to an intent allowed by the grant.') };
  if (!tone) return { decision: 'review', reason: boundedReason('NO_SAFE_ALLOWED_TONE', 'No context-safe tone allowed by the grant is available.') };
  if (hasCandidateAction(item.candidateKey, 'reply') || item.status === 'published' || item.outputTweetId) {
    return { decision: 'skipped', reason: boundedReason('ALREADY_REPLIED', 'This candidate already has a recorded reply action or published reply.') };
  }
  if (item.engagement?.expiry?.effectiveExpired === true) return { decision: 'skipped', reason: boundedReason('EXPIRED', 'The opportunity expired without an active-conversation override.') };
  const draft = getDraftByCandidate(item.candidateKey);
  const draftBehaviorSources = [
    String(item.behavior?.selectionSource || '').trim(),
    String(draft?.editor?.behavior?.selectionSource || '').trim(),
  ].filter(Boolean);
  const machineDraftSources = new Set(['operator', 'engagement_heuristic', 'persona_model']);
  const operatorDraftEligible = Boolean(allowOperatorDraft
    && !item.humanApprovedAt
    && String(draft?.body || '').trim()
    && !draftBehaviorSources.includes('human')
    && draftBehaviorSources.some((source) => machineDraftSources.has(source)));
  if (['approved', 'publishing', 'failed'].includes(item.status) || item.humanApprovedAt || (item.status === 'needs_review' && !operatorDraftEligible)) {
    return { decision: 'skipped', reason: boundedReason('HUMAN_WORKFLOW_ACTIVE', 'An existing human review/send state is already active for this reply.') };
  }
  if (String(draft?.body || '').trim() && !operatorDraftEligible) return { decision: 'skipped', reason: boundedReason('HUMAN_DRAFT_PRESENT', 'A reply draft already exists; autonomous mode will not overwrite human work.') };
  const health = getAccountHealthSummary().health;
  if (health.state === 'constrained') return { decision: 'skipped', reason: boundedReason('ACCOUNT_CONSTRAINED', 'Supported Account Health evidence currently constrains replies.') };
  const parentConversation = item.parentOurTweetId
    ? listRecentOurConversationPosts({ limit: 100 }).find((entry) => String(entry.tweetId) === String(item.parentOurTweetId))
    : null;
  const growthFit = assessActionRelevance(candidate, {
    humanOverride: item.relevance?.humanOverride || null,
    pipeline: 'reply',
    behavior,
    relationship: profile,
    conversationRelevanceCandidate: parentConversation ? getCandidate(parentConversation.candidateKey) : null,
  });
  const minPriority = sourceClass === 'active' ? AUTONOMOUS_ACTIVE_PRIORITY_MIN : AUTONOMOUS_COLD_PRIORITY_MIN;
  const currentPriority = Number(item.priority || 0);
  if (currentPriority < minPriority) {
    return { decision: 'skipped', reason: boundedReason('AUTONOMOUS_VALUE_TOO_LOW', `Internal autonomous value threshold is ${minPriority}; current EngagePriority is ${Math.round(currentPriority)}.`) };
  }
  if (grant.mode === 'live' && Number(grant.budgetUsed || 0) >= Number(grant.liveBudget || 0)) {
    return { decision: 'skipped', reason: boundedReason('LIVE_BUDGET_EXHAUSTED', 'The explicit operator live safety budget has no remaining capacity.') };
  }
  return { decision: 'continue', growthFit, health, operatorDraft: operatorDraftEligible ? draft : null };
}

async function generateExactReply(item, candidate, profile, grant, strategy) {
  const recentReplies = listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key });
  const recentReplyArchetypes = listEngagementItems({ includeExpired: true, limit: 30 })
    .map((entry) => entry.replyArchetype).filter(Boolean).slice(0, 20);
  const packet = buildWriterPacket({
    candidate,
    queueItem: item,
    draft: null,
    relationship: profile,
    recentReplies,
    recentReplyArchetypes,
    health: getAccountHealthSummary().health,
  });
  packet.replyStrategy = {
    intent: strategy.intent,
    tone: strategy.tone,
    sourceClass: strategy.sourceClass,
    behavior: packet.behavior,
    contribution: item.contributionSummary || item.engagement?.contribution?.summary || '',
    rules: [
      'The behavior decision owns purpose, mode, affect, depth, and conversation stage.',
      'A social-only action does not need a hidden technical payload.',
      'A technical or corrective action must preserve consequential evidence.',
      'Do not imitate a specific real person or invent explicit/implied owner experience.',
    ],
  };
  const promptDocumentText = await fs.readFile(path.resolve(packet.promptDocument), 'utf8');
  const output = await generateWriterOutput(packet, promptDocumentText);
  if (output.pipeline !== 'reply') throw new DomainValidationError(`Writer returned ${output.pipeline}; expected reply.`);
  const base = { ...createDraftScaffold(candidate, { pipeline: 'reply' }), editor: { pipeline: 'reply' } };
  const generated = applyWriterOutput(base, output, {
    writerPacket: packet,
    generationProvenance: {
      writerAiExecution: output.execution || null,
      writerExecutionSource: 'autonomous_reply',
      strategySelectionId: null,
      strategyMode: null,
      strategyApplied: false,
    },
  });
  generated.editor = {
    ...(generated.editor || {}),
    autonomousReply: {
      intent: strategy.intent,
      tone: strategy.tone,
      sourceClass: strategy.sourceClass,
      grantRevision: grant.revision,
    },
  };
  return { output, draft: generated, recentReplies, recentReplyArchetypes };
}

function autonomousGateResult(item, candidate, generated, recentReplies, recentReplyArchetypes, relationship = null, excludeDecisionId = null) {
  const parentConversation = item.parentOurTweetId
    ? listRecentOurConversationPosts({ limit: 100 }).find((entry) => String(entry.tweetId) === String(item.parentOurTweetId))
    : null;
  const analysis = scoreDraft(generated, candidate, {
    pipeline: 'reply',
    requireContentReview: true,
    behavior: item.behavior || generated?.editor?.behavior || null,
    relationship,
    recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: candidate.key }),
    recentReplies,
    recentReplyArchetypes,
    replyArchetype: item.replyArchetype || '',
    relevanceOverride: item.relevance?.humanOverride || null,
    conversationRelevanceCandidate: parentConversation ? getCandidate(parentConversation.candidateKey) : null,
  });
  const failures = analysis.gates?.failures || [];
  const deterministicFailures = [...failures];
  const duplicate = priorAutonomousDuplicate(generated.body || '', excludeDecisionId);
  if (duplicate.duplicate) {
    deterministicFailures.push({ code: 'AUTONOMOUS_REPLY_DUPLICATE', message: `Generated reply is exact/near-duplicate autonomous text (${duplicate.similarity.toFixed(2)} similarity).` });
  }
  return {
    analysis,
    passed: analysis.score >= analysis.minimumScore && analysis.growthPackaging?.ready === true && deterministicFailures.length === 0,
    deterministicFailures,
  };
}

export async function evaluateAutonomousReplyItem(item, {
  grant = getAutonomousReplyGrant(),
  allowOperatorDraft = false,
} = {}) {
  const candidate = getCandidate(item.candidateKey);
  if (!candidate) {
    return { decision: 'skipped', sourceClass: 'normal', intent: null, tone: null, exactReply: '', reasons: [boundedReason('CANDIDATE_MISSING', 'The source candidate no longer exists.')] };
  }
  const profile = item.targetUsername ? getRelationshipProfile(item.targetUsername) : null;
  const sourceClass = sourceClassFor(item, candidate);
  const behavior = normalizeBehaviorDecision(item.behavior || {}, { pipeline: 'reply' });
  const intent = chooseIntent(item, candidate, grant);
  const toneChoice = chooseTone(intent, candidate, grant, behavior);
  const pre = preGenerationDecision(item, candidate, profile, grant, sourceClass, intent, toneChoice.tone, behavior, {
    allowOperatorDraft,
  });
  const base = {
    sourceClass,
    intent,
    tone: toneChoice.tone,
    exactReply: '',
    relationshipStage: profile?.relationshipStage || null,
    relationshipContext: relationshipContext(profile),
    behavior,
    selection: {
      priority: Number(item.priority || 0),
      contribution: item.contributionSummary || item.engagement?.contribution?.summary || '',
      behavior,
      firstObservedAt: item.engagement?.firstObservedAt || item.createdAt || null,
      whySelected: sourceClass === 'active'
        ? 'Active/direct conversation received first consideration.'
        : `${sourceClass} relevant conversation passed Engage Next value/contribution screening.`,
    },
    checks: {
      humorSafe: toneChoice.humorSafe,
      growthFit: pre.growthFit || null,
      accountHealth: pre.health || getAccountHealthSummary().health,
    },
    reasons: pre.reason ? [pre.reason] : [],
  };
  if (pre.decision !== 'continue') return { ...base, decision: pre.decision };

  if (pre.operatorDraft) {
    const recentReplies = listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key });
    const recentReplyArchetypes = listEngagementItems({ includeExpired: true, limit: 30 })
      .map((entry) => entry.replyArchetype).filter(Boolean).slice(0, 20);
    const gates = autonomousGateResult(item, candidate, pre.operatorDraft, recentReplies, recentReplyArchetypes, profile);
    const checkedDraft = {
      ...pre.operatorDraft,
      gates: gates.analysis.gates,
      qualityScore: gates.analysis.score,
    };
    const checks = {
      ...base.checks,
      contentReview: pre.operatorDraft.editor?.contentReview || null,
      ownerEvidence: pre.operatorDraft.editor?.ownerEvidence || null,
      writingScore: gates.analysis.score,
      growthPackagingReady: gates.analysis.growthPackaging?.ready === true,
      deterministicFailures: gates.deterministicFailures,
      reusedOperatorDraft: true,
    };
    const exactReply = String(pre.operatorDraft.body || '').trim();
    if (gates.passed) {
      return {
        ...base,
        exactReply,
        aiExecution: pre.operatorDraft.editor?.generation?.writerAiExecution || null,
        generatedDraft: checkedDraft,
        checks,
        decision: 'send',
        reasons: [],
      };
    }
    // An operator-authored draft is not human approval. If it fails current
    // autonomous quality gates, regenerate rather than forcing review or send.
    // The persisted operator draft remains untouched for provenance/audit.

  }

  let generated;
  try {
    generated = await generateExactReply(item, candidate, profile, grant, {
      sourceClass,
      intent,
      tone: toneChoice.tone,
      behavior,
    });
  } catch (error) {
    return { ...base, decision: 'review', reasons: [boundedReason('AI_GENERATION_FAILED', error.message)] };
  }
  const exactReply = String(generated.draft.body || '').trim();
  const gates = autonomousGateResult(item, candidate, generated.draft, generated.recentReplies, generated.recentReplyArchetypes, profile);
  const checkedDraft = {
    ...generated.draft,
    gates: gates.analysis.gates,
    qualityScore: gates.analysis.score,
  };
  const checks = {
    ...base.checks,
    contentReview: generated.draft.editor?.contentReview || null,
    ownerEvidence: generated.draft.editor?.ownerEvidence || null,
    writingScore: gates.analysis.score,
    growthPackagingReady: gates.analysis.growthPackaging?.ready === true,
    deterministicFailures: gates.deterministicFailures,
  };
  if (generated.output.decision === 'DO_NOT_POST') {
    return { ...base, exactReply, aiExecution: generated.output.execution || null, generatedDraft: checkedDraft, checks, decision: 'skipped', reasons: [boundedReason('WRITER_DO_NOT_REPLY', 'The Writer found no strong reply worth sending.')] };
  }
  if (!gates.passed) {
    const first = gates.deterministicFailures[0];
    return {
      ...base,
      exactReply,
      aiExecution: generated.output.execution || null,
      generatedDraft: checkedDraft,
      checks,
      decision: 'review',
      reasons: [boundedReason('DETERMINISTIC_GATE_REVIEW', first?.message || 'The generated reply needs human review before sending.')],
    };
  }
  return { ...base, exactReply, aiExecution: generated.output.execution || null, generatedDraft: checkedDraft, checks, decision: 'send', reasons: [] };
}

function persistDecision(item, grant, evaluation, decision) {
  return recordAutonomousReplyDecision({
    queueItemId: item.id,
    candidateKey: item.candidateKey,
    targetTweetId: item.targetTweetId,
    targetUsername: item.targetUsername,
    sourceClass: evaluation.sourceClass,
    relationshipStage: evaluation.relationshipStage,
    intent: evaluation.intent,
    tone: evaluation.tone,
    exactReply: evaluation.exactReply,
    selection: { ...(evaluation.selection || {}), behavior: evaluation.behavior || evaluation.selection?.behavior || null },
    relationshipContext: evaluation.relationshipContext,
    aiExecution: evaluation.aiExecution || {},
    checks: evaluation.checks || {},
    reasons: evaluation.reasons || [],
    grantRevision: grant.revision,
    mode: grant.mode,
    decision,
  });
}

export function inspectAutonomousReplyContent(item, decision) {
  const candidate = getCandidate(item.candidateKey);
  if (!candidate) return { passed: false, deterministicFailures: [{ code: 'SOURCE_MISSING', message: 'Reply source is unavailable.' }] };
  const draft = { body: decision.exactReply, editor: { pipeline: 'reply', decision: 'POST',
    behavior: decision.selection?.behavior || item.behavior,
    contentReview: decision.checks?.contentReview || null, ownerEvidence: decision.checks?.ownerEvidence || null } };
  return autonomousGateResult(item, candidate, draft,
    listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key }), [],
    item.targetUsername ? getRelationshipProfile(item.targetUsername) : null, decision.id);
}

export async function ensureAutonomousReplyLiveDecision(item, { grant = getAutonomousReplyGrant() } = {}) {
  if (grant.state !== 'running' || grant.mode !== 'live') {
    return { decision: null, evaluation: null, reason: boundedReason('LIVE_AUTHORITY_UNAVAILABLE', 'Autonomous reply grant is not running in live mode.') };
  }
  const candidate = getCandidate(item.candidateKey);
  const draft = getDraftByCandidate(item.candidateKey);
  const evidenceUpdatedAt = Math.max(
    Number(item.updatedAt || 0),
    Number(candidate?.updatedAt || 0),
    Number(draft?.updatedAt || 0),
  );
  const nonReevaluatable = (decision) => Boolean(decision && (
    decision.claimedAt != null
    || ['sending', 'sent', 'reconciliation_required', 'send_failed'].includes(String(decision.decision || ''))
  ));
  const isCurrentEligible = (decision) => Boolean(decision
    && Number(decision.grantRevision || 0) === Number(grant.revision || 0)
    && String(decision.decision || '') === 'eligible_live'
    && decision.claimedAt == null
    && Number(decision.updatedAt || 0) >= evidenceUpdatedAt
    && inspectAutonomousReplyContent(item, decision).passed);

  const existing = getAutonomousReplyDecisionForTarget(item.targetTweetId);
  if (nonReevaluatable(existing) || isCurrentEligible(existing)) {
    return { decision: existing, evaluation: null, reason: null };
  }

  const evaluation = await evaluateAutonomousReplyItem(item, {
    grant,
    allowOperatorDraft: true,
  });
  const persistOrRefresh = (evaluated, decision) => runStoreTransaction(() => {
    const latest = getAutonomousReplyDecisionForTarget(item.targetTweetId);
    if (nonReevaluatable(latest) || isCurrentEligible(latest)) return latest;
    if (!latest) return persistDecision(item, grant, evaluated, decision);
    return updateAutonomousReplyDecision(latest.id, {
      targetUsername: item.targetUsername,
      sourceClass: evaluated.sourceClass,
      relationshipStage: evaluated.relationshipStage,
      intent: evaluated.intent,
      tone: evaluated.tone,
      exactReply: evaluated.exactReply,
      selection: { ...(evaluated.selection || {}), behavior: evaluated.behavior || evaluated.selection?.behavior || null },
      relationshipContext: evaluated.relationshipContext,
      aiExecution: evaluated.aiExecution || {},
      checks: evaluated.checks || {},
      reasons: evaluated.reasons || [],
      grantRevision: grant.revision,
      mode: grant.mode,
      decision,
      claimedAt: null,
      sentAt: null,
      outputTweetId: null,
      outputUrl: null,
    });
  });
  if (evaluation.decision !== 'send') {
    const delegatedEvaluation = evaluation.decision === 'review'
      ? {
          ...evaluation,
          reasons: [
            ...(evaluation.reasons || []),
            boundedReason('DELEGATED_REVIEW_SKIPPED', 'Delegated live mode does not wait for human review; this candidate was skipped and the mission continues.'),
          ],
        }
      : evaluation;
    const recorded = persistOrRefresh(delegatedEvaluation, 'skipped');
    if (nonReevaluatable(recorded) || String(recorded?.decision || '') === 'eligible_live') {
      return {
        decision: recorded,
        evaluation,
        reason: boundedReason('DECISION_STATE_CHANGED', 'Autonomous reply state changed while the live evaluation was running; preserved the newer decision.'),
      };
    }
    return { decision: recorded, evaluation, reason: delegatedEvaluation.reasons?.[0] || null };
  }
  let recorded = persistOrRefresh(evaluation, 'eligible_live');
  if (!recorded || String(recorded.decision || '') !== 'eligible_live' || recorded.claimedAt != null) {
    return {
      decision: recorded,
      evaluation,
      reason: boundedReason('DECISION_STATE_CHANGED', 'Autonomous reply state changed while the live evaluation was running; preserved the newer decision.'),
    };
  }
  const authority = currentLiveAuthority(item, recorded, grant.revision);
  if (!authority.allowed) {
    recorded = runStoreTransaction(() => {
      const latest = getAutonomousReplyDecisionForTarget(item.targetTweetId);
      if (!latest
        || nonReevaluatable(latest)
        || String(latest.decision || '') !== 'eligible_live'
        || Number(latest.id) !== Number(recorded.id)
        || Number(latest.grantRevision || 0) !== Number(recorded.grantRevision || 0)
        || Number(latest.updatedAt || 0) !== Number(recorded.updatedAt || 0)) {
        return latest || recorded;
      }
      return updateAutonomousReplyDecision(latest.id, {
        decision: 'skipped',
        reasons: [...latest.reasons, authority.reason],
      });
    });
    return { decision: recorded, evaluation, reason: authority.reason };
  }
  return { decision: recorded, evaluation, reason: null };
}

function currentLiveAuthority(item, decision, expectedRevision) {
  const grant = getAutonomousReplyGrant();
  if (grant.state !== 'running' || grant.mode !== 'live' || grant.revision !== expectedRevision) {
    return { allowed: false, reason: boundedReason('AUTHORITY_CHANGED', 'Autonomous reply grant changed before send claim.') };
  }
  if (getAccountHealthSummary().health.state === 'constrained') {
    return { allowed: false, reason: boundedReason('ACCOUNT_CONSTRAINED', 'Account Health became constrained before send claim.') };
  }
  if (hasCandidateAction(item.candidateKey, 'reply') || item.outputTweetId || item.status === 'published') {
    return { allowed: false, reason: boundedReason('ALREADY_REPLIED', 'A reply was recorded before autonomous claim.') };
  }
  if (decision.decision !== 'eligible_live') {
    return { allowed: false, reason: boundedReason('CLAIM_STATE_CHANGED', 'Autonomous decision is no longer live-eligible.') };
  }
  return { allowed: true, grant };
}

export async function processAutonomousReplyBatch(items, processItem) {
  const results = [];
  for (const item of items) results.push(await processItem(item));
  return results;
}

function orderedUndecidedItems(grant) {
  const sourceRank = { active: 0, momentum: 1, normal: 2 };
  const watermark = Number(grant.discoveryWatermarkAt || 0);
  return listEngagementItems({ includeExpired: false, limit: 300 })
    .filter((item) => item.targetTweetId)
    .filter((item) => !getAutonomousReplyDecisionForTarget(item.targetTweetId))
    .filter((item) => Number(item.engagement?.firstObservedAt || item.createdAt || 0) >= watermark)
    .filter((item) => grant.allowedSources.includes(sourceClassFor(item, getCandidate(item.candidateKey))))
    .sort((left, right) => {
      const sourceDelta = sourceRank[sourceClassFor(left, getCandidate(left.candidateKey))] - sourceRank[sourceClassFor(right, getCandidate(right.candidateKey))];
      return sourceDelta || Number(right.priority || 0) - Number(left.priority || 0) || left.id - right.id;
    });
}

function decisionCounts(decisions) {
  const counts = { sent: 0, review: 0, skipped: 0 };
  for (const item of decisions) {
    if (['sent', 'dry_run_send', 'eligible_live', 'sending'].includes(item.decision)) counts.sent += 1;
    else if (['review', 'dry_run_review'].includes(item.decision)) counts.review += 1;
    else counts.skipped += 1;
  }
  return counts;
}

export async function runAutonomousReplyCycle({ now = Date.now(), refreshErrors = [], refreshFailed = false, transport = null } = {}) {
  const startedGrant = getAutonomousReplyGrant();
  if (startedGrant.state !== 'running') return { active: false, reason: startedGrant.state, grant: startedGrant, decisions: [] };
  const runtime = getAutonomousReplyRuntime();
  if (runtime.nextExpectedRefreshAt && Number(now) < Number(runtime.nextExpectedRefreshAt)) {
    return { active: true, due: false, grant: startedGrant, runtime, decisions: [] };
  }
  if (refreshFailed) {
    const errors = Array.isArray(refreshErrors) ? refreshErrors.filter(Boolean) : [];
    const nextRuntime = saveAutonomousReplyRuntimeState({
      ...runtime,
      lastAttemptAt: Number(now),
      nextExpectedRefreshAt: Number(now) + startedGrant.refreshMinutes * 60_000,
      lastError: errors.join(' | ') || 'Engagement source refresh failed.',
      lastDecisionCounts: { sent: 0, review: 0, skipped: 0 },
    });
    return { active: true, due: true, grant: startedGrant, runtime: nextRuntime, decisions: [], refreshFailed: true };
  }
  const candidates = orderedUndecidedItems(startedGrant);
  const decisions = await processAutonomousReplyBatch(candidates, async (item) => {
    const grant = getAutonomousReplyGrant();
    if (grant.state !== 'running' || grant.revision !== startedGrant.revision) return null;
    const evaluation = await evaluateAutonomousReplyItem(item, { grant });
    const dryRunDecision = evaluation.decision === 'send' ? 'dry_run_send' : evaluation.decision === 'review' ? 'dry_run_review' : 'dry_run_skip';
    if (grant.mode === 'dry_run') return persistDecision(item, grant, evaluation, dryRunDecision);
    if (evaluation.decision !== 'send') {
      const delegatedEvaluation = evaluation.decision === 'review'
        ? {
            ...evaluation,
            reasons: [
              ...(evaluation.reasons || []),
              boundedReason('DELEGATED_REVIEW_SKIPPED', 'Delegated live mode does not wait for human review; this candidate was skipped and the mission continues.'),
            ],
          }
        : evaluation;
      return persistDecision(item, grant, delegatedEvaluation, 'skipped');
    }

    let recorded = persistDecision(item, grant, evaluation, 'eligible_live');
    if (!recorded.created) return recorded;
    const authority = currentLiveAuthority(item, recorded, grant.revision);
    if (!authority.allowed) {
      return updateAutonomousReplyDecision(recorded.id, { decision: 'skipped', reasons: [...recorded.reasons, authority.reason] });
    }
    // The background daemon does not own the persistent browser. Leave the exact
    // live decision unclaimed so the Growth Operator can atomically claim it
    // immediately before a verified browser send.
    if (typeof transport !== 'function') return recorded;
    let claimed;
    try {
      claimed = claimAutonomousReplyDecision(recorded.id, { grantRevision: grant.revision, now: Date.now() });
    } catch (error) {
      return updateAutonomousReplyDecision(recorded.id, { decision: 'skipped', reasons: [...recorded.reasons, boundedReason('CLAIM_REJECTED', error.message)] });
    }
    if (!claimed) return getAutonomousReplyDecisionForTarget(item.targetTweetId);

    try {
      const sent = await sendAutonomousEngagementReply(item.candidateKey, {
        exactReply: evaluation.exactReply,
        decisionId: recorded.id,
        grantRevision: grant.revision,
        intent: evaluation.intent,
        tone: evaluation.tone,
        sourceClass: evaluation.sourceClass,
        generatedDraft: evaluation.generatedDraft,
        transport,
      });
      return updateAutonomousReplyDecision(recorded.id, {
        decision: 'sent',
        sentAt: Date.now(),
        outputTweetId: sent.tweetId,
        outputUrl: sent.url || null,
      });
    } catch (error) {
      const latestItem = listEngagementItems({ includeExpired: true, limit: 500 }).find((entry) => entry.id === item.id);
      const remoteIdentityKnown = Boolean(latestItem?.outputTweetId);
      return updateAutonomousReplyDecision(recorded.id, {
        decision: remoteIdentityKnown || latestItem?.status === 'publishing' ? 'reconciliation_required' : 'send_failed',
        reasons: [...recorded.reasons, boundedReason('SEND_ERROR', error.message)],
        outputTweetId: latestItem?.outputTweetId || null,
        outputUrl: latestItem?.outputUrl || null,
      });
    }
  });
  const completed = decisions.filter(Boolean);
  const nextExpectedRefreshAt = Number(now) + startedGrant.refreshMinutes * 60_000;
  const errors = Array.isArray(refreshErrors) ? refreshErrors.filter(Boolean) : [];
  const nextRuntime = saveAutonomousReplyRuntimeState({
    ...runtime,
    lastAttemptAt: Number(now),
    lastSuccessfulRefreshAt: Number(now),
    nextExpectedRefreshAt,
    lastError: errors.join(' | '),
    lastDecisionCounts: decisionCounts(completed),
  });
  return { active: true, due: true, grant: getAutonomousReplyGrant(), runtime: nextRuntime, decisions: completed };
}

function groupedOutcome(decisions, keyOrReader) {
  const groups = new Map();
  const readLabel = typeof keyOrReader === 'function'
    ? keyOrReader
    : (decision) => decision[keyOrReader];
  for (const decision of decisions) {
    const label = readLabel(decision) || 'unknown';
    const current = groups.get(label) || { label, sent: 0, targetResponses: 0, continued: 0 };
    current.sent += 1;
    const events = decision.targetUsername ? listRelationshipEvents(decision.targetUsername, { limit: 500 }) : [];
    current.targetResponses += events.some((event) => event.occurredAt > decision.sentAt && ['target_reply', 'target_quote'].includes(event.eventType)) ? 1 : 0;
    current.continued += events.some((event) => event.occurredAt > decision.sentAt && event.eventType === 'conversation_continued') ? 1 : 0;
    groups.set(label, current);
  }
  return [...groups.values()].sort((left, right) => right.sent - left.sent || left.label.localeCompare(right.label));
}

export function getAutonomousReplyReadModel({ limit = 50 } = {}) {
  const grant = getAutonomousReplyGrant();
  const runtime = getAutonomousReplyRuntime();
  const recentDecisions = listAutonomousReplyDecisions({ limit });
  const sent = listAutonomousReplyDecisions({ decision: 'sent', limit: 500 });
  return {
    grant: {
      ...grant,
      remainingBudget: grant.liveBudget == null ? null : Math.max(0, Number(grant.liveBudget) - Number(grant.budgetUsed || 0)),
      liveStartReady: Number(grant.liveBudget || 0) > 0,
    },
    runtime,
    options: {
      sourceClasses: [...AUTONOMOUS_REPLY_SOURCE_CLASSES],
      intents: [...AUTONOMOUS_REPLY_INTENTS],
      tones: [...AUTONOMOUS_REPLY_TONES],
      minRefreshMinutes: AUTONOMOUS_REPLY_MIN_REFRESH_MINUTES,
    },
    recentDecisions,
    outcomes: {
      sampleSize: sent.length,
      byIntent: groupedOutcome(sent, 'intent'),
      byTone: groupedOutcome(sent, 'tone'),
      bySourceClass: groupedOutcome(sent, 'sourceClass'),
      byRelationshipStage: groupedOutcome(sent, 'relationshipStage'),
      byPrimaryPurpose: groupedOutcome(sent, (decision) => decision.behavior?.primaryPurpose),
      bySocialMode: groupedOutcome(sent, (decision) => decision.behavior?.socialMode),
      byAffectStrategy: groupedOutcome(sent, (decision) => decision.behavior?.affectStrategy),
      byInformationDepth: groupedOutcome(sent, (decision) => decision.behavior?.informationDepth),
      byConversationStage: groupedOutcome(sent, (decision) => decision.behavior?.conversationStage),
      byPersonaModelVersion: groupedOutcome(sent, (decision) => decision.behavior?.personaModelVersion),
      note: 'Descriptive observations only; small samples do not establish causal reply-strategy or persona rules.',
    },
  };
}
