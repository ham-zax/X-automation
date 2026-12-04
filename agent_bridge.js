import 'dotenv/config';
import { REPLY_CONTRACT, projectReplyPacket, replyOutputSchema, normalizeReplyOutput } from './reply_contract.js';
import { getDynamicExpressionSummary } from './dynamic_expression.js';
import { getDailyPersonaTone, setDailyPersonaTone, DAILY_TONE_RUBRIC } from './persona_tone.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { applyWriterOutput, buildWriterPacket, composeDraft, scoreDraft } from './drafting.js';
import { independentlyReviewAndSaveDraft } from './writer_runtime.js';
import { requiresTechDiscoveryVerification } from './discovery_verification.js';
import { getPersonaModelSummary, getPersonaSlice } from './persona.js';
import { isMeaningfulOutboundInteraction } from './relationship.js';
import { refreshEngagementOpportunities } from './engagement.js';
import {
  ensureAutonomousReplyLiveDecision,
  inspectAutonomousReplyContent,
  getAutonomousReplyGrant,
  getAutonomousReplyRuntime,
} from './autonomous_reply.js';
import { reviewAudienceFollowing, syncAudience } from './audience.js';
import {
  acquireOperatorLease,
  getOperatorLeaseStatus,
  releaseOperatorLease,
  renewOperatorLease,
} from './operator_lease.js';
import { getGrowthOperatorMainFeedStatus } from './autonomous_main_feed.js';
import {
  advanceGrowthRun,
  beginGrowthRun,
  finishGrowthRun,
  getGrowthRunStatus,
  resumeGrowthRun,
} from './growth_run.js';
import { getGrowthAgentRuntimeStatus, heartbeatGrowthAgentRuntime } from './growth_agent_runtime.js';
import { getGrowthScorecard } from './growth_scorecard.js';
import { getOperatorReadiness } from './operator_readiness.js';
import {
  closePublicationAttemptUnresolved,
  confirmPublicationAttemptNotSent,
  confirmPublicationAttemptPublished,
  ensureLegacyPublicationAttemptMigration,
  getPublicationReconciliationReadiness,
} from './publication_reconciliation.js';
import { getXApiMainFeedCapability } from './x_api_publish.js';
import { fetchXUnderTheHoodReport } from './tech_news.js';
import { refreshSourceSnapshot } from './source_refresh.js';
import {
  getXSignalWatchlist,
  ingestXForYouObservation,
  updateXSignalWatchlist,
} from './x_discovery.js';
import { rankMainFeedItems, recommendMainFeedSchedule } from './scheduler.js';
import { assessDiscoveryQuality, classifyNiche, getActiveContentGroups, getActiveNicheProfile, recommendDistributionAction } from './strategy.js';
import { extractViralStyleFeatures } from './viral_style.js';
import { loadGrowthConfig } from './growth_config.js';
import {
  EDITORIAL_OBJECTIVES,
  dismissEditorialRecommendation,
  refreshEditorialPlan,
  selectEditorialRecommendation,
  selectEditorialRecommendationAsMissionAgent,
} from './editorial.js';
import { attachEditorialResearchSource } from './research.js';
import {
  claimApprovedEngagementReplyForBrowser,
  approveQueueItemAsMissionAgent,
  editorialEvidenceForQueue,
  ensureCandidateWorkflow,
  getActiveAgentPriorityJudgment as activeAgentPriorityJudgment,
  inspectGrowthOpportunity,
  inspectWorkflow,
  recommendationContext,
  reconcileRecordedActionWorkflow,
  requestQueueReview,
  resolveEngagementItem,
  rescoreCandidateRelevance,
  routeCandidate,
  saveCandidateToWorkflow,
  setBehaviorDecision,
  sendApprovedEngagementReply,
} from './pipeline.js';
import {
  ACCOUNT_HEALTH_OBSERVATION_TYPES,
  AI_ROLES,
  SOURCE_SNAPSHOT_KINDS,
  acceptLearnedRule,
  assignExperimentVariant,
  candidateKey,
  claimActPublication,
  claimAutonomousReplyDecision,
  claimQueueItemForPublication,
  createExperiment,
  clearAiDefaultProfile,
  clearAiRoleBinding,
  getAccountAnalyticsSnapshot,
  getGrowthProductPolicyView,
  recordGrowthFollowerObservation,
  getGrowthPerformanceAnalysis,
  refreshGrowthPerformanceAnalysis,
  getAccountHealthSummary,
  getAiProfile,
  getAppState,
  getAiRuntimeSettings,
  getAudienceSummary,
  getAutonomousReplyDecision,
  getCandidate,
  getCandidateDisposition,
  getCandidateSourceKinds,
  getDraft,
  getDraftByCandidate,
  getDiscoverSnapshot,
  getEditorialOutcomeSummary,
  getEditorialRecommendation,
  getEditorialSelectionByRecommendation,
  getExperiment,
  getExperimentSummary,
  getGrowthOperatorDelegation,
  getGrowthOperatorMemoryCheckpoint,
  getLearningOverview,
  getLatestEditorialPlan,
  getMainFeedScheduleItem,
  getNewFollowerQuality,
  getNicheProfile,
  getPublicationAttemptCounts,
  getPublicationMeasurements,
  getPublicationAttempt,
  getBlockingActAttemptForTarget,
  getLatestPublicationAttemptForQueueItem,
  getPerformanceSnapshot,
  getCurrentAccountSnapshot,
  getCurrentPersonaStances,
  getQueueItem,
  getQueueItemByCandidate,
  ensureQueueItem,
  getRelationshipProfile,
  requireGrowthOperatorDelegation,
  getSourceMomentum,
  hasCandidateAction,
  listAudienceProfiles,
  listAcceptedLearnedRules,
  listAiProfiles,
  listAutonomousReplyDecisions,
  listCandidateActions,
  listCandidates,
  listDrafts,
  listDueMeasurementWindows,
  listEngagementItems,
  listExperimentAssignments,
  listExperiments,
  listApprovedMainFeedItems,
  listPublicationMeasurementSeries,
  listPublicationAttempts,
  PUBLICATION_ATTEMPT_TERMINAL_STATES,
  listPersonaStanceEvents,
  listQueueItems,
  listQueueSources,
  listRecentMainFeedPublications,
  listRecentPublishedContent,
  listRecentPublishedReplies,
  markQueuePublished,
  releaseActQueueItemAfterNotSent,
  listResearchEvidence,
  listRelationshipEvents,
  listRelationshipProfiles,
  readRelationshipContext,
  recordAccountHealthObservation,
  recordAudienceAnalyticsSnapshot,
  recordCandidateAction,
  recordCandidateDisposition,
  recordGrowthOperatorMemoryReview,
  recordPerformanceSnapshot,
  recordPersonaStanceEvent,
  recordRelationshipEvent,
  recordUnderTheHoodSnapshot,
  markPublicationAttemptSendStarted,
  refreshLearnedRuleSuggestion,
  runStoreTransaction,
  retireLearnedRule,
  saveDraft,
  saveNicheProfile,
  saveQueueItem,
  setAiDefaultProfile,
  setAiRoleBinding,
  setExperimentMinimumCompletedPerVariant,
  setExperimentStatus,
  setExperimentSecondaryMetrics,
  upsertCandidates,
  updateAutonomousReplyDecision,
  resolveAiProfileForRole,
} from './store.js';
import { listAiRuntimeAvailability } from './ai_runtime.js';
import {
  buildWritingStrategyGenerationProvenance,
  classifyPublishedContent,
  getWritingStrategyGenerationContext,
  getWritingStrategyPreview,
  recommendWritingStrategy,
  selectWritingStrategy,
  selectWritingStrategyAsMissionAgent,
  validateWritingStrategyGenerationContext,
} from './writing_strategy.js';

const BROWSER_ARTIFACTS_FILE = path.join(os.homedir(), '.config', 'mcp-dev-bridge', 'browser-artifacts.json');
const BROWSER_ARTIFACTS_LOCK_FILE = `${BROWSER_ARTIFACTS_FILE}.x-growth.lock`;
const DRAFT_MEDIA_DIR = path.resolve('.x-media');

function queueBrowserMediaArtifactName(queueItemId) {
  const id = Number(queueItemId);
  if (!Number.isInteger(id) || id < 1) throw new Error('Browser media artifact requires a positive queue item ID.');
  return `x-growth.queue.${id}.media`;
}

async function readBrowserArtifactManifest() {
  try {
    const parsed = JSON.parse(await fs.readFile(BROWSER_ARTIFACTS_FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('manifest must be a JSON object');
    return parsed;
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw new Error(`Browser artifact manifest is unavailable or invalid: ${error.message}`);
  }
}

async function writeBrowserArtifactManifest(manifest) {
  const directory = path.dirname(BROWSER_ARTIFACTS_FILE);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = `${BROWSER_ARTIFACTS_FILE}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temporary, BROWSER_ARTIFACTS_FILE);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function withBrowserArtifactManifestLock(callback) {
  await fs.mkdir(path.dirname(BROWSER_ARTIFACTS_FILE), { recursive: true, mode: 0o700 });
  let handle = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      handle = await fs.open(BROWSER_ARTIFACTS_LOCK_FILE, 'wx', 0o600);
      await handle.writeFile(`${process.pid} ${Date.now()}\n`);
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const stat = await fs.stat(BROWSER_ARTIFACTS_LOCK_FILE).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > 30_000) {
        await fs.rm(BROWSER_ARTIFACTS_LOCK_FILE, { force: true }).catch(() => {});
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  if (!handle) throw new Error('Browser artifact manifest is busy; re-read publication state before claiming again.');
  try {
    return await callback();
  } finally {
    await handle.close().catch(() => {});
    await fs.rm(BROWSER_ARTIFACTS_LOCK_FILE, { force: true }).catch(() => {});
  }
}

async function registerQueueBrowserMediaArtifact(queueItemId, filePath, expectedSha256) {
  const artifact = queueBrowserMediaArtifactName(queueItemId);
  const resolved = await fs.realpath(path.resolve(String(filePath || '')));
  if (!resolved.startsWith(`${DRAFT_MEDIA_DIR}${path.sep}`)) {
    throw new Error('Browser media artifact must come from the Growth OS draft-media directory.');
  }
  const stat = await fs.stat(resolved);
  if (!stat.isFile()) throw new Error('Browser media artifact must resolve to a regular file.');
  const approvedHash = String(expectedSha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(approvedHash)) {
    throw new Error('Browser media artifact is not content-hash bound; reattach the media before publication.');
  }
  const actualHash = createHash('sha256').update(await fs.readFile(resolved)).digest('hex');
  if (actualHash !== approvedHash) {
    throw new Error('Browser media attachment bytes changed after approval; reattach and re-review before publication.');
  }
  await withBrowserArtifactManifestLock(async () => {
    const manifest = await readBrowserArtifactManifest();
    const existing = manifest[artifact];
    if (existing !== undefined && path.resolve(String(existing)) !== resolved) {
      throw new Error(`Browser media artifact ${artifact} already points to a different file; re-read claim state before acting.`);
    }
    manifest[artifact] = resolved;
    await writeBrowserArtifactManifest(manifest);
  });
  return { artifact, resolved };
}

async function unregisterQueueBrowserMediaArtifact(queueItemId, expectedPath = null) {
  const artifact = queueBrowserMediaArtifactName(queueItemId);
  return withBrowserArtifactManifestLock(async () => {
    const manifest = await readBrowserArtifactManifest();
    if (!Object.hasOwn(manifest, artifact)) return false;
    if (expectedPath && path.resolve(String(manifest[artifact])) !== path.resolve(String(expectedPath))) {
      throw new Error('Browser media artifact changed concurrently; refusing to remove a different approved file.');
    }
    delete manifest[artifact];
    await writeBrowserArtifactManifest(manifest);
    return true;
  });
}

async function readInput() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  if (!input.trim()) return {};
  return JSON.parse(input);
}

function requireCandidate(key) {
  if (!key || typeof key !== 'string' || !key.trim()) throw new Error('Candidate key is required (provide "key").');
  const candidate = getCandidate(key);
  if (!candidate) throw new Error(`Candidate not found: ${key}`);
  return candidate;
}

function requireDraft(id) {
  const draft = getDraft(Number(id));
  if (!draft) throw new Error(`Draft not found: ${id}`);
  return draft;
}

function requireConfirmedOrDelegated(confirmed, label, { requireLive = false } = {}) {
  if (confirmed === true) return { type: 'explicit_confirmation', grantRevision: null };
  try {
    const authority = requireGrowthOperatorDelegation({ actor: 'agent', requireLive });
    return { type: 'growth_operator', grantRevision: authority.grant.revision };
  } catch (error) {
    throw new Error(`${label} requires an explicit confirmation or a running Growth Operator delegation: ${error.message}`);
  }
}

function requireGrowthRunLease(runId, sessionId = '', now = Date.now()) {
  const expectedRunId = String(runId || '').trim();
  if (!expectedRunId) return null;
  const expectedSessionId = String(sessionId || '').trim();
  if (!expectedSessionId) throw new Error(`Growth Run ${expectedRunId} public mutation requires sessionId.`);
  const lease = getOperatorLeaseStatus({ now });
  if (!lease.active || String(lease.runId || '') !== expectedRunId) {
    throw new Error(`Growth Run ${expectedRunId} does not own the active operator lease.`);
  }
  if (String(lease.sessionId || '') !== expectedSessionId) {
    throw new Error(`Growth Run ${expectedRunId} is leased to session ${lease.sessionId || '(none)'}, not ${expectedSessionId}.`);
  }
  const renewedLease = renewOperatorLease(lease.leaseId, { now });
  const runtime = getGrowthAgentRuntimeStatus({ now });
  if (runtime.adapterType
    && String(runtime.sessionId || '') === expectedSessionId
    && (!runtime.runId || String(runtime.runId) === expectedRunId)) {
    heartbeatGrowthAgentRuntime({
      adapterType: runtime.adapterType,
      sessionId: expectedSessionId,
      runId: expectedRunId,
      accountHandle: runtime.accountHandle || '',
      capabilities: runtime.capabilities || {},
      lastError: runtime.lastError,
      now,
    });
  }
  return renewedLease;
}

const ACCOUNT_ANALYTICS_CONTENT_TYPES = new Set(['posts', 'replies', 'all']);
const ACCOUNT_ANALYTICS_AUDIENCE_METRICS = new Set([
  'likes',
  'impressions',
  'bookmarks',
  'shares',
  'new_follows',
  'replies',
  'reposts',
  'profile_visits',
]);

function observedAnalyticsNumber(input, label, aliases, { required = false } = {}) {
  for (const name of aliases) {
    if (!Object.hasOwn(input, name)) continue;
    const value = input[name];
    if (value == null || value === '' || value === '-') return required ? null : undefined;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`Invalid ${label}: ${value}`);
    return number;
  }
  return required ? null : undefined;
}

function normalizeAccountAnalyticsPost(post, index) {
  if (!post || typeof post !== 'object' || Array.isArray(post)) throw new Error(`analytics-record post ${index} must be an object.`);
  const id = String(post.id || post.tweetId || '').trim();
  if (!id) throw new Error(`analytics-record post ${index} requires id or tweetId.`);
  const impressions = observedAnalyticsNumber(post, 'impressions', ['impressions', 'views'], { required: true });
  const likes = observedAnalyticsNumber(post, 'likes', ['likes'], { required: true });
  const replies = observedAnalyticsNumber(post, 'replies', ['replies'], { required: true });
  const reposts = observedAnalyticsNumber(post, 'reposts', ['reposts', 'retweets'], { required: true });
  for (const [label, value] of [['impressions', impressions], ['likes', likes], ['replies', replies], ['reposts', reposts]]) {
    if (value == null) throw new Error(`analytics-record post ${index} requires observed ${label}; do not convert missing analytics to zero.`);
  }
  return {
    id,
    text: String(post.text || ''),
    timestamp: Number(post.publishedAt ?? post.timestamp ?? 0) || 0,
    views: impressions,
    likes,
    replies,
    retweets: reposts,
    bookmarks: observedAnalyticsNumber(post, 'bookmarks', ['bookmarks']),
    shares: observedAnalyticsNumber(post, 'shares', ['shares']),
    profileVisits: observedAnalyticsNumber(post, 'profile visits', ['profileVisits', 'profile_visits']),
    newFollows: observedAnalyticsNumber(post, 'new follows', ['newFollows', 'new_follows']),
    engagementRatePct: observedAnalyticsNumber(post, 'engagement rate', ['engagementRatePct', 'engagement_rate_pct', 'engagementRate']),
    mediaViews: observedAnalyticsNumber(post, 'media views', ['mediaViews', 'media_views']),
  };
}

function normalizeAudienceAnalyticsMetric(value) {
  return String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function sourceUsername(candidate) {
  if (candidate?.source !== 'x') return '';
  const title = String(candidate.title || '').trim();
  if (title.startsWith('@')) return title.slice(1).toLowerCase();
  const match = String(candidate.url || '').match(/x\.com\/([^/]+)/i);
  return match?.[1]?.toLowerCase() || '';
}

function observedMetric(metrics, ...names) {
  if (!metrics || typeof metrics !== 'object' || Array.isArray(metrics)) return undefined;
  for (const name of names) {
    if (!Object.hasOwn(metrics, name)) continue;
    const value = metrics[name];
    if (value == null || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return undefined;
}

function manualSourceType(payloadSource, url) {
  if (typeof payloadSource === 'string' && payloadSource.trim()) return payloadSource.trim();
  if (/^https?:\/\/(?:www\.)?x\.com\//i.test(url)) return 'x';
  if (/^https?:\/\/(?:www\.)?github\.com\//i.test(url)) return 'github';
  if (/^https?:\/\/news\.ycombinator\.com\//i.test(url)) return 'hn';
  if (/^https?:\/\//i.test(url)) return 'web';
  return 'manual';
}

function manualCandidate(payload) {
  const text = String(payload.text || '').trim();
  const url = String(payload.url || '').trim();
  if (!text) throw new Error('ingest requires text.');
  if (!url) throw new Error('ingest requires url.');
  const niche = classifyNiche(text);
  const metrics = {};
  for (const [key, value] of [
    ['views', observedMetric(payload.metrics, 'views')],
    ['likes', observedMetric(payload.metrics, 'likes')],
    ['retweets', observedMetric(payload.metrics, 'retweets', 'reposts')],
    ['replies', observedMetric(payload.metrics, 'replies')],
    ['bookmarks', observedMetric(payload.metrics, 'bookmarks')],
  ]) {
    if (value !== undefined) metrics[key] = value;
  }
  const urlAuthor = url.match(/x\.com\/([^/]+)/i)?.[1];
  return {
    key: payload.key || url,
    source: manualSourceType(payload.source, url),
    title: payload.author || payload.title || (urlAuthor ? `@${urlAuthor}` : '@manual'),
    text,
    url,
    timestamp: payload.timestamp ? Number(payload.timestamp) : 0,
    score: payload.score == null ? Number(niche.score || 0) : Number(payload.score),
    niche,
    metrics,
  };
}

function suppliedOperatorSource(payload) {
  if (payload.source && typeof payload.source === 'object' && !Array.isArray(payload.source)) return payload.source;
  return payload.text || payload.url ? payload : null;
}

function resolveOperatorCandidate(payload) {
  const supplied = suppliedOperatorSource(payload);
  if (!supplied) return requireCandidate(payload.key);
  const normalized = manualCandidate({ ...supplied, key: supplied.key || payload.key });
  const key = candidateKey(normalized);
  const existing = getCandidate(key);
  const candidate = existing ? {
    ...existing,
    ...normalized,
    timestamp: normalized.timestamp || existing.timestamp,
    metrics: { ...(existing.metrics || {}), ...(normalized.metrics || {}) },
  } : normalized;
  upsertCandidates([candidate], { saved: false });
  return requireCandidate(key);
}

function operatorSourceContext(payload) {
  const suppliedContext = payload.sourceContext && typeof payload.sourceContext === 'object' && !Array.isArray(payload.sourceContext)
    ? payload.sourceContext
    : null;
  const source = suppliedOperatorSource(payload);
  const publicationVerification = payload.publicationVerification && typeof payload.publicationVerification === 'object' && !Array.isArray(payload.publicationVerification)
    ? payload.publicationVerification
    : null;
  if (!suppliedContext && !source && !publicationVerification) return null;
  return {
    ...(suppliedContext || {}),
    ...(source ? {
      observedAt: source.observedAt ?? suppliedContext?.observedAt,
      sourceTimestamp: source.timestamp ?? suppliedContext?.sourceTimestamp,
      sourceKinds: Array.isArray(source.sourceKinds) ? source.sourceKinds : suppliedContext?.sourceKinds,
      metrics: source.metrics && typeof source.metrics === 'object' && !Array.isArray(source.metrics)
        ? source.metrics
        : suppliedContext?.metrics || {},
    } : {}),
    ...(publicationVerification ? { publicationVerification } : {}),
  };
}

function result(value) {
  process.stdout.write(`${JSON.stringify(value, null, process.stdout.isTTY ? 2 : 0)}\n`);
}

function engagementPacket(queueItem) {
  const candidate = getCandidate(queueItem.candidateKey);
  const draft = getDraftByCandidate(queueItem.candidateKey);
  const relationship = queueItem.targetUsername ? getRelationshipProfile(queueItem.targetUsername) : null;
  return { queueItem, candidate, draft, relationship };
}

function compactEngagementPacket(queueItem) {
  const candidate = getCandidate(queueItem.candidateKey);
  const priorityJudgment = activeAgentPriorityJudgment(queueItem);
  return {
    id: queueItem.id,
    candidateKey: queueItem.candidateKey,
    source: {
      url: candidate?.url || queueItem.candidateKey,
      text: candidate?.text || '',
      timestamp: candidate?.timestamp || null,
    },
    targetUsername: queueItem.targetUsername || null,
    targetTweetId: queueItem.targetTweetId || null,
    engagementKind: queueItem.engagementKind,
    sourceClass: queueItem.engagement?.sourceClass || null,
    status: queueItem.status,
    priority: priorityJudgment?.score ?? queueItem.priority,
    heuristicPriority: queueItem.engagement?.engagePriority ?? queueItem.priority,
    agentPriorityJudgment: priorityJudgment,
    urgency: queueItem.urgency,
    expiresAt: queueItem.expiresAt,
    contribution: {
      summary: queueItem.contributionSummary || '',
      archetype: queueItem.replyArchetype || '',
    },
  };
}

const DETAIL_HINT = 'pass {"detail":true} for full evidence';
const COMPACT_TERMINAL_ATTEMPT_LIMIT = 10;

function omitKeys(value, keys) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

function pickKeys(value, keys) {
  return Object.fromEntries(keys.filter((key) => key in value).map((key) => [key, value[key]]));
}

// Per-reply text is dropped from repetition evidence once it grows past 1 KB.
function compactRepetition(repetition) {
  const body = { ...repetition };
  if (JSON.stringify(body.examples ?? []).length > 1024) delete body.examples;
  return body;
}

// Reason evidence runs to ~1.6 KB per saturated target; keep who and how much.
function compactHealthReasons(reasons) {
  return reasons.map((reason) => ({
    ...omitKeys(reason, ['provenance']),
    ...pickKeys(reason.provenance ?? {}, ['username', 'pressure', 'band']),
  }));
}

function compactAccountHealth(summary) {
  return {
    ...pickKeys(summary, ['generatedAt', 'latestObservation', 'networkQuality', 'interactionYield', 'interactionCounts']),
    health: { ...omitKeys(summary.health, ['provenance']), reasons: compactHealthReasons(summary.health.reasons) },
    saturation: {
      distribution: summary.saturation.distribution,
      topTargets: summary.saturation.targets.slice(0, 5).map((target) => pickKeys(target, ['username', 'pressure', 'band'])),
    },
    repetition: compactRepetition(summary.repetition),
    compact: true,
    detailHint: DETAIL_HINT,
  };
}

function compactOperatorStatus(status) {
  return {
    ...status,
    accountHealth: { ...status.accountHealth, reasons: compactHealthReasons(status.accountHealth.reasons) },
    persona: pickKeys(status.persona, ['id', 'version', 'dailyTone']),
    personaHint: 'persona-model',
    readiness: { ...omitKeys(status.readiness, ['accountHealth', 'sensors']), sensorsOmitted: true },
    compact: true,
    detailHint: DETAIL_HINT,
  };
}

function compactQueue(response) {
  return {
    drafts: response.drafts.map((draft) => omitKeys(draft, ['editor'])),
    queueItems: response.queueItems.map((item) => ({
      ...omitKeys(item, ['engagement']),
      engagePriority: item.engagement?.engagePriority ?? null,
    })),
    compact: true,
    detailHint: DETAIL_HINT,
  };
}

function compactPublicationAttempts(response) {
  const terminal = response.attempts.filter((attempt) => PUBLICATION_ATTEMPT_TERMINAL_STATES.has(attempt.state));
  const keptTerminal = new Set(terminal.slice(0, COMPACT_TERMINAL_ATTEMPT_LIMIT));
  return {
    attempts: response.attempts.filter((attempt) => !PUBLICATION_ATTEMPT_TERMINAL_STATES.has(attempt.state) || keptTerminal.has(attempt)),
    counts: getPublicationAttemptCounts(),
    omittedTerminal: Math.max(0, terminal.length - COMPACT_TERMINAL_ATTEMPT_LIMIT),
    readiness: response.readiness,
    compact: true,
    detailHint: DETAIL_HINT,
  };
}

// Writer provenance is the same four fields on every path; the raw execution record
// also carries the full request and response envelope.
export function compactWriterExecution(execution) {
  if (!execution || typeof execution !== 'object') return execution ?? null;
  return {
    invocationId: execution.invocationId ?? null,
    runtime: execution.runtime ?? null,
    model: execution.model ?? null,
    reasoning: execution.reasoning ?? null,
  };
}

// Reply preparation carries the 2x16 candidate check array and the operator model
// report. `act` needs the text, the target and the writer provenance.
export function compactReplyGenerateResult(prepared) {
  // Operator mode returns the packet, contract and schema the operator writes from;
  // there is no generated text to compact.
  if (prepared?.status === 'operator_writes') return prepared;
  return {
    status: prepared.status,
    text: prepared.text,
    writerInvocationId: prepared.writerInvocationId,
    writer: compactWriterExecution(prepared.writer),
    draftId: prepared.draftId,
    behavior: prepared.behavior,
    targetTweetId: prepared.targetTweetId,
    targetUrl: prepared.targetUrl,
    candidateKey: prepared.candidateKey,
    ...(prepared.topicBrief ? { topicBrief: prepared.topicBrief } : {}),
    publicationAuthority: prepared.publicationAuthority ?? false,
    reviewSummary: prepared.replyReview
      ? { selection: prepared.replyReview.selection ?? null, reason: prepared.replyReview.reason ?? '' }
      : null,
    compact: true,
    detailHint: DETAIL_HINT,
  };
}

// Writer generation returns the full quality analysis, the draft editor record and
// the queue item engagement packet. The operator needs the text, the review verdict
// and the routing state.
export function compactWriterGenerateResult(generated, detail = false) {
  const writer = generated.output.execution;
  if (detail === true) {
    return { draft: generated.saved, queueItem: generated.queueItem, analysis: generated.analysis,
      decision: generated.output.decision, writerInvocationId: writer?.invocationId || null,
      writer, publicationAuthority: false };
  }
  const saved = generated.saved;
  const queueItem = generated.queueItem;
  return {
    draft: saved ? {
      ...omitKeys(saved, ['editor']),
      contentReview: saved.editor?.contentReview ? {
        passed: Boolean(saved.editor.contentReview.passed),
        available: saved.editor.contentReview.available ?? true,
        issues: saved.editor.contentReview.issues || [],
        voiceIssues: saved.editor.contentReview.voiceIssues || [],
      } : null,
      behavior: saved.editor?.behavior ?? null,
    } : saved,
    queueItem: queueItem ? {
      ...omitKeys(queueItem, ['engagement']),
      engagePriority: queueItem.engagement?.engagePriority ?? null,
    } : queueItem,
    decision: generated.output.decision,
    writerInvocationId: writer?.invocationId || null,
    writer: compactWriterExecution(writer),
    publicationAuthority: false,
    compact: true,
    detailHint: DETAIL_HINT,
  };
}

// Scout cards for an agent choosing what to act on: identity, exact text and measured
// numbers. Heuristic shape labels and the prose restatement of the metrics are detail.
function compactScoutCard(card) {
  if (card.tier === 'T1') {
    return {
      ...omitKeys(card, ['contentStyle', 'hookLabels', 'styleLabels', 'independentResearchFormats', 'reason']),
      metrics: omitKeys(card.metrics, ['viralTier', 'bookmarksPerThousandViews']),
    };
  }
  const kept = Object.fromEntries(Object.entries(card).filter(([, value]) => value !== null));
  // pace.learning already carries the same recommendations.
  if (card.tier === 'T2') kept.reason = omitKeys(card.reason, ['learningRecommendations']);
  return kept;
}

function engagementRefreshOptions(payload) {
  const key = String(payload.key || '').trim();
  return {
    refreshResponses: payload.refreshResponses === true,
    refreshTargetTimelines: payload.refreshTargetTimelines === true,
    candidateKeys: key ? [key] : [],
  };
}

function engagementRead(payload, { refresh = null, compact = false } = {}) {
  const requestedMinPriority = Number(payload.minPriority || 0);
  const requestedLimit = Math.max(1, Math.min(200, Number(payload.limit || 50)));
  const items = listEngagementItems({
    status: payload.status || undefined,
    minPriority: 0,
    includeExpired: Boolean(payload.includeExpired),
    limit: 200,
  })
    .map((item) => {
      const priorityJudgment = activeAgentPriorityJudgment(item);
      return priorityJudgment ? { ...item, priority: priorityJudgment.score } : item;
    })
    .filter((item) => Number(item.priority || 0) >= requestedMinPriority)
    .sort((left, right) => Number(right.priority || 0) - Number(left.priority || 0)
      || Number(right.updatedAt || 0) - Number(left.updatedAt || 0))
    .slice(0, requestedLimit);
  const packets = items.map(compact ? compactEngagementPacket : engagementPacket);
  const kindOf = (item) => compact ? item.engagementKind : item.queueItem.engagementKind;
  const accountHealth = getAccountHealthSummary();
  return {
    refresh: refresh ? {
      refreshed: refresh.refreshed,
      rejected: refresh.rejected,
      expired: refresh.expired,
      errors: refresh.errors,
    } : null,
    accountHealth: compact
      ? { generatedAt: accountHealth.generatedAt, health: accountHealth.health }
      : accountHealth,
    activeConversations: packets.filter((item) => kindOf(item) !== 'initial_reply'),
    newOpportunities: packets.filter((item) => kindOf(item) === 'initial_reply'),
  };
}

function schedulerContext(now) {
  const recentPosts = listRecentMainFeedPublications({ limit: 20 });
  return {
    now,
    recentPosts,
    lastMainFeedPostAt: recentPosts[0]?.publishedAt ?? null,
    learnedRules: listAcceptedLearnedRules({ limit: 500 }),
  };
}

function recentTopicBalance(windowSize = null) {
  const settings = getActiveNicheProfile().topicBalance;
  const boundedWindow = Math.max(10, Math.min(100, Number(windowSize ?? settings.windowSize)));
  const groups = getActiveContentGroups().filter((group) => Number(group.targetShare || 0) > 0);
  const targetTotal = groups.reduce((sum, group) => sum + Number(group.targetShare || 0), 0);
  if (!groups.length || targetTotal <= 0) return { sampleSize: 0, groups: {}, enabled: false };

  const eligibleTags = new Set(groups.map((group) => group.tag));
  const recent = [
    ...listRecentMainFeedPublications({ limit: boundedWindow }),
    ...listRecentPublishedContent({ kind: 'reply', limit: boundedWindow }),
  ]
    .sort((left, right) => Number(right.publishedAt || right.updatedAt || 0) - Number(left.publishedAt || left.updatedAt || 0))
    .slice(0, boundedWindow);
  const counts = new Map(groups.map((group) => [group.tag, 0]));
  let sampleSize = 0;

  for (const item of recent) {
    const candidate = getCandidate(item.candidateKey);
    const tags = (candidate?.niche?.status === 'current' ? candidate.niche.tags : classifyNiche(item.text || item.body || '').tags)
      .filter((tag) => eligibleTags.has(tag));
    if (!tags.length) continue;
    sampleSize += 1;
    const share = 1 / tags.length;
    for (const tag of tags) counts.set(tag, Number(counts.get(tag) || 0) + share);
  }

  return {
    enabled: Number(settings.strength || 0) > 0 && Number(settings.maxAdjustment || 0) > 0,
    settings: { ...settings, windowSize: boundedWindow },
    sampleSize,
    groups: Object.fromEntries(groups.map((group) => {
      const targetShare = (Number(group.targetShare || 0) / targetTotal) * 100;
      const observedShare = sampleSize ? (Number(counts.get(group.tag) || 0) / sampleSize) * 100 : 0;
      return [group.tag, {
        targetShare: Math.round(targetShare * 10) / 10,
        observedShare: Math.round(observedShare * 10) / 10,
        deficit: Math.round((targetShare - observedShare) * 10) / 10,
      }];
    })),
  };
}

function candidateTopicBalance(candidate, topicBalance) {
  if (!topicBalance?.enabled) return { adjustment: 0, matchedTags: [], reason: 'Topic balance is disabled because no active target shares are configured.' };
  const matchedTags = (candidate?.niche?.tags || []).filter((tag) => topicBalance.groups[tag]);
  if (!matchedTags.length) return { adjustment: 0, matchedTags: [], reason: 'Candidate does not match a target-share topic.' };
  const strongest = matchedTags
    .map((tag) => ({ tag, ...topicBalance.groups[tag] }))
    .sort((left, right) => right.deficit - left.deficit)[0];
  const strength = Number(topicBalance.settings?.strength || 0);
  const maxAdjustment = Number(topicBalance.settings?.maxAdjustment || 0);
  const adjustment = Math.max(-maxAdjustment, Math.min(maxAdjustment, Math.round(strongest.deficit * strength)));
  return {
    adjustment,
    matchedTags,
    targetShare: strongest.targetShare,
    observedShare: strongest.observedShare,
    deficit: strongest.deficit,
    reason: `${strongest.tag} is ${strongest.deficit >= 0 ? 'under' : 'over'} its configured rolling target by ${Math.abs(strongest.deficit)} percentage points.`,
  };
}

function growthOperatorPacket(candidate, sourceKinds = [], topicBalance = null) {
  const opportunity = inspectGrowthOpportunity(candidate.key);
  const disposition = getCandidateDisposition(candidate.key);
  const sourceKind = sourceKinds.includes('x_momentum') ? 'x_momentum' : sourceKinds[0] || null;
  const observedMomentum = sourceKind ? getSourceMomentum(candidate.key, sourceKind) : null;
  const style = extractViralStyleFeatures({ text: candidate.text || '' });
  const scores = opportunity.scores;
  const recommendation = opportunity.recommendation;
  const route = recommendation.pipeline;
  const borrowedDistribution = ['reply', 'quote', 'repost'].includes(route);
  const ageHours = candidate.timestamp ? Math.max(0, (Date.now() - Number(candidate.timestamp)) / 3_600_000) : null;
  const viewsPerHour = candidate.viral?.viewsPerHour == null ? null : Math.round(Number(candidate.viral.viewsPerHour));
  const observedViewsPerHour = observedMomentum?.deltas?.views?.perHour == null ? null : Math.round(Number(observedMomentum.deltas.views.perHour));
  const sourceViews = observedMetric(candidate.metrics, 'views') ?? null;
  const sourceReplies = observedMetric(candidate.metrics, 'replies') ?? null;
  const repliesPerThousandViews = sourceViews != null && sourceViews > 0 && sourceReplies != null
    ? Math.round((sourceReplies / sourceViews) * 1_000 * 10) / 10
    : null;
  const discoveryQuality = assessDiscoveryQuality(candidate.text || '');
  const lowSignal = candidate.source === 'x'
    && sourceViews != null
    && sourceViews < 100
    && !candidate.viral?.tier
    && scores.relationshipPotential <= 0;
  const urgency = recommendation.action === 'ignore'
    ? 'blocked'
    : candidate.viral?.tier === 'breakout' || (viewsPerHour != null && viewsPerHour >= 1_000) || (ageHours != null && ageHours <= 3)
      ? 'now'
      : ageHours != null && ageHours <= 12
        ? 'soon'
        : 'normal';
  const topicBalanceDecision = candidateTopicBalance(candidate, topicBalance);
  const heuristicPriority = Math.round(
    scores.reachPotential * 0.45
      + scores.conversationPotential * 0.25
      + scores.followPotential * 0.20
      + scores.relationshipPotential * 0.10
      + (borrowedDistribution ? 8 : 0)
      + (urgency === 'now' ? 8 : urgency === 'soon' ? 3 : 0)
      + topicBalanceDecision.adjustment
      - (lowSignal ? 25 : 0)
      - (recommendation.action === 'ignore' ? 60 : 0)
  );
  const priorityJudgment = activeAgentPriorityJudgment(getQueueItemByCandidate(candidate.key));
  const operatorPriority = priorityJudgment?.score ?? heuristicPriority;
  return {
    key: candidate.key,
    url: candidate.url,
    author: candidate.title,
    text: candidate.text,
    sourceKinds,
    sourceTimestamp: candidate.timestamp || null,
    metrics: candidate.metrics || {},
    recommendation,
    operatorPriority,
    heuristicPriority,
    agentPriorityJudgment: priorityJudgment,
    priorityBasis: priorityJudgment
      ? 'Active Growth Run agent judgment. The heuristic score remains visible as evidence but is not sovereign; the reasoning operator may re-rank from live momentum, source quality, thread crowding, relationship value, current style context, and Hamza fit.'
      : 'Empirical operator heuristic: Reach 45%, Conversation 25%, Follow 20%, Relationship 10%, plus borrowed-distribution, freshness, bounded configured topic-balance adjustments, and a low-signal penalty for unproven X sources. Not an X ranking-law claim.',
    topicBalance: topicBalanceDecision,
    urgency,
    distribution: {
      borrowed: borrowedDistribution,
      leverage: borrowedDistribution ? 'borrowed_distribution' : 'owned_distribution',
      reason: borrowedDistribution
        ? `${route} can enter an existing source/conversation graph while it is active.`
        : 'Original content builds owned profile proof but receives no source-conversation distribution by format alone.',
    },
    crowding: {
      replies: sourceReplies,
      views: sourceViews,
      repliesPerThousandViews,
      interpretation: 'Lower reply density can indicate a less crowded conversation surface, but this is observational and is not currently used in operatorPriority.',
    },
    momentum: {
      tier: candidate.viral?.tier || null,
      ageHours: ageHours == null ? null : Math.round(ageHours * 10) / 10,
      viewsPerHour,
      engagementsPerHour: candidate.viral?.engagementsPerHour == null ? null : Math.round(Number(candidate.viral.engagementsPerHour) * 10) / 10,
      observedViewsPerHour,
      observed: observedMomentum,
    },
    potentials: {
      reach: scores.reachPotential,
      follow: scores.followPotential,
      conversation: scores.conversationPotential,
      relationship: scores.relationshipPotential,
    },
    growthFit: opportunity.growthFit,
    discoveryQuality,
    signal: {
      low: lowSignal,
      reason: lowSignal
        ? 'Fewer than 100 observed views, no viral tier, and no relationship signal; keep available for diagnostics but do not let freshness alone make it an execution leader.'
        : 'No low-signal suppression matched.',
    },
    sourceStyle: {
      hookLabels: style.hookLabels,
      styleLabels: style.styleLabels,
      wordCount: style.wordCount,
      sentenceCount: style.sentenceCount,
      paragraphCount: style.paragraphCount,
      firstLineChars: style.firstLineChars,
      numberCount: style.numberCount,
      hashtagCount: style.hashtagCount,
    },
    disposition,
    actionable: recommendation.action !== 'ignore' && disposition?.active !== true && !lowSignal,
    execution: {
      route,
      automaticMainFeedAfterApproval: ['original', 'quote', 'thread'].includes(route),
      autonomousReplyCandidate: route === 'reply',
      manualFinalActionRequired: route === 'repost',
    },
    styleTransfer: {
      principle: 'Source style is observational context only. Transfer no wording and do not turn source morphology into a writing rule.',
      directives: [
        'Select and persist the behavior purpose/mode/affect/depth before final writing.',
        'Use only the structure and information depth that the selected act actually needs; short social acts and long technical explanations are both valid.',
        'Keep the object and point legible without forcing a hook, block count, question, number, hashtag treatment, or technical wrinkle.',
        'Let the versioned persona govern decisiveness, warmth, humor, skepticism, and social range; factual and biographical provenance remain separate.',
      ],
    },
    persona: getPersonaModelSummary(),
  };
}

export function growthRead(payload = {}) {
  const snapshots = SOURCE_SNAPSHOT_KINDS.map((kind) => getDiscoverSnapshot(kind));
  const merged = new Map();
  for (const snapshot of snapshots) {
    for (const candidate of snapshot.candidates) {
      if (candidate.source === 'x' && sourceUsername(candidate) === 'ham_zax') continue;
      const current = merged.get(candidate.key) || { candidate, sourceKinds: [] };
      if (snapshot.kind === 'x_momentum') current.candidate = candidate;
      if (!current.sourceKinds.includes(snapshot.kind)) current.sourceKinds.push(snapshot.kind);
      merged.set(candidate.key, current);
    }
  }
  const topicBalance = recentTopicBalance(payload.topicWindow == null ? null : Number(payload.topicWindow));
  const includeIgnored = payload.includeIgnored === true;
  const includeDisposed = payload.includeDisposed === true;
  const includeLowSignal = payload.includeLowSignal === true;
  const items = [...merged.values()]
    .map(({ candidate }) => growthOperatorPacket(candidate, getCandidateSourceKinds(candidate.key), topicBalance))
    .filter((item) => !item.growthFit || item.growthFit.allowed || includeIgnored)
    .filter((item) => item.discoveryQuality.allowed)
    .filter((item) => includeLowSignal || item.signal?.low !== true)
    .filter((item) => includeIgnored || item.recommendation.action !== 'ignore')
    .filter((item) => includeDisposed || item.disposition?.active !== true)
    .sort((left, right) => right.operatorPriority - left.operatorPriority)
    .slice(0, Math.max(1, Math.min(50, Number(payload.limit || 12))));
  return {
    snapshots: snapshots.map((snapshot) => ({
      kind: snapshot.kind,
      fetchedAt: snapshot.fetchedAt,
      lastRefreshAttemptAt: snapshot.lastRefreshAttemptAt,
      candidateCount: snapshot.candidates.length,
      error: snapshot.error,
      legacyFallback: snapshot.legacyFallback,
    })),
    topicBalance,
    items,
  };
}

function compactGrowthItem(item) {
  if (!item) return null;
  const discoveryQuality = item.discoveryQuality.allowed
    ? { allowed: true }
    : item.discoveryQuality;
  return {
    key: item.key,
    url: item.url,
    author: item.author,
    text: item.text,
    sourceKinds: item.sourceKinds,
    recommendation: item.recommendation,
    operatorPriority: item.operatorPriority,
    heuristicPriority: item.heuristicPriority,
    agentPriorityJudgment: item.agentPriorityJudgment,
    urgency: item.urgency,
    momentum: {
      tier: item.momentum.tier,
      ageHours: item.momentum.ageHours,
      viewsPerHour: item.momentum.viewsPerHour,
      engagementsPerHour: item.momentum.engagementsPerHour,
      observedViewsPerHour: item.momentum.observedViewsPerHour,
    },
    potentials: item.potentials,
    discoveryQuality,
    execution: item.execution,
  };
}

function compactScheduleDecision(decision) {
  if (!decision) return null;
  return {
    queueItemId: decision.item.id,
    candidateKey: decision.item.candidateKey,
    pipeline: decision.item.pipeline,
    status: decision.item.status,
    eligible: decision.eligible,
    priority: decision.priority,
    recommendedAt: decision.recommendedAt,
    reason: decision.reason,
    blockers: decision.blockers,
    warnings: decision.warnings,
  };
}

const AUTOMATION_RUNTIME_STATE_KEY = 'automation_runtime';

function automationRuntimeStatus(now) {
  const configuredPollMinutes = Number(process.env.POLL_MINUTES || 30);
  const pollMinutes = Number.isFinite(configuredPollMinutes) && configuredPollMinutes > 0 ? configuredPollMinutes : 30;
  const staleAfterMinutes = pollMinutes * 2;
  const staleAfterMs = staleAfterMinutes * 60_000;
  let heartbeat = null;
  try {
    const raw = getAppState(AUTOMATION_RUNTIME_STATE_KEY, null);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) heartbeat = parsed;
  } catch {
    heartbeat = null;
  }

  if (!heartbeat) {
    return {
      heartbeatRecorded: false,
      status: 'not_recorded',
      stale: null,
      inProgress: false,
      cycleStartedAt: null,
      cycleFinishedAt: null,
      lastHealthyCompletionAt: null,
      latestError: null,
      staleAfterMinutes,
    };
  }

  const cycleStartedAt = Number(heartbeat.cycleStartedAt) || null;
  const cycleFinishedAt = Number(heartbeat.cycleFinishedAt) || null;
  const lastHealthyCompletionAt = Number(heartbeat.lastHealthyCompletionAt) || null;
  const inProgress = heartbeat.inProgress === true;
  const stale = lastHealthyCompletionAt == null || now - lastHealthyCompletionAt > staleAfterMs;
  let status = 'healthy';
  if (inProgress) status = 'in_progress';
  else if (heartbeat.latestError) status = 'error';
  else if (stale) status = 'stale';

  return {
    heartbeatRecorded: true,
    status,
    stale,
    inProgress,
    cycleStartedAt,
    cycleFinishedAt,
    lastHealthyCompletionAt,
    latestError: heartbeat.latestError || null,
    staleAfterMinutes,
  };
}

function operatorStatus(payload = {}) {
  const now = payload.now == null ? Date.now() : Number(payload.now);
  if (!Number.isFinite(now)) throw new Error('operator-status now must be numeric when supplied.');
  const growth = growthRead({ limit: Math.max(1, Math.min(10, Number(payload.growthLimit || 3))) });
  const engagementItems = listEngagementItems({ includeExpired: false, limit: Math.max(1, Math.min(20, Number(payload.engagementLimit || 6))) });
  const activeConversations = engagementItems.filter((item) => item.engagementKind !== 'initial_reply').map(compactEngagementPacket);
  const newReplies = engagementItems.filter((item) => item.engagementKind === 'initial_reply').map(compactEngagementPacket);
  const approved = listApprovedMainFeedItems({ automatedOnly: true, limit: 100 });
  const scheduleDecisions = rankMainFeedItems(approved, schedulerContext(now));
  const dueMeasurements = listDueMeasurementWindows(now);
  const replyGrant = getAutonomousReplyGrant();
  const replyRuntime = getAutonomousReplyRuntime();
  const remainingReplyBudget = replyGrant.liveBudget == null
    ? null
    : Math.max(0, Number(replyGrant.liveBudget) - Number(replyGrant.budgetUsed || 0));
  const eligibleBrowserReplies = listAutonomousReplyDecisions({ decision: 'eligible_live', limit: 100 })
    .filter((decision) => decision.claimedAt == null);
  const browserReadCredentialsPresent = Boolean(process.env.AUTH_TOKEN);
  const xApiAccessToken = String(process.env.X_API_ACCESS_TOKEN || '').trim();
  const xApiAccessTokenPresent = Boolean(xApiAccessToken);
  const autoPostEnabled = String(process.env.AUTO_POST || 'false').toLowerCase() === 'true';
  const firstEligibleScheduleDecision = scheduleDecisions.find((decision) => decision.eligible) || null;
  const nextScheduleDecision = xApiAccessTokenPresent
    ? scheduleDecisions.find((decision) => decision.eligible
      && getXApiMainFeedCapability(decision.item, { accessToken: xApiAccessToken }).supported) || firstEligibleScheduleDecision
    : firstEligibleScheduleDecision;
  const nextTransportCapability = nextScheduleDecision
    ? getXApiMainFeedCapability(nextScheduleDecision.item, { accessToken: xApiAccessToken })
    : null;
  const accountHealth = getAccountHealthSummary({ now });
  const readiness = getOperatorReadiness({ now });
  const browserAgentReady = readiness.transports.browserAgent.runtimeAttached
    && readiness.transports.browserAgent.browserMutation
    && readiness.transports.browserAgent.xAuthenticated
    && readiness.transports.browserAgent.accountVerified;
  const currentPersonaVersion = getPersonaModelSummary().version;
  const integrityWarnings = [
    ...scheduleDecisions
      .filter((decision) => decision.item.status === 'approved' && decision.blockers.some((blocker) => blocker.code === 'HARD_GATES_NOT_PASSED'))
      .map((decision) => ({
        code: 'APPROVED_ITEM_GATES_FAILED',
        queueItemId: decision.item.id,
        candidateKey: decision.item.candidateKey,
        message: 'Approved queue state exists, but current draft/media hard gates do not pass. Inspect approval integrity before publication.',
      })),
    ...scheduleDecisions
      .filter((decision) => decision.item.status === 'approved'
        && decision.item.approvalAuthority?.type === 'mission_agent'
        && String(decision.item.behavior?.personaModelVersion || '') !== String(currentPersonaVersion || ''))
      .map((decision) => ({
        code: 'DELEGATED_APPROVAL_PERSONA_STALE',
        queueItemId: decision.item.id,
        candidateKey: decision.item.candidateKey,
        approvedPersonaModelVersion: decision.item.behavior?.personaModelVersion || null,
        currentPersonaModelVersion: currentPersonaVersion || null,
        message: 'Delegated approval predates the current persona model and must be re-reviewed before publication.',
      })),
  ];
  return {
    generatedAt: now,
    account: getCurrentAccountSnapshot({ now }),
    persona: getPersonaModelSummary(),
    accountHealth: { state: accountHealth.health.state, reasons: accountHealth.health.reasons, generatedAt: accountHealth.generatedAt },
    laneChampions: {
      activeConversationKey: activeConversations[0]?.candidateKey || null,
      newReplyKey: newReplies[0]?.candidateKey || null,
      discoveryKey: growth.items[0]?.key || null,
      approvedMainFeedQueueItemId: (nextScheduleDecision || scheduleDecisions[0])?.item.id || null,
    },
    scoreBoundary: 'Priorities are comparable only within their lane; arbitrate lane champions by relevance, contribution, urgency, relationship continuity, claim confidence, and execution readiness.',
    discovery: { snapshots: growth.snapshots, top: growth.items.map(compactGrowthItem) },
    engagement: { activeConversations, newReplies, cachedRead: true },
    runtime: {
      automation: automationRuntimeStatus(now),
      operatorLease: getOperatorLeaseStatus({ now }),
    },
    growthOperator: getGrowthOperatorMainFeedStatus({ now }),
    readiness,
    execution: {
      mainFeed: {
        autoPostEnabled,
        credentialsPresent: xApiAccessTokenPresent,
        browserReadCredentialsPresent,
        configured: Boolean((autoPostEnabled && xApiAccessTokenPresent) || browserAgentReady),
        mutationTransport: xApiAccessTokenPresent ? 'x_api_v2' : browserAgentReady ? 'browser_agent' : 'none',
        blockingReason: xApiAccessTokenPresent
          ? (nextTransportCapability?.supported === false ? nextTransportCapability.code : null)
          : browserAgentReady ? null : 'compliant_transport_unavailable',
        preflight: xApiAccessTokenPresent
          ? 'X API v2 user access token is configured for the background daemon. Publication still remains queue/gate/capability checked; no test post is emitted for preflight.'
          : browserAgentReady
            ? `Attached browser-agent runtime is authenticated as @${readiness.transports.browserAgent.accountObserved || readiness.transports.browserAgent.accountExpected} and may claim eligible Growth Operator work through the canonical browser claim.`
            : 'No X API v2 user access token is configured for the background daemon. Browser publication requires an attached authenticated Growth Operator runtime.',
        next: compactScheduleDecision(nextScheduleDecision),
        nextTransportCapability,
        blocked: scheduleDecisions.filter((decision) => !decision.eligible).slice(0, 5).map(compactScheduleDecision),
      },
      autonomousReply: {
        state: replyGrant.state,
        mode: replyGrant.mode,
        remainingBudget: remainingReplyBudget,
        nextExpectedRefreshAt: replyRuntime.nextExpectedRefreshAt || null,
        lastError: replyRuntime.lastError || null,
      },
      browserAgentTransport: {
        owner: 'operator_runtime',
        preferred: 'browser-fast',
        diagnostics: 'browser-devtools',
        fallback: 'webharness_bundled_agent_browser_cli',
        fallbackRuntime: '/home/hamza/repo/webharness/node_modules/agent-browser/bin/agent-browser.js',
        secondaryFallback: 'global_agent-browser_cli',
        rawFallback: 'disabled_legacy_repository_browser_writer',
        availability: browserAgentReady ? 'ready' : readiness.transports.browserAgent.runtimeAttached ? 'attached_limited' : 'not_attached',
        accountExpected: readiness.transports.browserAgent.accountExpected,
        accountObserved: readiness.transports.browserAgent.accountObserved,
        accountVerified: readiness.transports.browserAgent.accountVerified,
        browserRead: readiness.transports.browserAgent.browserRead,
        browserMutation: readiness.transports.browserAgent.browserMutation,
        xAuthenticated: readiness.transports.browserAgent.xAuthenticated,
        mainFeedClaimCommand: 'browser-publish-claim',
        replyClaimCommand: 'browser-reply-claim',
        eligibleLiveReplyCount: eligibleBrowserReplies.length,
      },
      browserAndContentExtension: browserAgentReady
        ? 'Browser-agent execution is currently attached, authenticated, and account-verified. Continue to use browser-fast for routine X work and x-content judgment in the owning reasoning runtime.'
        : 'No ready browser-agent runtime is attached right now. At the next Growth Agent wake, verify browser-fast authentication/account state before any mutation.',
    },
    measurements: {
      dueCount: dueMeasurements.length,
      due: dueMeasurements.slice(0, 10).map((item) => ({
        queueItemId: item.queueItemId,
        tweetId: item.tweetId,
        windowMinutes: item.windowMinutes,
        dueAt: item.dueAt,
      })),
    },
    memoryCheckpoint: getGrowthOperatorMemoryCheckpoint(),
    integrityWarnings,
    readOnly: true,
  };
}

function aiProfileCapability(profile) {
  if (!profile) return 'unsupported';
  if (profile.runtime === 'codex' || profile.runtime === 'opencode' || profile.runtime === 'agy') return 'supported';
  if (profile.runtime === 'pi') return 'compatible_fallback';
  if (profile.runtime !== 'direct_api') return 'unsupported';
  const configured = profile.settings?.structuredOutput;
  if (['supported', 'compatible_fallback', 'unknown', 'unsupported'].includes(configured)) return configured;
  return profile.providerKind === 'openai' ? 'supported' : 'compatible_fallback';
}

function safeAiProfile(profile) {
  if (!profile) return null;
  return {
    id: profile.id,
    name: profile.name,
    runtime: profile.runtime,
    providerKind: profile.providerKind,
    baseUrl: profile.baseUrl,
    protocol: profile.protocol,
    model: profile.model,
    reasoning: profile.reasoning,
    runtimeProfile: profile.runtimeProfile,
    settings: profile.settings || {},
    enabled: profile.enabled !== false,
    compatibility: profile.compatibility === true,
    capability: aiProfileCapability(profile),
  };
}

function safeAiRole(role) {
  const resolved = resolveAiProfileForRole(role);
  return {
    role,
    activity: role === 'continuous_scan' ? 'not_active' : (resolved.profile ? 'configured' : 'unconfigured'),
    primaryProfileId: resolved.binding?.primaryProfileId ?? null,
    fallbackProfileId: resolved.binding?.fallbackProfileId ?? null,
    resolvedProfile: safeAiProfile(resolved.profile),
    fallbackProfile: safeAiProfile(resolved.fallbackProfile),
    resolutionSource: resolved.source,
  };
}

function safeAiConfig() {
  const settings = getAiRuntimeSettings();
  const growthConfig = loadGrowthConfig({ env: process.env });
  return {
    configuration: growthConfig ? {
      sourcePath: growthConfig.sourcePath,
      version: growthConfig.version,
      operator: growthConfig.operator,
      roles: Object.keys(growthConfig.roles),
    } : null,
    profiles: listAiProfiles({ limit: 500 }).map(safeAiProfile),
    defaultProfileId: settings.defaultProfileId,
    defaultProfile: safeAiProfile(settings.defaultProfile),
    roles: AI_ROLES.map(safeAiRole),
  };
}

function requireAssignableAiProfile(id, { confirmUnknownCapability = false } = {}) {
  const profile = getAiProfile(Number(id));
  if (!profile) throw new Error(`AI profile not found: ${id}`);
  if (!profile.enabled) throw new Error(`AI profile is disabled: ${profile.id}`);
  const capability = aiProfileCapability(profile);
  if (capability === 'unsupported') throw new Error(`${profile.name} does not support the structured-output path required by AI roles.`);
  if (capability === 'unknown' && confirmUnknownCapability !== true) {
    throw new Error(`${profile.name} has unknown structured-output capability. Confirm the advanced assignment explicitly.`);
  }
  return profile;
}

function bridgeEditorialObjective(value = null) {
  const objective = String(value || getNicheProfile().profile.defaultObjective || 'qualified_growth');
  if (!EDITORIAL_OBJECTIVES.includes(objective)) throw new Error(`Unsupported editorial objective: ${objective}.`);
  return objective;
}

function bridgeEditorialRecommendation(recommendation) {
  if (!recommendation) return null;
  const storyEvidence = listResearchEvidence({ editorialRunId: recommendation.editorialRunId, storyKey: recommendation.storyKey });
  const referenced = new Set((recommendation.evidenceIds || []).map((id) => String(id)));
  const evidence = recommendation.decision === 'RESEARCH_MORE'
    ? storyEvidence
    : storyEvidence.filter((item) => referenced.has(String(item.id)));
  const selection = getEditorialSelectionByRecommendation(recommendation.id);
  const queueItem = selection ? getQueueItem(selection.queueItemId) : null;
  return {
    ...recommendation,
    evidence,
    selection: selection ? {
      ...selection,
      candidateKey: queueItem?.candidateKey || null,
      draftId: queueItem?.draftId ?? null,
      queueStatus: queueItem?.status || null,
    } : null,
  };
}

function bridgeEditorialPlan(objective = null) {
  const selectedObjective = bridgeEditorialObjective(objective);
  const plan = getLatestEditorialPlan(selectedObjective);
  return {
    objective: selectedObjective,
    hasPlan: Boolean(plan),
    run: plan?.run || null,
    sourceFreshness: SOURCE_SNAPSHOT_KINDS.map((kind) => {
      const snapshot = getDiscoverSnapshot(kind);
      return {
        kind,
        fetchedAt: snapshot.fetchedAt,
        lastRefreshAttemptAt: snapshot.lastRefreshAttemptAt,
        error: snapshot.error,
        legacyFallback: snapshot.legacyFallback,
        candidateCount: snapshot.candidates.length,
      };
    }),
    recommendations: (plan?.recommendations || []).map(bridgeEditorialRecommendation),
    noStrongAction: Boolean(plan && plan.recommendations.length === 0),
    noStrongActionReason: plan?.run?.context?.noStrongCurrentActionReason || '',
  };
}

async function main() {
  const command = process.argv[2];
  const payload = await readInput();

  if (command === 'editorial-plan') {
    result(bridgeEditorialPlan(payload.objective));
    return;
  }

  if (command === 'editorial-refresh') {
    const objective = bridgeEditorialObjective(payload.objective);
    await refreshEditorialPlan({ objective, refreshSources: payload.refreshSources === true });
    result(bridgeEditorialPlan(objective));
    return;
  }

  if (command === 'editorial-recommendation') {
    const recommendation = getEditorialRecommendation(Number(payload.recommendationId));
    if (!recommendation) throw new Error(`Editorial recommendation not found: ${payload.recommendationId}`);
    result({ recommendation: bridgeEditorialRecommendation(recommendation) });
    return;
  }

  if (command === 'editorial-select') {
    const selected = payload.selectedBy === 'mission_agent'
      ? selectEditorialRecommendationAsMissionAgent(Number(payload.recommendationId), { grantRevision: payload.grantRevision })
      : selectEditorialRecommendation(Number(payload.recommendationId), {
        pipelineOverride: payload.pipelineOverride == null || payload.pipelineOverride === '' ? null : String(payload.pipelineOverride),
      });
    result({
      recommendation: bridgeEditorialRecommendation(selected.recommendation),
      selection: selected.selection,
      queueItem: selected.queueItem,
      candidateKey: selected.queueItem.candidateKey,
      draftId: selected.queueItem.draftId ?? null,
      research: selected.research || null,
      idempotent: selected.idempotent === true,
    });
    return;
  }

  if (command === 'editorial-dismiss') {
    const recommendation = dismissEditorialRecommendation(Number(payload.recommendationId));
    result({ recommendation: bridgeEditorialRecommendation(recommendation) });
    return;
  }

  if (command === 'editorial-add-source') {
    const evidence = await attachEditorialResearchSource(Number(payload.recommendationId), {
      url: payload.url,
      claim: payload.claim,
      claimType: payload.claimType || 'other',
    });
    const recommendation = getEditorialRecommendation(Number(payload.recommendationId));
    result({ evidence, recommendation: bridgeEditorialRecommendation(recommendation) });
    return;
  }

  if (command === 'editorial-outcomes') {
    result({
      outcomes: getEditorialOutcomeSummary({
        windowMinutes: Number(payload.windowMinutes || 1440),
        limit: Math.max(1, Math.min(200, Number(payload.limit || 200))),
      }),
    });
    return;
  }

  if (command === 'writing-strategy') {
    const queueItemId = Number(payload.queueItemId);
    if (!Number.isInteger(queueItemId) || queueItemId < 1) throw new Error('writing-strategy requires queueItemId.');
    result(await getWritingStrategyPreview(queueItemId));
    return;
  }

  if (command === 'writing-strategy-recommend') {
    requireConfirmedOrDelegated(payload.confirmRecommend, 'writing-strategy-recommend');
    const queueItemId = Number(payload.queueItemId);
    if (!Number.isInteger(queueItemId) || queueItemId < 1) throw new Error('writing-strategy-recommend requires queueItemId.');
    result(await recommendWritingStrategy(queueItemId, { profile: payload.profileId ?? null }));
    return;
  }

  if (command === 'writing-strategy-select') {
    if (payload.selectedBy === 'mission_agent') {
      result({ selection: await selectWritingStrategyAsMissionAgent(Number(payload.queueItemId), {
        grantRevision: payload.grantRevision,
        draftId: payload.draftId ?? null,
      }) });
      return;
    }
    if (payload.confirmSelect !== true) throw new Error('writing-strategy-select requires confirmSelect=true for the explicit human strategy selection.');
    result({ selection: await selectWritingStrategy(payload) });
    return;
  }

  if (command === 'learn-classify-published') {
    requireConfirmedOrDelegated(payload.confirmClassify, 'learn-classify-published');
    result(await classifyPublishedContent({
      queueItemIds: payload.queueItemIds || [],
      limit: payload.limit,
      profile: payload.profileId ?? null,
    }));
    return;
  }

  if (command === 'ai-config') {
    result(safeAiConfig());
    return;
  }

  if (command === 'ai-runtimes') {
    result({ runtimes: await listAiRuntimeAvailability() });
    return;
  }

  if (command === 'ai-select-default') {
    if (payload.clear === true || payload.profileId == null || payload.profileId === '') {
      clearAiDefaultProfile();
      result(safeAiConfig());
      return;
    }
    const profile = requireAssignableAiProfile(payload.profileId, { confirmUnknownCapability: payload.confirmUnknownCapability === true });
    setAiDefaultProfile(profile.id);
    result(safeAiConfig());
    return;
  }

  if (command === 'ai-bind-role') {
    const role = String(payload.role || '');
    if (!AI_ROLES.includes(role)) throw new Error(`Invalid AI role: ${role || 'missing'}`);
    if (payload.clear === true) {
      clearAiRoleBinding(role);
      result({ role: safeAiRole(role) });
      return;
    }
    const confirmUnknownCapability = payload.confirmUnknownCapability === true;
    const primaryProfileId = payload.primaryProfileId == null || payload.primaryProfileId === '' ? null : Number(payload.primaryProfileId);
    const fallbackProfileId = payload.fallbackProfileId == null || payload.fallbackProfileId === '' ? null : Number(payload.fallbackProfileId);
    if (primaryProfileId != null) requireAssignableAiProfile(primaryProfileId, { confirmUnknownCapability });
    if (fallbackProfileId != null) requireAssignableAiProfile(fallbackProfileId, { confirmUnknownCapability });
    setAiRoleBinding(role, { primaryProfileId, fallbackProfileId });
    result({ role: safeAiRole(role) });
    return;
  }

  if (command === 'rescore-candidates') {
    result({ classification: rescoreCandidateRelevance() });
    return;
  }

  if (command === 'x-for-you-ingest') {
    const ingest = ingestXForYouObservation(payload);
    const engagement = ingest.snapshotReplaced
      ? await refreshEngagementOpportunities({
        refreshResponses: false,
        refreshTargetTimelines: false,
        candidateKeys: ingest.candidates.map((candidate) => candidate.key),
      })
      : null;
    result({
      ingest,
      engagement: engagement ? {
        refreshed: engagement.refreshed,
        rejected: engagement.rejected,
        rejections: engagement.rejections,
        expired: engagement.expired,
        errors: engagement.errors,
        candidateKeys: ingest.candidates.map((candidate) => candidate.key),
      } : null,
    });
    return;
  }

  if (command === 'x-signal-watchlist') {
    result({ watchlist: getXSignalWatchlist() });
    return;
  }

  if (command === 'x-signal-watchlist-update') {
    result({ watchlist: updateXSignalWatchlist(payload) });
    return;
  }

  if (command === 'ingest') {
    const candidate = manualCandidate(payload);
    const key = candidateKey(candidate);
    upsertCandidates([candidate], { saved: false });
    let workflow = payload.saved === true ? saveCandidateToWorkflow(key, true) : inspectWorkflow(key);
    if (payload.createDraft) {
      if (!workflow.queueItem) workflow = ensureCandidateWorkflow(key);
      const currentPipeline = workflow.queueItem?.pipeline;
      const pipeline = ['original', 'quote', 'thread', 'reply'].includes(currentPipeline) ? currentPipeline : 'original';
      routeCandidate(key, pipeline, { actor: 'agent' });
      workflow = inspectWorkflow(key);
    }
    result({ candidate: workflow.candidate, draft: workflow.draft, queueItem: workflow.queueItem, scores: workflow.scores, recommendation: workflow.recommendation });
    return;
  }

  if (command === 'inspect') {
    if (!payload.key || typeof payload.key !== 'string' || !payload.key.trim()) {
      throw new Error('inspect requires "key" (candidate URL). Use operator-status for the cockpit, or growth-next / queue for discoverable keys.');
    }
    const workflow = inspectWorkflow(payload.key);
    result({
      candidate: workflow.candidate,
      growthFit: workflow.growthFit,
      draft: workflow.draft,
      disposition: getCandidateDisposition(payload.key),
      actions: listCandidateActions(payload.key),
    });
    return;
  }

  if (command === 'create-draft') {
    const candidate = requireCandidate(payload.key);
    let workflow = ensureCandidateWorkflow(candidate.key);
    const pipeline = ['original', 'quote', 'thread', 'reply'].includes(workflow.queueItem?.pipeline) ? workflow.queueItem.pipeline : 'original';
    routeCandidate(candidate.key, pipeline, { actor: 'agent' });
    workflow = inspectWorkflow(candidate.key);
    result({ draft: workflow.draft, analysis: scoreDraft(workflow.draft, candidate), queueItem: workflow.queueItem });
    return;
  }

  if (command === 'mission-approve') {
    requireGrowthRunLease(payload.runId, payload.sessionId || '', Date.now());
    result(approveQueueItemAsMissionAgent(payload.key, {
      grantRevision: payload.grantRevision, verificationProvenance: payload.verificationProvenance,
    }));
    return;
  }

  if (command === 'writer-generate') {
    requireGrowthRunLease(payload.runId, payload.sessionId || '');
    const workflow = inspectWorkflow(payload.key);
    if (!workflow.draft) throw new Error('writer-generate requires an existing routed draft. Use create-draft first.');
    const { generateDraftCandidate } = await import('./web_api.js');
    const generated = await generateDraftCandidate(workflow.draft, { runId: payload.runId, sessionId: payload.sessionId });
    requireGrowthRunLease(payload.runId, payload.sessionId || '');
    result(compactWriterGenerateResult(generated, payload.detail === true));
    return;
  }

  if (command === 'quote-prepare') {
    if (typeof payload.key !== 'string' || !payload.key.trim()) {
      throw new Error('quote-prepare requires "key" (candidate URL).');
    }
    if (!requireGrowthRunLease(payload.runId, payload.sessionId || '')) {
      throw new Error('quote-prepare requires runId and an active Growth Run lease.');
    }
    const grantRevision = payload.grantRevision ?? getGrowthOperatorDelegation()?.revision;
    // The canonical text route also creates or refreshes the draft scaffold.
    const queueItem = routeCandidate(payload.key, 'quote', { actor: 'agent', reason: payload.reason || 'quote-prepare' });
    const draft = requireDraft(queueItem.draftId);
    const selection = await selectWritingStrategyAsMissionAgent(queueItem.id, { grantRevision, draftId: draft.id });
    const { generateDraftCandidate } = await import('./web_api.js');
    requireGrowthRunLease(payload.runId, payload.sessionId || '');
    const generated = await generateDraftCandidate(draft, { runId: payload.runId, sessionId: payload.sessionId });
    requireGrowthRunLease(payload.runId, payload.sessionId || '');
    result({ ...compactWriterGenerateResult(generated, payload.detail === true), writingStrategySelection: selection });
    return;
  }

  if (command === 'writer-packet') {
    const workflow = inspectWorkflow(payload.key);
    const pipeline = workflow.queueItem?.pipeline;
    if (!['original', 'quote', 'thread', 'reply'].includes(pipeline)) {
      throw new Error(`writer-packet requires a routed text pipeline; current pipeline is ${pipeline || 'none'}.`);
    }
    if (!workflow.draft) throw new Error(`Draft required for ${pipeline}.`);
    const topicBrief = payload.topicBrief == null
      ? null
      : await (await import('./topic_research.js')).resolveTopicBriefCitation(payload.topicBrief);
    const username = sourceUsername(workflow.candidate);
    const generation = getWritingStrategyGenerationContext(workflow.queueItem.id);
    const packet = buildWriterPacket({
      candidate: workflow.candidate,
      queueItem: workflow.queueItem,
      draft: workflow.draft,
      evidence: editorialEvidenceForQueue(workflow.queueItem),
      sourceCandidates: listQueueSources(workflow.queueItem.id).map(source => getCandidate(source.candidateKey)).filter(Boolean),
      relationship: username ? getRelationshipProfile(username) : null,
      recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: workflow.candidate.key }),
      recentReplies: listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: workflow.candidate.key }),
      writingStrategy: generation.writingStrategy,
      topicBrief,
    });
    result({ packet: pipeline === 'reply' ? projectReplyPacket(packet) : packet, generation,
      ...(pipeline === 'reply' ? { contract: REPLY_CONTRACT, outputSchema: replyOutputSchema(packet) } : {}) });
    return;
  }

  if (command === 'apply-writer-output') {
    const current = requireDraft(payload.id);
    const candidate = requireCandidate(current.candidateKey);
    const workflow = inspectWorkflow(candidate.key);
    if (current.status === 'published' || current.publishedTweetId || workflow.queueItem?.status === 'published' || workflow.queueItem?.publishedAt || workflow.queueItem?.outputTweetId) {
      throw new Error('Published text is historical record and cannot be edited.');
    }
    const pipeline = workflow.queueItem?.pipeline;
    if (!['original', 'quote', 'thread', 'reply'].includes(pipeline)) {
      throw new Error(`apply-writer-output requires a routed text pipeline; current pipeline is ${pipeline || 'none'}.`);
    }
    payload.output = normalizeReplyOutput(payload.output || {}, pipeline);
    if (payload.output?.pipeline !== pipeline) {
      throw new Error(`Writer pipeline mismatch: ${payload.output?.pipeline || 'missing'} !== ${pipeline}. Route the queue item first.`);
    }
    const topicBrief = payload.topicBrief == null
      ? null
      : await (await import('./topic_research.js')).resolveTopicBriefCitation(payload.topicBrief);
    const writerBase = current.editor?.pipeline && current.editor.pipeline !== pipeline
      ? { ...current, editor: Array.isArray(current.editor?.generationHistory) ? { generationHistory: [...current.editor.generationHistory] } : {} }
      : current;
    const strategyGeneration = validateWritingStrategyGenerationContext(workflow.queueItem.id, payload.generation);
    const generationProvenance = buildWritingStrategyGenerationProvenance(strategyGeneration, {
      writerAiExecution: payload.writerAiExecution || null,
      writerExecutionSource: 'agent_bridge_external',
    });
    const username = sourceUsername(candidate);
    const writerPacket = buildWriterPacket({
      candidate,
      queueItem: workflow.queueItem,
      draft: writerBase,
      evidence: editorialEvidenceForQueue(workflow.queueItem),
      sourceCandidates: listQueueSources(workflow.queueItem.id).map(source => getCandidate(source.candidateKey)).filter(Boolean),
      relationship: username ? getRelationshipProfile(username) : null,
      recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: candidate.key }),
      recentReplies: listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key }),
      writingStrategy: strategyGeneration.writingStrategy,
      topicBrief,
    });
    let next = applyWriterOutput(writerBase, payload.output || {}, { generationProvenance, writerPacket });
    const verificationNeeded = requiresTechDiscoveryVerification({ pipeline, candidate,
      sourceCandidates: listQueueSources(workflow.queueItem.id).map(source => getCandidate(source.candidateKey)).filter(Boolean),
    });
    if (verificationNeeded && payload.output?.decision !== 'DO_NOT_POST') {
      // Save the submitted draft as editable first. The server, not the caller,
      // invokes the independent reviewer. Any failure remains non-authorizing.
      const unreviewed = saveDraft({ ...next, status: 'draft' });
      const reviewed = await independentlyReviewAndSaveDraft(unreviewed, writerPacket, payload.output || {});
      next = reviewed.draft;
    }
    const analysis = scoreDraft(next, candidate, {
      pipeline,
      evidence: editorialEvidenceForQueue(workflow.queueItem),
      recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: candidate.key }),
      recentReplies: pipeline === 'reply'
        ? listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key })
        : [],
      mediaReady: false,
      relevanceOverride: workflow.queueItem?.relevance?.humanOverride || null,
    });
    const draft = saveDraft({ ...next, gates: analysis.gates, qualityScore: analysis.score, status: 'draft' });
    const queueItem = routeCandidate(candidate.key, pipeline, { actor: 'agent' });
    result({
      draft,
      analysis,
      queueItem,
      ...(payload.output?.decision === 'DO_NOT_POST'
        ? { recommendation: 'Do not publish this draft; route the queue item to research, watch, or ignore as appropriate.' }
        : {}),
    });
    return;
  }

  if (command === 'update-draft') {
    const current = requireDraft(payload.id);
    const candidate = requireCandidate(current.candidateKey);
    let workflow = inspectWorkflow(candidate.key);
    if (current.status === 'published' || current.publishedTweetId || workflow.queueItem?.status === 'published' || workflow.queueItem?.publishedAt || workflow.queueItem?.outputTweetId) {
      throw new Error('Published text is historical record and cannot be edited.');
    }
    if (!workflow.queueItem) workflow = ensureCandidateWorkflow(candidate.key);
    const pipeline = ['original', 'quote', 'thread', 'reply'].includes(workflow.queueItem?.pipeline) ? workflow.queueItem.pipeline : 'original';
    const next = {
      ...current,
      hook: payload.hook ?? current.hook,
      insight: payload.insight ?? current.insight,
      evidence: payload.evidence ?? current.evidence,
      action: payload.action ?? current.action,
      scheduledAt: payload.scheduledAt == null ? current.scheduledAt : Number(payload.scheduledAt),
      publishedTweetId: current.publishedTweetId,
    };
    if (pipeline === 'thread') {
      if (payload.threadParts != null && !Array.isArray(payload.threadParts)) throw new Error('threadParts must be an array.');
      next.threadParts = (payload.threadParts ?? current.threadParts ?? []).map((part) => String(part ?? ''));
      next.body = '';
      if (Object.keys(current.editor || {}).length) next.editor = { ...current.editor, pipeline, threadParts: [...next.threadParts] };
    } else {
      next.body = payload.body ?? (current.editor?.finalText ? current.body : composeDraft(next, { pipeline }));
      if (Object.keys(current.editor || {}).length) next.editor = { ...current.editor, pipeline, finalText: next.body };
    }
    const analysis = scoreDraft(next, candidate);
    next.qualityScore = analysis.score;
    next.gates = {};
    const requestedStatus = payload.status ?? current.status;
    if (!['draft', 'ready'].includes(requestedStatus)) {
      if (requestedStatus === 'published') throw new Error('update-draft cannot declare publication. Verify the live X output and reconcile it through record-action.');
      throw new Error(`Invalid draft status: ${requestedStatus}`);
    }

    const draft = saveDraft({ ...next, status: 'draft' });
    routeCandidate(candidate.key, pipeline, { actor: 'agent' });

    if (requestedStatus === 'ready') {
      const review = requestQueueReview(candidate.key);
      result({ draft: review.draft, analysis: review.analysis, approvalRequired: true, queueItem: review.queueItem });
      return;
    }

    result({ draft, analysis, queueItem: inspectWorkflow(candidate.key).queueItem });
    return;
  }

  if (command === 'queue') {
    const response = {
      drafts: listDrafts({ status: payload.draftStatus, limit: Number(payload.limit || 20) }),
      queueItems: listQueueItems({ status: payload.status, pipeline: payload.pipeline, lane: payload.lane, limit: Number(payload.limit || 20) }),
    };
    result(payload.detail === true ? response : compactQueue(response));
    return;
  }

  if (command === 'schedule-next') {
    const now = payload.now == null ? Date.now() : Number(payload.now);
    if (!Number.isFinite(now)) throw new Error('schedule-next now must be numeric when supplied.');
    const items = listApprovedMainFeedItems({ automatedOnly: true, limit: Math.max(1, Math.min(200, Number(payload.limit || 100))) });
    const context = schedulerContext(now);
    const decisions = rankMainFeedItems(items, context);
    result({
      now,
      next: decisions.find((decision) => decision.eligible) || null,
      decisions,
      publicationAuthority: 'approved main-feed queue + scheduler',
    });
    return;
  }

  if (command === 'schedule-inspect') {
    const key = String(payload.key || '');
    if (!key) throw new Error('schedule-inspect requires key.');
    const item = getMainFeedScheduleItem(key);
    if (!item) throw new Error(`Main-feed schedule item not found: ${key}`);
    const now = payload.now == null ? Date.now() : Number(payload.now);
    if (!Number.isFinite(now)) throw new Error('schedule-inspect now must be numeric when supplied.');
    result({
      now,
      item,
      decision: recommendMainFeedSchedule(item, schedulerContext(now)),
      readOnly: true,
    });
    return;
  }

  if (command === 'publication-attempts') {
    ensureLegacyPublicationAttemptMigration();
    const response = {
      attempts: listPublicationAttempts({
        state: payload.state || null,
        queueItemId: payload.queueItemId == null ? null : Number(payload.queueItemId),
        runId: payload.runId || null,
        limit: Number(payload.limit || 100),
      }),
      readiness: getPublicationReconciliationReadiness(),
    };
    const filtered = Boolean(payload.state || payload.runId || payload.queueItemId != null);
    result(payload.detail === true || filtered ? response : compactPublicationAttempts(response));
    return;
  }

  if (command === 'publication-attempt-send-start') {
    const attemptId = String(payload.attemptId || '').trim();
    if (!attemptId) throw new Error('publication-attempt-send-start requires attemptId.');
    const attempt = getPublicationAttempt(attemptId);
    if (!attempt) throw new Error(`Publication attempt not found: ${attemptId}`);
    const sendStartedAt = Date.now();
    if (attempt.runId) {
      const claimedSessionId = String(attempt.claimHolder || '').trim();
      if (!claimedSessionId) throw new Error('Run-bound publication attempt is missing its immutable claim session provenance.');
      requireGrowthRunLease(attempt.runId, claimedSessionId, sendStartedAt);
    }
    const queueItem = getQueueItem(attempt.queueItemId);
    if (!queueItem || queueItem.status !== 'publishing') throw new Error('Publication attempt queue item is no longer in publishing state.');
    const authority = attempt.authoritySnapshot?.type ? attempt.authoritySnapshot : queueItem.approvalSnapshot?.authority || {};
    if (authority?.type === 'mission_agent') {
      const currentAuthority = requireGrowthOperatorDelegation({ actor: 'agent', requireLive: true });
      if (Number(currentAuthority.grant.revision) !== Number(attempt.delegationRevision)) {
        throw new Error('Publication attempt delegation revision is no longer current.');
      }
      const workflow = inspectWorkflow(queueItem.candidateKey);
      if (queueItem.pipeline !== 'repost' && workflow.draft?.gates?.passed !== true) {
        throw new Error('Publication content/evidence/persona review changed after claim; send is blocked.');
      }
    } else if (authority?.type === 'autonomous_reply') {
      const replyGrant = getAutonomousReplyGrant();
      if (replyGrant.state !== 'running' || replyGrant.mode !== 'live'
        || Number(replyGrant.revision) !== Number(authority.grantRevision)) {
        throw new Error('Autonomous Reply authority is no longer current for this publication attempt.');
      }
      const decision = getAutonomousReplyDecision(Number(authority.decisionId));
      if (!decision || String(decision.exactReply || '').trim() !== attempt.approvedContent
        || !inspectAutonomousReplyContent(queueItem, decision).passed) {
        throw new Error('Autonomous Reply content/evidence/persona review is no longer current.');
      }
    }
    if (getAccountHealthSummary({ now: Date.now() }).health.state === 'constrained') {
      throw new Error('Publication attempt send is blocked by constrained Account Health.');
    }
    result({
      attempt: markPublicationAttemptSendStarted(attemptId, {
        now: sendStartedAt,
        preSendEvidence: payload.preSendEvidence || {},
      }),
      executionRule: 'The consequential transport/browser mutation may now be attempted exactly once. Reconcile the same attempt afterward; an unknown outcome must not be retried.',
    });
    return;
  }

  if (command === 'publication-attempt-resolve') {
    const attemptId = String(payload.attemptId || '').trim();
    if (!attemptId) throw new Error('publication-attempt-resolve requires attemptId.');
    const state = String(payload.state || '').trim();
    if (state === 'confirmed_not_sent') {
      result(confirmPublicationAttemptNotSent(attemptId, {
        reason: payload.reason,
        evidence: payload.evidence,
        now: payload.now == null ? Date.now() : Number(payload.now),
      }));
      return;
    }
    if (state === 'closed_unresolved') {
      result(closePublicationAttemptUnresolved(attemptId, {
        reason: payload.reason,
        evidence: payload.evidence,
        now: payload.now == null ? Date.now() : Number(payload.now),
      }));
      return;
    }
    throw new Error('publication-attempt-resolve supports confirmed_not_sent or closed_unresolved. Confirmed publication must use record-action with positive structural verification.');
  }

  if (['social-discover','social-status','social-list','social-claim','social-start','social-repost-menu-start','social-resolve'].includes(command)) {
    const social = await import('./social_engagement.js');
    if (command === 'social-discover') {
      result(social.discoverSocialCandidates({limit: payload.limit}));
      return;
    }
    if (command === 'social-list') {
      result({ attempts: social.listSocialAttempts({limit:payload.limit}),
        policy: (await import('./store.js')).getGrowthProductPolicy().social });
      return;
    }
    if (command === 'social-status') {
      result(social.socialStatus(payload));
      return;
    }
    requireGrowthRunLease(payload.runId, payload.sessionId || '', Date.now());
    if (command === 'social-claim') result(social.claimSocialAction(payload));
    else if (command === 'social-start') result(social.startSocialAction(payload));
    else if (command === 'social-repost-menu-start') result(social.startRepostConfirmation(payload));
    else result(social.resolveSocialAction(payload));
    return;
  }

  if (command === 'scout') {
    const scoutModule = await import('./scout.js');
    const store = await import('./store.js');
    const input = scoutModule.readScoutInput({ ...store, getXSignalWatchlist }, { now: Date.now() });
    const { pace, cards } = scoutModule.buildScoutCards({ ...input, limit: payload.limit });
    if (payload.paceOnly === true) {
      result({ generatedAt: input.now, pace, compact: true, detailHint: DETAIL_HINT });
      return;
    }
    result(payload.detail === true
      ? { generatedAt: input.now, pace, cardGuidance: scoutModule.SCOUT_CARD_GUIDANCE, cards }
      : { generatedAt: input.now, pace, cardGuidance: scoutModule.SCOUT_CARD_GUIDANCE, cards: cards.map(compactScoutCard), compact: true, detailHint: DETAIL_HINT });
    return;
  }

  if (command === 'act-target-status') {
    // Read-only advisory preflight. The atomic claimActPublication fence remains
    // the final authority even if another operator sends after this check.
    const actModule = await import('./act.js');
    const targetTweetId = String(payload.targetTweetId || actModule.extractTweetIdFromUrl(payload.targetUrl || '')).trim();
    if (!/^\d{5,25}$/.test(targetTweetId)) {
      throw new Error('act-target-status requires a numeric targetTweetId or a valid X status targetUrl.');
    }
    const blockingAttempt = getBlockingActAttemptForTarget(targetTweetId);
    const key = String(payload.candidateKey || payload.targetUrl || '').trim();
    const item = key ? getQueueItemByCandidate(key) : null;
    const terminalQueue = item && (['published', 'unresolved', 'ignored', 'expired', 'failed'].includes(item.status)
      || item.publishedAt != null || Boolean(item.outputTweetId));
    result({
      targetTweetId,
      eligibleForAttempt: !blockingAttempt && !terminalQueue,
      reason: blockingAttempt ? 'target_attempt_fenced' : terminalQueue ? 'candidate_terminal' : 'no_known_fence',
      existing: blockingAttempt ? {
        attemptId: blockingAttempt.attemptId, state: blockingAttempt.state,
      } : terminalQueue ? { queueItemId: item.id, state: item.status } : null,
      advisory: true,
      executionRule: 'Recheck the exact observed target and use act for the final atomic claim. Never re-send an existing or unresolved target.',
    });
    return;
  }

  if (command === 'reply-generate') {
    if (!payload.runId || !payload.sessionId) throw new Error('reply-generate requires runId and sessionId.');
    requireGrowthRunLease(payload.runId, payload.sessionId);
    const resolvedTopicBrief = payload.topicBrief == null ? null
      : await (await import('./topic_research.js')).resolveTopicBriefCitation(payload.topicBrief);
    const prepared = await (await import('./act_reply_writer.js')).generateActReply({ ...payload, resolvedTopicBrief });
    requireGrowthRunLease(payload.runId, payload.sessionId);
    result(payload.detail === true ? prepared : compactReplyGenerateResult(prepared));
    return;
  }

  if (command === 'act') {
    const actModule = await import('./act.js');
    const validated = actModule.validateActInput(payload);
    if (payload.runId) {
      requireGrowthRunLease(payload.runId, payload.sessionId || '', Date.now());
    }
    let selectedWriter = null;
    if (['reply', 'quote'].includes(validated.action) && (process.env.X_GROWTH_REPLY_WRITER_MODE || 'profile') === 'profile') {
      selectedWriter = (await import('./store.js')).requireActWriterSelection({ ...payload, ...validated,
        behavior: payload.behavior || payload.editorial?.behavior, personaVersion: getPersonaModelSummary().version });
    }
    const card = selectedWriter ? { ...payload.card, sourceText: getCandidate(selectedWriter.draft.candidateKey)?.text || '' }
      : payload.card && typeof payload.card === 'object' ? payload.card : {};
    const author = String(card.author || payload.targetUsername ||
      (String(validated.targetUrl || '').match(/^https:\/\/x\.com\/([A-Za-z0-9_]+)\/status\//) || [])[1] || '').replace(/^@/, '');
    const observation = actModule.validateActObservation(payload.observation, {
      targetUsername: author,
      now: Date.now(),
    });
    const topicBrief = payload.topicBrief == null
      ? null
      : await (await import('./topic_research.js')).resolveTopicBriefCitation(payload.topicBrief);
    if (validated.action === 'quote') {
      const social = await import('./social_engagement.js');
      const sourceUrl = validated.targetUrl
        || (validated.text.match(/https:\/\/x\.com\/[A-Za-z0-9_]+\/status\/\d+/i) || [])[0] || '';
      const sourceAuthor = author || (sourceUrl.match(/^https:\/\/x\.com\/([A-Za-z0-9_]+)\/status\//i) || [])[1] || '';
      if (!sourceUrl || !sourceAuthor) throw new Error('Quote needs a matching exact source status URL for repost/quote duplicate fencing.');
      const competing = social.socialStatus({action:'repost',username:sourceAuthor,targetUrl:sourceUrl});
      if (competing.existing && competing.existing.state !== 'confirmed_not_applied') {
        throw new Error('Quote blocked: a prior Repost attempt for this source is confirmed or unresolved. Choose one distribution path.');
      }
    }
    const sourceText = String(card.sourceText || '');
    const rewrite = actModule.checkAttributionNeedsRewrite(validated.text, { action: validated.action, sourceText });
    if (rewrite) {
      result({ status: 'needs_rewrite', ...rewrite, action: validated.action });
      return;
    }
    if (sourceText && actModule.isNearCopy(validated.text, sourceText)) {
      throw new Error('act blocked: text is a near-copy of the source post it responds to.');
    }
    const recentMain = listRecentPublishedContent({ limit: 200 }).map((item) => item?.text || item?.body || '');
    const recentReplies = listRecentPublishedReplies({ limit: 200 }).map((item) => item?.text || item?.outputText || '');
    for (const existing of [...recentMain, ...recentReplies]) {
      if (existing && actModule.isNearCopy(validated.text, existing)) {
        throw new Error('act blocked: duplicate/near-copy of recently published text.');
      }
    }
    const intentUrl = actModule.buildIntentUrl(validated);
    const claim = claimActPublication({
      action: validated.action,
      text: validated.text,
      targetTweetId: validated.targetTweetId,
      targetUrl: validated.targetUrl,
      targetUsername: author,
      candidateKey: selectedWriter?.draft.candidateKey || validated.candidateKey || card.cardId || null,
      editorial: selectedWriter ? { ...payload.editorial, behavior: selectedWriter.draft.editor.behavior } : payload.editorial || null,
      runId: payload.runId || null,
      claimHolder: String(payload.sessionId || 'act_bridge'),
      writerSelection: { draftId: payload.draftId, writerInvocationId: payload.writerInvocationId, personaVersion: getPersonaModelSummary().version },
      modelProvenance: ['reply', 'quote'].includes(validated.action)
        ? (await import('./act_reply_writer.js')).replyModelProvenance({ ...payload, ...validated, candidateKey: selectedWriter?.draft.candidateKey || validated.candidateKey }) : null,
    });
    const drive = await actModule.driveBrowserSend({
      intentUrl,
      expectedText: validated.text,
      action: validated.action,
      targetAuthor: author,
      targetSnippet: sourceText,
      targetTweetId: validated.targetTweetId,
    }, {
      beforeClick: (evidence) => {
        markPublicationAttemptSendStarted(claim.attempt.attemptId, {
          preSendEvidence: { ...claim.attempt.preSendEvidence, ...evidence, intentUrl, transport: 'browser_agent' },
        });
      },
    });
    const now = Date.now();
    const ownHandle = String(process.env.X_ACCOUNT || 'ham_zax').replace(/^@/, '');
    const outputTweetId = String(drive.evidence?.outputTweetId || '').trim();
    if (drive.outcome === 'published' && /^\d{5,25}$/.test(outputTweetId)) {
      const outputUrl = drive.evidence?.outputUrl || `https://x.com/${ownHandle}/status/${outputTweetId}`;
      const published = confirmPublicationAttemptPublished(claim.attempt.attemptId, {
        outputTweetId,
        outputUrl,
        evidence: { ...drive.evidence, intentUrl, action: validated.action, targetTweetId: validated.targetTweetId, confirmedBy: drive.reason },
        executionEvidence: { transport: 'browser_agent', intentUrl, runId: payload.runId || null },
        now,
      });
      markQueuePublished(claim.queueItem.id, outputTweetId, outputUrl, { publishedAt: now });
      const actionName = validated.action === 'reply' ? 'reply' : validated.action === 'quote' ? 'quote' : 'direct';
      const recorded = recordCandidateAction({
        candidateKey: claim.candidate.key,
        action: actionName,
        outputTweetId,
        outputUrl,
        commentary: validated.text,
        createdAt: now,
      });
      let relationshipEvent = null;
      if ((validated.action === 'reply' || validated.action === 'quote') && author) {
        relationshipEvent = recordRelationshipEvent({
          username: author,
          eventType: validated.action === 'reply' ? 'our_reply' : 'our_quote',
          candidateKey: claim.candidate.key,
          sourceTweetId: validated.targetTweetId || null,
          ourTweetId: outputTweetId,
          occurredAt: now,
          metadata: actModule.buildActRelationshipMetadata({
            action: validated.action,
            queueItem: claim.queueItem,
            observation,
            attemptId: published.attemptId,
            outputUrl,
            topicBrief,
          }),
        });
      }
      result({ status: 'confirmed_published', attempt: published, recorded, relationshipEvent, outputUrl });
      return;
    }
    if (drive.outcome === 'not_sent') {
      const resolved = confirmPublicationAttemptNotSent(claim.attempt.attemptId, {
        reason: String(drive.reason || 'browser proved the mutation was never dispatched'),
        evidence: { ...drive.evidence, sendBoundaryCrossed: false, intentUrl },
        now,
      });
      releaseActQueueItemAfterNotSent(claim.queueItem.id, { reason: drive.reason, now });
      result({ status: 'confirmed_not_sent', attempt: resolved.attempt, reason: drive.reason });
      return;
    }
    const unresolved = closePublicationAttemptUnresolved(claim.attempt.attemptId, {
      reason: String(drive.reason || 'no confirmatory evidence; recovery exhausted without retry'),
      evidence: { ...drive.evidence, intentUrl },
      now,
    });
    result({ status: 'closed_unresolved', attempt: unresolved.attempt, reason: drive.reason });
    return;
  }

  if (command === 'browser-publish-claim') {
    const now = Date.now();
    if (!Number.isFinite(now)) throw new Error('browser-publish-claim now must be numeric when supplied.');
    requireGrowthRunLease(payload.runId, payload.sessionId || '', now);
    let item = null;
    if (payload.queueItemId != null) {
      const queueItem = getQueueItem(Number(payload.queueItemId));
      if (!queueItem) throw new Error(`Queue item not found: ${payload.queueItemId}`);
      item = getMainFeedScheduleItem(queueItem.candidateKey);
      if (!item || Number(item.id) !== Number(queueItem.id)) throw new Error('Queue item is not the current main-feed schedule item for its candidate.');
    } else {
      const key = String(payload.key || '');
      if (!key) throw new Error('browser-publish-claim requires queueItemId or key.');
      item = getMainFeedScheduleItem(key);
    }
    if (!item || !['original', 'quote', 'thread', 'repost'].includes(item.pipeline)) {
      throw new Error('browser-publish-claim supports approved Original, Quote, Thread, or Repost items only.');
    }
    const decision = recommendMainFeedSchedule(item, schedulerContext(now));
    if (!decision.eligible) throw new Error(`Browser publication claim blocked: ${decision.reason}`);
    const currentPersonaVersion = getPersonaModelSummary().version;
    if (item.pipeline !== 'repost'
      && item.approvalAuthority?.type === 'mission_agent'
      && String(item.behavior?.personaModelVersion || '') !== String(currentPersonaVersion || '')) {
      throw new Error(`Browser publication claim blocked: delegated approval used persona ${item.behavior?.personaModelVersion || 'unknown'}, current persona is ${currentPersonaVersion || 'unknown'}; re-review before publication.`);
    }
    if (decision.recommendedAt == null || Number(decision.recommendedAt) > now) {
      throw new Error(`Browser publication is not due yet; recommended at ${decision.recommendedAt == null ? 'unknown' : new Date(decision.recommendedAt).toISOString()}.`);
    }
    const threadParts = Array.isArray(item.threadParts) ? item.threadParts.map((part) => String(part).trim()).filter(Boolean) : [];
    const isRepost = item.pipeline === 'repost';
    const text = isRepost ? '' : (item.pipeline === 'thread' ? String(threadParts[0] || '').trim() : String(item.body || item.text || '').trim());
    const sourceUrl = ['quote', 'repost'].includes(item.pipeline) ? String(item.candidate?.url || item.candidate?.key || '').trim() : '';
    if ((!isRepost && !text) || (item.pipeline === 'thread' && threadParts.length === 0) || (['quote', 'repost'].includes(item.pipeline) && !sourceUrl)) {
      throw new Error('Browser publication packet is incomplete; queue state was not claimed.');
    }
    const mediaAttachment = item.media?.attachment || null;
    let browserMediaArtifact = null;
    let registeredMediaPath = null;
    if (mediaAttachment) {
      if (!mediaAttachment.localPath) throw new Error('Browser publication has attached media without a local file path.');
      const registered = await registerQueueBrowserMediaArtifact(item.id, mediaAttachment.localPath, mediaAttachment.sha256);
      browserMediaArtifact = registered.artifact;
      registeredMediaPath = registered.resolved;
    }
    let claimed;
    let publicationAttempt;
    try {
      const claimedResult = claimQueueItemForPublication(item.id, {
        expectedUpdatedAt: item.updatedAt,
        now,
        runId: payload.runId || null,
        transport: 'browser_agent',
        claimHolder: String(payload.sessionId || payload.claimHolder || 'agent_bridge'),
      });
      if (!claimedResult) throw new Error('Browser publication claim lost or authority changed; re-read schedule state before acting.');
      claimed = claimedResult.queueItem;
      publicationAttempt = claimedResult.attempt;
    } catch (error) {
      if (registeredMediaPath) await unregisterQueueBrowserMediaArtifact(item.id, registeredMediaPath).catch(() => {});
      throw error;
    }
    const mediaPacket = item.media ? {
      ...item.media,
      attachment: mediaAttachment ? {
        fileName: mediaAttachment.fileName || '',
        mimeType: mediaAttachment.mimeType || '',
        size: Number(mediaAttachment.size || 0),
        sha256: mediaAttachment.sha256 || '',
        attachedAt: mediaAttachment.attachedAt || null,
        provenance: mediaAttachment.provenance || '',
      } : null,
    } : null;
    result({
      claimedAt: now,
      queueItemId: claimed.id,
      attemptId: publicationAttempt.attemptId,
      candidateKey: claimed.candidateKey,
      pipeline: claimed.pipeline,
      exactText: isRepost ? null : text,
      threadParts,
      sourceUrl: ['quote', 'repost'].includes(item.pipeline) ? sourceUrl : null,
      media: mediaPacket,
      browserMediaArtifact,
      actionForReconciliation: item.pipeline === 'quote' ? 'quote' : item.pipeline === 'repost' ? 'repost' : 'direct',
      executionRule: isRepost
        ? `Re-observe the exact source post. Immediately before the native Repost mutation call publication-attempt-send-start with attemptId=${publicationAttempt.attemptId}; the attempt already owns its run/session provenance. Execute once, verify the account now shows the reposted state for that exact source tweet, then call record-action with the same attemptId plus publicationVerification.repostedSourceTweetId and repostActive=true. Unknown results stay unresolved and must not be retried blindly.`
        : `Re-observe the exact X tab/source. Immediately before the consequential browser mutation call publication-attempt-send-start with attemptId=${publicationAttempt.attemptId}; the attempt already owns its run/session provenance. Execute this claimed action once${browserMediaArtifact ? `, upload only the approved browser-fast artifact ${browserMediaArtifact}` : ''}, verify the public ID/URL, rendered text, media when present, and required structure, then call record-action with the same attemptId. Unknown results stay unresolved and must not be retried blindly.`,
    });
    return;
  }

  if (command === 'route') {
    requireCandidate(payload.key);
    if (payload.routeContext != null && (typeof payload.routeContext !== 'object' || Array.isArray(payload.routeContext))) {
      throw new Error('routeContext must be an object when supplied.');
    }
    const queueItem = routeCandidate(payload.key, payload.pipeline, { actor: 'agent', reason: payload.reason || '', routeContext: payload.routeContext || {} });
    result({ queueItem, approvalRequired: queueItem.status === 'needs_review' });
    return;
  }

  if (command === 'workflow') {
    if (!payload.key || typeof payload.key !== 'string' || !payload.key.trim()) {
      throw new Error('workflow requires "key" (candidate URL).');
    }
    result(inspectWorkflow(payload.key));
    return;
  }

  if (command === 'research') {
    result({ candidates: listCandidates({ source: payload.source, saved: payload.saved, viralOnly: Boolean(payload.viralOnly), withinHours: Number(payload.withinHours || 0) || undefined, limit: Number(payload.limit || 30) }) });
    return;
  }

  if (command === 'performance') {
    result(getPerformanceSnapshot(Number(payload.limit || 30)));
    return;
  }

  if (command === 'analytics') {
    result(getAccountAnalyticsSnapshot({
      limit: Number(payload.limit || 30),
      audienceLimit: Number(payload.audienceLimit || 24),
    }));
    return;
  }

  if (command === 'growth-policy') {
    if (payload.confirmSave === true && payload.policy && typeof payload.policy === 'object') {
      const { saveGrowthProductPolicy } = await import('./store.js');
      saveGrowthProductPolicy(payload.policy);
    }
    result(getGrowthProductPolicyView());
    return;
  }
  if (command === 'growth-followers-record') {
    if (payload.confirmRecord !== true) throw new Error('growth-followers-record requires confirmRecord=true and actual observed data.');
    const expected=String(process.env.X_ACCOUNT || 'ham_zax').replace(/^@/, '').toLowerCase();
    const account=String(payload.accountHandle || '').replace(/^@/, '').toLowerCase();
    if (!account || account !== expected) throw new Error('Follower observation accountHandle must match the authenticated owner.');
    result({ recorded: recordGrowthFollowerObservation({ followers: payload.followers,
      observedAt: payload.observedAt ?? Date.now() }) });
    return;
  }
  if (command === 'growth-analysis') {
    result(getGrowthPerformanceAnalysis() || { measuredPosts: 0, recommendations: ['No analysis yet; collect Account Analytics and run growth-analysis-refresh.'] });
    return;
  }
  if (command === 'growth-analysis-refresh') {
    result(refreshGrowthPerformanceAnalysis());
    return;
  }
  if (command === 'growth-scorecard') {
    result(await getGrowthScorecard({ windowDays: payload.windowDays, now: payload.now }));
    return;
  }
  if (command === 'analytics-record') {
    if (payload.confirmRecord !== true) throw new Error('analytics-record requires confirmRecord=true for the explicit local measurement write.');
    const capturedAt = payload.capturedAt == null ? Date.now() : Number(payload.capturedAt);
    if (!Number.isFinite(capturedAt) || capturedAt <= 0) throw new Error('analytics-record capturedAt must be a positive timestamp.');
    const kind = String(payload.kind || 'content').trim().toLowerCase();
    if (kind === 'content') {
      const contentType = String(payload.contentType || payload.type || 'all').trim().toLowerCase();
      if (!ACCOUNT_ANALYTICS_CONTENT_TYPES.has(contentType)) throw new Error(`Invalid analytics contentType: ${contentType || 'missing'}.`);
      if (!Array.isArray(payload.posts) || payload.posts.length === 0) throw new Error('analytics-record content requires a non-empty posts array.');
      const posts = payload.posts.map(normalizeAccountAnalyticsPost);
      recordPerformanceSnapshot({ posts, capturedAt, metricSource: 'account_analytics' });
      const analysis = refreshGrowthPerformanceAnalysis();
      result({
        analysis: { revision: analysis.revision || null, measuredPosts: analysis.measuredPosts || 0, recommendations: analysis.recommendations || [] },
        recorded: { kind, contentType, capturedAt, count: posts.length },
        analytics: getAccountAnalyticsSnapshot({ limit: Number(payload.limit || Math.max(30, posts.length)), audienceLimit: Number(payload.audienceLimit || 24) }),
      });
      return;
    }
    if (kind === 'audience') {
      const metric = normalizeAudienceAnalyticsMetric(payload.metric);
      if (!ACCOUNT_ANALYTICS_AUDIENCE_METRICS.has(metric)) throw new Error(`Invalid audience analytics metric: ${metric || 'missing'}.`);
      const windowDays = Number(payload.windowDays || 7);
      const data = payload.data ?? payload.insights ?? {};
      const snapshot = recordAudienceAnalyticsSnapshot({ metric, windowDays, data, capturedAt });
      result({
        recorded: { kind, ...snapshot },
        analytics: getAccountAnalyticsSnapshot({ limit: Number(payload.limit || 30), audienceLimit: Number(payload.audienceLimit || 24) }),
      });
      return;
    }
    throw new Error(`Invalid analytics-record kind: ${kind || 'missing'}.`);
  }

  if (command === 'operator-status') {
    const status = { ...operatorStatus(payload), xReads: (await import('./x_reads.js')).readXactionsStatus() };
    result(payload.detail === true ? status : compactOperatorStatus(status));
    return;
  }

  if (command === 'x-read') {
    result(await (await import('./x_reads.js')).xRead(payload));
    return;
  }

  if (command === 'topic-collect') {
    result(await (await import('./topic_research.js')).collectTopicResearch(payload));
    return;
  }

  if (command === 'topic-read') {
    result(await (await import('./topic_research.js')).getTopicCollection(payload?.id));
    return;
  }

  if (command === 'topic-brief-save') {
    result(await (await import('./topic_research.js')).saveTopicBrief(payload));
    return;
  }

  if (command === 'topic-brief-read') {
    result(await (await import('./topic_research.js')).getTopicBrief(payload));
    return;
  }

  if (command === 'operator-readiness') {
    result(getOperatorReadiness({
      now: payload.now == null ? Date.now() : Number(payload.now),
      operatorLeaseId: payload.operatorLeaseId || null,
    }));
    return;
  }

  if (command === 'growth-focus') {
    // Read-only summary of the saved Growth Focus: group identity and its first terms.
    const termLimit = payload.detail === true ? Infinity : 8;
    result({
      groups: getNicheProfile().profile.contentGroups.map((group) => ({
        tag: group.tag, label: group.label, role: group.role, weight: group.weight, terms: group.terms.slice(0, termLimit),
      })),
      readOnly: true,
    });
    return;
  }

  if (command === 'growth-focus-expand') {
    const now = payload.now == null ? Date.now() : Number(payload.now);
    const runId = String(payload.runId || '').trim();
    const sessionId = String(payload.sessionId || '').trim();
    const groupTag = String(payload.groupTag || '').trim().toLowerCase();
    const reason = String(payload.reason || '').trim();
    if (!runId || !sessionId) throw new Error('growth-focus-expand requires runId and sessionId.');
    requireGrowthRunLease(runId, sessionId, now);
    const authority = requireGrowthOperatorDelegation({ actor: 'agent', requireLive: true });
    if (!/^[a-z0-9][a-z0-9/_-]{0,63}$/.test(groupTag)) throw new Error('growth-focus-expand requires a valid groupTag.');
    if (!reason) throw new Error('growth-focus-expand requires a reason.');
    const terms = [...new Set((Array.isArray(payload.terms) ? payload.terms : [])
      .map((term) => String(term || '').trim().toLowerCase())
      .filter(Boolean))].slice(0, 50);
    if (!terms.length) throw new Error('growth-focus-expand requires at least one term.');

    const niche = getNicheProfile();
    const blocked = new Set((niche.profile.exclusionTerms || []).map((term) => String(term || '').trim().toLowerCase()));
    const blockedTerms = terms.filter((term) => blocked.has(term));
    if (blockedTerms.length) {
      throw new Error(`growth-focus-expand cannot promote explicit exclusion terms: ${blockedTerms.join(', ')}`);
    }

    const contentGroups = niche.profile.contentGroups.map((group) => ({ ...group, terms: [...group.terms] }));
    const index = contentGroups.findIndex((group) => group.tag === groupTag);
    let addedTerms = terms;
    if (index >= 0) {
      const existing = new Set(contentGroups[index].terms.map((term) => String(term).toLowerCase()));
      addedTerms = terms.filter((term) => !existing.has(term));
      if (!addedTerms.length) {
        result({
          authorityRevision: authority.grant.revision,
          runId,
          sessionId,
          reason,
          previousRevision: niche.revision,
          revision: niche.revision,
          groupTag,
          addedTerms: [],
          group: contentGroups[index],
          classification: null,
          unchanged: true,
        });
        return;
      }
      contentGroups[index] = {
        ...contentGroups[index],
        terms: [...contentGroups[index].terms, ...addedTerms],
      };
    } else {
      const label = String(payload.label || '').trim();
      if (!label) throw new Error('growth-focus-expand requires label when creating a new group.');
      const role = ['core', 'adjacent'].includes(payload.role) ? payload.role : 'adjacent';
      contentGroups.push({
        tag: groupTag,
        label,
        weight: Number.isFinite(Number(payload.weight)) ? Number(payload.weight) : 8,
        role,
        targetShare: Number.isFinite(Number(payload.targetShare)) ? Number(payload.targetShare) : 0,
        researchTier: Number.isFinite(Number(payload.researchTier)) ? Number(payload.researchTier) : 3,
        discover: payload.discover === true,
        terms,
      });
    }

    const saved = saveNicheProfile({ ...niche.profile, contentGroups });
    result({
      authorityRevision: authority.grant.revision,
      runId,
      sessionId,
      reason,
      previousRevision: niche.revision,
      revision: saved.revision,
      groupTag,
      addedTerms,
      group: saved.profile.contentGroups.find((group) => group.tag === groupTag) || null,
      classification: saved.classification,
    });
    return;
  }

  if (command === 'operator-priority-set') {
    const now = payload.now == null ? Date.now() : Number(payload.now);
    const runId = String(payload.runId || '').trim();
    const sessionId = String(payload.sessionId || '').trim();
    const key = String(payload.key || '').trim();
    const score = Number(payload.score);
    const reason = String(payload.reason || '').trim();
    if (!runId || !sessionId) throw new Error('operator-priority-set requires runId and sessionId.');
    requireGrowthRunLease(runId, sessionId, now);
    requireCandidate(key);
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error('operator-priority-set score must be between 0 and 100.');
    if (!reason) throw new Error('operator-priority-set requires a reason.');
    if (payload.signals != null && (typeof payload.signals !== 'object' || Array.isArray(payload.signals))) {
      throw new Error('operator-priority-set signals must be an object when supplied.');
    }
    ensureQueueItem(key);
    const queueItem = getQueueItemByCandidate(key);
    if (['publishing', 'published', 'unresolved'].includes(queueItem.status) || queueItem.outputTweetId || queueItem.publishedAt) {
      throw new Error('operator-priority-set cannot rescore publishing, published, or unresolved work.');
    }
    const growthHeuristicPriority = growthOperatorPacket(
      getCandidate(key),
      getCandidateSourceKinds(key),
      recentTopicBalance(null),
    ).heuristicPriority;
    const engagementHeuristicPriority = queueItem.lane === 'engagement'
      ? Number(queueItem.engagement?.engagePriority ?? queueItem.priority ?? 0)
      : null;
    const judgment = {
      score: Math.round(score * 10) / 10,
      heuristicPriority: growthHeuristicPriority,
      engagementHeuristicPriority,
      reason,
      signals: payload.signals || {},
      actor: 'operator',
      candidateKey: key,
      runId,
      sessionId,
      selectedAt: now,
    };
    const updated = saveQueueItem({
      ...queueItem,
      routingDecision: {
        ...(queueItem.routingDecision || {}),
        agentPriorityJudgment: judgment,
      },
    });
    result({
      key,
      priority: judgment.score,
      heuristicPriority: judgment.heuristicPriority,
      judgment,
      queueItem: updated,
    });
    return;
  }

  if (command === 'agent-runtime-heartbeat') {
    result(heartbeatGrowthAgentRuntime({
      adapterType: payload.adapterType,
      sessionId: payload.sessionId,
      runId: payload.runId || '',
      accountHandle: payload.accountHandle || '',
      capabilities: payload.capabilities || {},
      lastError: payload.lastError || null,
      now: payload.now == null ? Date.now() : Number(payload.now),
      ttlMs: payload.ttlMs == null ? undefined : Number(payload.ttlMs),
    }));
    return;
  }

  if (command === 'growth-run-begin') {
    result(beginGrowthRun({
      adapterType: payload.adapterType || 'agent_bridge',
      sessionId: payload.sessionId || '',
      capabilities: payload.capabilities || {},
      ceilings: payload.ceilings || {},
      now: payload.now == null ? Date.now() : Number(payload.now),
    }));
    return;
  }

  if (command === 'growth-run-status') {
    const runId = String(payload.runId || '').trim();
    if (!runId) throw new Error('growth-run-status requires runId.');
    result(getGrowthRunStatus(runId, { now: payload.now == null ? Date.now() : Number(payload.now) }));
    return;
  }

  if (command === 'growth-run-resume') {
    const runId = String(payload.runId || '').trim();
    if (!runId) throw new Error('growth-run-resume requires runId.');
    result(resumeGrowthRun(runId, {
      adapterType: payload.adapterType == null ? null : String(payload.adapterType),
      sessionId: payload.sessionId == null ? null : String(payload.sessionId),
      capabilities: payload.capabilities == null ? null : payload.capabilities,
      now: payload.now == null ? Date.now() : Number(payload.now),
    }));
    return;
  }

  if (command === 'growth-run-next') {
    const runId = String(payload.runId || '').trim();
    if (!runId) throw new Error('growth-run-next requires runId.');
    result(await advanceGrowthRun(runId, {
      operation: payload.operation || null,
      capabilities: payload.capabilities == null ? null : payload.capabilities,
      now: payload.now == null ? Date.now() : Number(payload.now),
    }));
    return;
  }

  if (command === 'growth-run-finish') {
    const runId = String(payload.runId || '').trim();
    if (!runId) throw new Error('growth-run-finish requires runId.');
    result(finishGrowthRun(runId, {
      status: payload.status || 'completed',
      stopReason: payload.stopReason || 'no_worthwhile_eligible_work',
      stopDetail: payload.stopDetail || '',
      result: payload.result || {},
      now: payload.now == null ? Date.now() : Number(payload.now),
    }));
    return;
  }

  if (command === 'operator-lease-acquire') {
    result(acquireOperatorLease({
      holder: payload.holder || '',
      runId: payload.runId || '',
      adapterType: payload.adapterType || '',
      sessionId: payload.sessionId || '',
      now: payload.now == null ? Date.now() : Number(payload.now),
    }));
    return;
  }

  if (command === 'operator-lease-renew') {
    result(renewOperatorLease(payload.leaseId));
    return;
  }

  if (command === 'operator-lease-release') {
    result(releaseOperatorLease(payload.leaseId));
    return;
  }

  if (command === 'operator-memory-review') {
    if (payload.confirmReview !== true) throw new Error('operator-memory-review requires confirmReview=true after the memory review is actually complete.');
    result(recordGrowthOperatorMemoryReview({
      result: payload.result,
      note: payload.note || '',
      reviewedAt: payload.reviewedAt == null ? Date.now() : Number(payload.reviewedAt),
    }));
    return;
  }

  if (command === 'growth-refresh') {
    const kinds = payload.kind
      ? [String(payload.kind)]
      : ['x_latest', 'x_momentum'];
    const refreshes = await Promise.all(kinds.map((kind) => refreshSourceSnapshot(kind)));
    result({
      refreshed: refreshes.map((refresh) => ({
        kind: refresh.kind,
        fetchedAt: refresh.fetchedAt,
        attemptedAt: refresh.attemptedAt,
        candidateCount: refresh.candidates.length,
        preservedLastGood: refresh.preservedLastGood === true,
        error: refresh.error || null,
      })),
      nextStep: 'Run growth-next immediately from the current last-known-good snapshots; do not wait for another refresh before acting.',
    });
    return;
  }

  if (command === 'growth-next') {
    const refreshes = payload.refresh === true
      ? await Promise.all(['x_latest', 'x_momentum'].map((kind) => refreshSourceSnapshot(kind)))
      : [];
    const growth = growthRead(payload);
    result({
      account: getCurrentAccountSnapshot(),
      refreshed: refreshes.map((refresh) => ({
        kind: refresh.kind,
        fetchedAt: refresh.fetchedAt,
        attemptedAt: refresh.attemptedAt,
        candidateCount: refresh.candidates.length,
        preservedLastGood: refresh.preservedLastGood === true,
        error: refresh.error || null,
      })),
      snapshots: growth.snapshots,
      topicBalance: growth.topicBalance,
      items: growth.items,
      readOnlyPlanning: true,
      nextStep: 'For X items, inspect the exact live source/thread before acting and verify the result before record-action. For GitHub/HN items, inspect the primary source before routing or drafting. Use record-disposition for an exact skip/defer.',
    });
    return;
  }

  if (command === 'measurements') {
    if (payload.queueItemId != null) {
      result({ queueItemId: Number(payload.queueItemId), measurements: getPublicationMeasurements(Number(payload.queueItemId)) });
      return;
    }
    const since = Number(payload.since || 0);
    const until = payload.until == null ? Date.now() : Number(payload.until);
    result({
      series: listPublicationMeasurementSeries({ limit: Number(payload.limit || 30) }),
      newFollowerQuality: getNewFollowerQuality({ since, until, minScore: Number(payload.minScore ?? 12) }),
    });
    return;
  }

  if (command === 'experiments') {
    if (payload.id != null) {
      const experiment = getExperiment(Number(payload.id));
      if (!experiment) throw new Error(`Experiment not found: ${payload.id}`);
      result({ experiment, assignments: listExperimentAssignments(experiment.id), readOnly: true });
      return;
    }
    result({ experiments: listExperiments({ status: payload.status || null, limit: Number(payload.limit || 100) }), readOnly: true });
    return;
  }

  if (command === 'experiment-create') {
    requireConfirmedOrDelegated(payload.confirmCreate, 'experiment-create');
    const definition = payload.experiment || payload.definition;
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new Error('experiment-create requires an experiment definition object.');
    result({ experiment: createExperiment(definition), assignmentPolicy: 'caller_selected', randomized: false });
    return;
  }

  if (command === 'experiment-assign') {
    requireConfirmedOrDelegated(payload.confirmAssign, 'experiment-assign');
    if (!payload.key) throw new Error('experiment-assign requires key.');
    const context = payload.context == null ? {} : payload.context;
    if (!context || typeof context !== 'object' || Array.isArray(context)) throw new Error('experiment-assign context must be an object.');
    result({
      queueItem: assignExperimentVariant(payload.key, Number(payload.experimentId), payload.variant, {
        context,
        timingHistorySufficient: payload.timingHistorySufficient === true,
      }),
      assignmentPolicy: 'caller_selected',
      randomized: false,
    });
    return;
  }

  if (command === 'experiment-update') {
    requireConfirmedOrDelegated(payload.confirmUpdate, 'experiment-update');
    if (payload.id == null) throw new Error('experiment-update requires id.');
    if (payload.minimumCompletedPerVariant == null && payload.secondaryMetrics == null && payload.status == null) {
      throw new Error('experiment-update requires minimumCompletedPerVariant, secondaryMetrics, and/or status.');
    }
    const currentExperiment = getExperiment(Number(payload.id));
    if (!currentExperiment) throw new Error(`Experiment not found: ${payload.id}`);
    const experiment = runStoreTransaction(() => {
      let updated = currentExperiment;
      if (payload.minimumCompletedPerVariant != null) {
        updated = setExperimentMinimumCompletedPerVariant(updated.id, Number(payload.minimumCompletedPerVariant));
      }
      if (payload.secondaryMetrics != null) {
        updated = setExperimentSecondaryMetrics(updated.id, payload.secondaryMetrics);
      }
      if (payload.status != null) {
        updated = setExperimentStatus(updated.id, payload.status);
      }
      return updated;
    });
    result({ experiment });
    return;
  }

  if (command === 'experiment-summary') {
    if (payload.id == null) throw new Error('experiment-summary requires id.');
    result(getExperimentSummary(Number(payload.id), { windowMinutes: payload.windowMinutes == null ? null : Number(payload.windowMinutes) }));
    return;
  }

  if (command === 'learning') {
    const algorithmEvidence = payload.algorithmEvidence == null ? null : payload.algorithmEvidence;
    if (algorithmEvidence != null && !Array.isArray(algorithmEvidence)) throw new Error('learning algorithmEvidence must be an array when supplied.');
    result({ ...getLearningOverview({ algorithmEvidence }), readOnly: true });
    return;
  }

  if (command === 'learning-refresh') {
    if (payload.experimentId == null) throw new Error('learning-refresh requires experimentId.');
    const match = payload.match == null ? undefined : payload.match;
    if (match != null && (!match || typeof match !== 'object' || Array.isArray(match))) throw new Error('learning-refresh match must be an object when supplied.');
    result(refreshLearnedRuleSuggestion({
      experimentId: Number(payload.experimentId),
      baselineLabel: payload.baselineLabel,
      comparisonLabel: payload.comparisonLabel,
      windowMinutes: payload.windowMinutes == null ? null : Number(payload.windowMinutes),
      key: payload.key,
      scope: payload.scope,
      adjustmentTarget: payload.adjustmentTarget,
      adjustmentComponent: payload.adjustmentComponent,
      match,
      mechanismTags: Array.isArray(payload.mechanismTags) ? payload.mechanismTags : [],
      outlierDominated: payload.outlierDominated === true,
      requiresBroadSupport: payload.requiresBroadSupport === true,
      support: payload.support,
      minimumSampleSize: payload.minimumSampleSize,
      higherIsBetter: payload.higherIsBetter,
      proposedAdjustment: payload.proposedAdjustment,
    }));
    return;
  }

  if (command === 'learning-accept') {
    if (payload.id == null) throw new Error('learning-accept requires id.');
    const authority = requireConfirmedOrDelegated(payload.confirmAccept, 'learning-accept', { requireLive: true });
    if (authority.type === 'growth_operator') {
      const overview = getLearningOverview();
      const candidateRule = overview.rules.find((rule) => Number(rule.id) === Number(payload.id));
      if (!candidateRule) throw new Error(`Learned rule not found: ${payload.id}`);
      if (candidateRule.status !== 'suggested') throw new Error('Delegated learning acceptance requires a currently suggested rule.');
      if (candidateRule.evidence?.state !== 'repeated' || candidateRule.acceptance?.eligible !== true || candidateRule.review?.suspendEffect === true) {
        throw new Error('Delegated learning acceptance requires repeated qualified evidence with no active review suspension.');
      }
    }
    result({ rule: acceptLearnedRule(Number(payload.id)), overview: getLearningOverview(), authority });
    return;
  }

  if (command === 'learning-retire') {
    if (payload.id == null) throw new Error('learning-retire requires id.');
    const authority = requireConfirmedOrDelegated(payload.confirmRetire, 'learning-retire', { requireLive: true });
    if (authority.type === 'growth_operator') {
      const overview = getLearningOverview();
      const currentRule = overview.rules.find((rule) => Number(rule.id) === Number(payload.id));
      if (!currentRule) throw new Error(`Learned rule not found: ${payload.id}`);
      if (currentRule.status !== 'accepted' || currentRule.review?.retirementRecommended !== true) {
        throw new Error('Delegated learning retirement requires an accepted rule with evidence-backed retirement recommendation.');
      }
    }
    result({ rule: retireLearnedRule(Number(payload.id), { reason: payload.reason || '' }), overview: getLearningOverview(), authority });
    return;
  }

  if (command === 'decide') {
    const candidate = requireCandidate(payload.key);
    const workflow = inspectWorkflow(candidate.key);
    const existingActions = listCandidateActions(candidate.key);
    const context = recommendationContext(candidate, workflow.scores, {
      ...(payload.context || {}),
      alreadyUsed: payload.context?.alreadyUsed ?? hasCandidateAction(candidate.key),
      strategicRelevance: payload.context?.strategicRelevance ?? workflow.growthFit,
      relevanceOverride: payload.context?.relevanceOverride ?? workflow.queueItem?.relevance?.humanOverride ?? null,
    });
    result({
      candidate,
      growthFit: workflow.growthFit,
      disposition: getCandidateDisposition(candidate.key),
      existingActions,
      recommendation: recommendDistributionAction(candidate, context),
    });
    return;
  }

  if (command === 'record-action') {
    const candidate = resolveOperatorCandidate(payload);
    const action = String(payload.action || '');
    if (!['direct', 'quote', 'repost', 'reply'].includes(action)) throw new Error(`Invalid action: ${action}`);
    const queueBefore = getQueueItemByCandidate(candidate.key);
    let publicationAttempt = null;
    if (payload.attemptId || queueBefore?.status === 'publishing') {
      ensureLegacyPublicationAttemptMigration();
      publicationAttempt = payload.attemptId
        ? getPublicationAttempt(String(payload.attemptId))
        : getLatestPublicationAttemptForQueueItem(queueBefore.id);
      if (!publicationAttempt || !queueBefore || Number(publicationAttempt.queueItemId) !== Number(queueBefore.id)) {
        throw new Error('Publication reconciliation requires the publication attempt created by the exact queue claim.');
      }
      if (publicationAttempt.state === 'claimed') {
        throw new Error('Publication attempt send boundary was not recorded. Call publication-attempt-send-start immediately before the consequential mutation.');
      }
      if (!['send_started', 'investigating', 'confirmed_published', 'confirmed_not_sent', 'closed_unresolved'].includes(publicationAttempt.state)) {
        throw new Error(`Publication attempt ${publicationAttempt.attemptId} cannot be reconciled as published from ${publicationAttempt.state}.`);
      }
      const expectedAction = publicationAttempt.pipeline === 'quote'
        ? 'quote'
        : publicationAttempt.pipeline === 'repost'
          ? 'repost'
          : publicationAttempt.pipeline === 'reply'
            ? 'reply'
            : ['original', 'thread'].includes(publicationAttempt.pipeline) ? 'direct' : null;
      if (expectedAction && action !== expectedAction) {
        throw new Error(`Publishing ${publicationAttempt.pipeline} reconciliation requires action=${expectedAction}; received ${action}.`);
      }
    }
    let browserMediaCleanup = null;
    if (action === 'reply' && publicationAttempt) {
      if (!payload.outputTweetId) throw new Error('Browser Reply reconciliation requires outputTweetId.');
      const verifiedParentTweetId = String(payload.publicationVerification?.parentTweetId || '');
      const verifiedText = String(payload.publicationVerification?.outputText || '').trim();
      if (!verifiedParentTweetId || verifiedParentTweetId !== String(publicationAttempt.targetTweetId || '')
        || verifiedParentTweetId !== String(queueBefore?.targetTweetId || '')) {
        throw new Error('Browser Reply reconciliation requires a verified parentTweetId matching the claimed target.');
      }
      if (!verifiedText || verifiedText !== String(publicationAttempt.approvedContent || '').trim()) {
        throw new Error('Browser Reply reconciliation requires verified outputText matching the exact claimed reply.');
      }
    } else if (action === 'reply' && queueBefore?.status === 'publishing' && queueBefore.pipeline === 'reply'
      && queueBefore.humanApprovedAt && queueBefore.approvedText) {
      if (!payload.outputTweetId) throw new Error('Human-approved browser Reply reconciliation requires outputTweetId.');
      const verifiedParentTweetId = String(payload.publicationVerification?.parentTweetId || '');
      const verifiedText = String(payload.publicationVerification?.outputText || '').trim();
      if (!verifiedParentTweetId || verifiedParentTweetId !== String(queueBefore.targetTweetId || '')) {
        throw new Error('Human-approved browser Reply reconciliation requires a verified parentTweetId matching the approved target.');
      }
      if (!verifiedText || verifiedText !== String(queueBefore.approvedText || '').trim()) {
        throw new Error('Human-approved browser Reply reconciliation requires verified outputText matching the approved reply.');
      }
    }
    if (queueBefore?.status === 'publishing' && queueBefore.pipeline === 'repost') {
      const expectedSourceTweetId = String(candidate.url || candidate.key || '').match(/\/status\/(\d+)/)?.[1] || '';
      const verifiedSourceTweetId = String(payload.publicationVerification?.repostedSourceTweetId || '');
      if (!expectedSourceTweetId || verifiedSourceTweetId !== expectedSourceTweetId || payload.publicationVerification?.repostActive !== true) {
        throw new Error('Browser Repost reconciliation requires repostActive=true and verified repostedSourceTweetId matching the claimed source.');
      }
    }
    if (queueBefore?.status === 'publishing' && ['original', 'quote', 'thread'].includes(queueBefore.pipeline)) {
      const scheduled = getMainFeedScheduleItem(candidate.key);
      const mediaAttachment = scheduled?.media?.attachment || null;
      if (mediaAttachment) {
        const expectedMediaArtifact = queueBrowserMediaArtifactName(queueBefore.id);
        if (payload.publicationVerification?.mediaAttached !== true
          || String(payload.publicationVerification?.mediaArtifact || '') !== expectedMediaArtifact) {
          throw new Error('Browser main-feed reconciliation requires verified mediaAttached=true and the exact claimed browser media artifact.');
        }
        browserMediaCleanup = { queueItemId: queueBefore.id, localPath: mediaAttachment.localPath || null };
      }
      const expectedText = queueBefore.pipeline === 'thread'
        ? String(scheduled?.threadParts?.[0] || '').trim()
        : String(scheduled?.body || scheduled?.text || '').trim();
      if (String(payload.publicationVerification?.outputText || '').trim() !== expectedText) {
        throw new Error('Browser main-feed reconciliation requires verified outputText matching the claimed publication text.');
      }
      if (queueBefore.pipeline === 'quote') {
        const expectedQuotedTweetId = String(scheduled?.candidate?.url || scheduled?.candidate?.key || '').match(/\/status\/(\d+)/)?.[1] || '';
        if (!expectedQuotedTweetId || String(payload.publicationVerification?.quotedTweetId || '') !== expectedQuotedTweetId) {
          throw new Error('Browser Quote reconciliation requires verified quotedTweetId matching the approved source.');
        }
      }
      if (queueBefore.pipeline === 'thread') {
        const tweetIds = Array.isArray(payload.publicationVerification?.threadTweetIds)
          ? payload.publicationVerification.threadTweetIds.map((value) => String(value || '')).filter(Boolean)
          : [];
        const parentIds = Array.isArray(payload.publicationVerification?.threadParentTweetIds)
          ? payload.publicationVerification.threadParentTweetIds.map((value) => value == null ? null : String(value))
          : [];
        const expectedCount = Array.isArray(scheduled?.threadParts) ? scheduled.threadParts.length : 0;
        const outputTweetId = String(payload.outputTweetId || '');
        const validChain = tweetIds.length === expectedCount
          && expectedCount > 0
          && parentIds.length === expectedCount
          && tweetIds[0] === outputTweetId
          && parentIds[0] == null
          && new Set(tweetIds).size === tweetIds.length
          && tweetIds.slice(1).every((tweetId, index) => parentIds[index + 1] === tweetIds[index]);
        if (!validChain) throw new Error('Browser Thread reconciliation requires the verified tweet ID/parent chain for every approved thread part.');
      }
    }
    if (publicationAttempt && publicationAttempt.state !== 'confirmed_published') {
      publicationAttempt = confirmPublicationAttemptPublished(publicationAttempt.attemptId, {
        outputTweetId: payload.outputTweetId || null,
        outputUrl: payload.outputUrl || null,
        evidence: {
          ...(payload.publicationVerification || {}),
          reconciledBy: 'agent_bridge_record_action',
        },
        executionEvidence: payload.executionEvidence || {},
        now: payload.actedAt == null ? Date.now() : Number(payload.actedAt),
      });
    }
    const recorded = recordCandidateAction({
      candidateKey: candidate.key,
      action,
      outputTweetId: payload.outputTweetId || null,
      outputUrl: payload.outputUrl || null,
      commentary: payload.commentary || '',
      sourceContext: operatorSourceContext(payload),
      createdAt: payload.actedAt == null ? Date.now() : Number(payload.actedAt),
    });
    const reconciledQueue = reconcileRecordedActionWorkflow(candidate, action, recorded);
    let autonomousReplyDecision = null;
    if (action === 'reply' && payload.outputTweetId) {
      const attemptDecisionId = Number(publicationAttempt?.authoritySnapshot?.type === 'autonomous_reply'
        ? publicationAttempt.authoritySnapshot.decisionId
        : NaN);
      const attemptDecision = Number.isInteger(attemptDecisionId) ? getAutonomousReplyDecision(attemptDecisionId) : null;
      const sending = attemptDecision || listAutonomousReplyDecisions({ decision: 'sending', limit: 500 })
        .filter((decision) => decision.candidateKey === candidate.key)
        .sort((left, right) => Number(right.claimedAt || 0) - Number(left.claimedAt || 0))[0] || null;
      if (sending) {
        if (String(sending.candidateKey || '') !== String(candidate.key)
          || String(sending.targetTweetId || '') !== String(queueBefore?.targetTweetId || '')) {
          throw new Error('Autonomous Reply decision no longer matches the reconciled publication attempt.');
        }
        if (sending.outputTweetId && String(sending.outputTweetId) !== String(payload.outputTweetId)) {
          throw new Error('Autonomous Reply decision already records a different output tweet ID.');
        }
        autonomousReplyDecision = updateAutonomousReplyDecision(sending.id, {
          decision: 'sent',
          claimedAt: sending.claimedAt ?? publicationAttempt?.claimedAt ?? null,
          sentAt: payload.actedAt == null ? Date.now() : Number(payload.actedAt),
          outputTweetId: payload.outputTweetId || null,
          outputUrl: payload.outputUrl || null,
          reasons: [],
        });
      }
    }
    let browserMediaArtifactCleanup = null;
    if (browserMediaCleanup?.localPath) {
      try {
        browserMediaArtifactCleanup = {
          removed: await unregisterQueueBrowserMediaArtifact(browserMediaCleanup.queueItemId, browserMediaCleanup.localPath),
          artifact: queueBrowserMediaArtifactName(browserMediaCleanup.queueItemId),
        };
      } catch (error) {
        browserMediaArtifactCleanup = {
          removed: false,
          artifact: queueBrowserMediaArtifactName(browserMediaCleanup.queueItemId),
          error: error.message,
        };
      }
    }
    result({
      candidateKey: candidate.key,
      recorded: listCandidateActions(candidate.key).find((item) => item.action === action) || recorded,
      reconciledQueue,
      autonomousReplyDecision,
      browserMediaArtifactCleanup,
      disposition: getCandidateDisposition(candidate.key),
      actions: listCandidateActions(candidate.key),
    });
    return;
  }

  if (command === 'record-disposition') {
    const candidate = resolveOperatorCandidate(payload);
    const disposition = recordCandidateDisposition({
      candidateKey: candidate.key,
      state: payload.state || payload.disposition,
      reason: payload.reason || '',
      expiresAt: payload.expiresAt ?? null,
    });
    result({ candidateKey: candidate.key, disposition, actions: listCandidateActions(candidate.key) });
    return;
  }

  if (command === 'engage-next') {
    const refresh = payload.refresh === true
      ? await refreshEngagementOpportunities(engagementRefreshOptions(payload))
      : null;
    result(engagementRead(payload, { refresh, compact: payload.compact === true }));
    return;
  }

  if (command === 'engage-refresh') {
    const refresh = await refreshEngagementOpportunities(engagementRefreshOptions(payload));
    result({
      ...engagementRead(payload, { refresh, compact: payload.compact !== false }),
      nextStep: 'Select from the locally materialized active-conversation and new-opportunity lane champions. Network/source refresh belongs to background sensing; do not block an action on a global engagement refresh.',
    });
    return;
  }

  if (command === 'engage-draft') {
    const key = String(payload.key || '');
    if (!key) throw new Error('engage-draft requires key.');
    const item = listEngagementItems({ includeExpired: true, limit: 500 }).find((queueItem) => queueItem.candidateKey === key);
    if (!item) throw new Error(`Engagement item not found: ${key}`);
    if (['published', 'ignored', 'expired'].includes(item.status)) throw new Error(`Engagement item is terminal: ${item.status}.`);
    routeCandidate(key, 'reply', { actor: 'agent' });
    let workflow = inspectWorkflow(key);
    if (payload.body != null) {
      const body = String(payload.body).trim();
      if (!body) throw new Error('engage-draft body cannot be empty.');
      const updated = {
        ...workflow.draft,
        body,
        gates: {},
        status: 'draft',
        editor: { ...(workflow.draft.editor || {}), pipeline: 'reply', finalText: body },
      };
      updated.qualityScore = scoreDraft(updated, workflow.candidate).score;
      saveDraft(updated);
      routeCandidate(key, 'reply', { actor: 'agent' });
      workflow = inspectWorkflow(key);
    }
    let review = null;
    if (payload.requestReview === true) {
      review = requestQueueReview(key);
      workflow = inspectWorkflow(key);
    }
    const queueItem = workflow.queueItem;
    const writerGeneration = getWritingStrategyGenerationContext(queueItem.id);
    result({
      ...engagementPacket(queueItem),
      review: review ? { analysis: review.analysis, approvalRequired: true } : null,
      writerGeneration,
      writerPacket: buildWriterPacket({
        candidate: workflow.candidate,
        queueItem,
        draft: workflow.draft,
        relationship: queueItem.targetUsername ? getRelationshipProfile(queueItem.targetUsername) : null,
        recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: key }),
        recentReplies: listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: key }),
        recentReplyArchetypes: listEngagementItems({ includeExpired: true, limit: 30 })
          .filter((recent) => recent.candidateKey !== key && recent.replyArchetype)
          .map((recent) => recent.replyArchetype),
        writingStrategy: writerGeneration.writingStrategy,
      }),
    });
    return;
  }

  if (command === 'browser-reply-claim') {
    requireGrowthRunLease(payload.runId, payload.sessionId || '', Date.now());
    const key = String(payload.key || '');
    if (!key) throw new Error('browser-reply-claim requires key.');
    const queueItem = getQueueItemByCandidate(key);
    const candidate = getCandidate(key);
    if (!queueItem || queueItem.pipeline !== 'reply' || !queueItem.targetTweetId || !candidate) {
      throw new Error('Reply browser claim is missing its persisted target/workflow state.');
    }
    const humanApprovalActive = Boolean(queueItem.humanApprovedAt || String(queueItem.approvedText || '').trim());
    const priorityJudgment = activeAgentPriorityJudgment(queueItem);
    const effectiveQueueItem = priorityJudgment ? { ...queueItem, priority: priorityJudgment.score } : queueItem;
    let decision = null;
    let liveEvaluation = null;
    if (!humanApprovalActive) {
      liveEvaluation = await ensureAutonomousReplyLiveDecision(effectiveQueueItem);
      if (liveEvaluation.decision?.decision === 'eligible_live' && liveEvaluation.decision.claimedAt == null) {
        decision = liveEvaluation.decision;
      }
    }

    if (!decision && !humanApprovalActive && (liveEvaluation?.decision || liveEvaluation?.reason)) {
      const firstReason = liveEvaluation.reason?.reason
        || liveEvaluation.decision?.reasons?.[0]?.reason
        || 'The live autonomous reply evaluator did not authorize this candidate.';
      throw new Error(`Autonomous Reply is not live-eligible: ${firstReason}`);
    }

    if (decision) {
      if (String(queueItem.targetTweetId) !== String(decision.targetTweetId) || !String(decision.exactReply || '').trim()) {
        throw new Error('Eligible autonomous reply is mismatched with its persisted target/workflow state.');
      }
      const claimedResult = claimAutonomousReplyDecision(decision.id, {
        grantRevision: decision.grantRevision,
        now: Date.now(),
        runId: payload.runId || null,
        transport: 'browser_agent',
        claimHolder: String(payload.sessionId || payload.claimHolder || 'agent_bridge'),
      });
      if (!claimedResult) throw new Error('Autonomous reply claim lost or authority changed; re-read engagement state before acting.');
      const claimed = claimedResult.decision;
      result({
        authorityType: 'autonomous',
        decisionId: claimed.id,
        grantRevision: claimed.grantRevision,
        queueItemId: claimedResult.queueItem.id,
        attemptId: claimedResult.attempt.attemptId,
        candidateKey: key,
        targetTweetId: claimedResult.queueItem.targetTweetId,
        targetUsername: claimedResult.queueItem.targetUsername || claimed.targetUsername || null,
        sourceUrl: candidate.url || candidate.key,
        exactReply: claimed.exactReply,
        actionForReconciliation: 'reply',
        executionRule: `Re-observe the exact target tweet/thread and confirm the exact composer text. Immediately before the browser Reply mutation call publication-attempt-send-start with attemptId=${claimedResult.attempt.attemptId}; the attempt already owns its run/session provenance. After send-start, take one final fresh read-only browser snapshot, resolve the currently enabled semantic Reply control from that snapshot, and execute that mutation exactly once. Then verify that the resulting post is a child of targetTweetId and the rendered text matches exactReply, and call record-action with the same attemptId plus publicationVerification.parentTweetId and outputText. Unknown results remain unresolved and must not be retried blindly.`,
      });
      return;
    }

    const manual = claimApprovedEngagementReplyForBrowser(key, {
      now: Date.now(),
      runId: payload.runId || null,
      claimHolder: String(payload.sessionId || payload.claimHolder || 'agent_bridge'),
    });
    result({
      authorityType: 'human',
      decisionId: null,
      grantRevision: null,
      queueItemId: manual.queueItem.id,
      attemptId: manual.attempt.attemptId,
      candidateKey: key,
      targetTweetId: manual.queueItem.targetTweetId,
      targetUsername: manual.queueItem.targetUsername || null,
      sourceUrl: candidate.url || candidate.key,
      exactReply: manual.exactReply,
      actionForReconciliation: 'reply',
      executionRule: `Re-observe the exact target tweet/thread and confirm the exact composer text. Immediately before the browser Reply mutation call publication-attempt-send-start with attemptId=${manual.attempt.attemptId}; the attempt already owns its run/session provenance. After send-start, take one final fresh read-only browser snapshot, resolve the currently enabled semantic Reply control from that snapshot, and execute that mutation exactly once. Then verify that the resulting post is a child of targetTweetId and the rendered text matches exactReply, and call record-action with the same attemptId plus publicationVerification.parentTweetId and outputText. Unknown results remain unresolved and must not be retried blindly.`,
    });
    return;
  }

  if (command === 'engage-resolve') {
    const key = String(payload.key || '');
    const action = String(payload.action || '');
    if (!key) throw new Error('engage-resolve requires key.');
    if (action === 'ignore' || action === 'expire') {
      result({ queueItem: resolveEngagementItem(key, action, payload.reason || '') });
      return;
    }
    if (action === 'send') {
      if (payload.confirmSend !== true) throw new Error('engage-resolve send requires confirmSend=true for the explicit send action.');
      const accountHealth = getAccountHealthSummary();
      if (accountHealth.health.state === 'constrained') {
        const reason = accountHealth.health.reasons.find((item) => item.level === 'constrained');
        throw new Error(`Engagement send blocked by supported observed constraint: ${reason?.message || 'account health constrained'}`);
      }
      result(await sendApprovedEngagementReply(key));
      return;
    }
    throw new Error(`Invalid engage-resolve action: ${action || 'missing'}.`);
  }

  if (command === 'account-health') {
    const now = payload.now == null ? Date.now() : Number(payload.now);
    if (!Number.isFinite(now)) throw new Error('account-health now must be numeric when supplied.');
    const summary = getAccountHealthSummary({ now });
    result(payload.detail === true ? summary : compactAccountHealth(summary));
    return;
  }

  if (command === 'health-observe') {
    const type = String(payload.type || '');
    if (!ACCOUNT_HEALTH_OBSERVATION_TYPES.includes(type) || type === 'under_the_hood_snapshot') {
      throw new Error(`Unsupported manual health observation type: ${type || 'missing'}.`);
    }
    const source = String(payload.source || '').trim();
    const sourceRef = String(payload.sourceRef ?? payload.source_ref ?? '').trim();
    const observedAt = Number(payload.observedAt ?? payload.observed_at);
    if (!source || !sourceRef) throw new Error('health-observe requires source and sourceRef provenance.');
    if (!Number.isFinite(observedAt) || observedAt <= 0) throw new Error('health-observe requires a positive observedAt timestamp.');
    const metadata = payload.metadata && typeof payload.metadata === 'object' && !Array.isArray(payload.metadata)
      ? { ...payload.metadata }
      : {};
    if (payload.label != null && metadata.label == null) metadata.label = String(payload.label);
    if (['visibility_label_observed', 'visibility_label_cleared'].includes(type) && !String(metadata.label || '').trim()) {
      throw new Error(`${type} requires metadata.label.`);
    }
    const observation = recordAccountHealthObservation({
      type,
      severity: payload.severity || 'info',
      source,
      sourceRef,
      metadata,
      observedAt,
    });
    result({ observation, accountHealth: getAccountHealthSummary({ now: Math.max(Date.now(), observedAt) }) });
    return;
  }

  if (command === 'health-under-the-hood') {
    const report = await fetchXUnderTheHoodReport();
    const observation = report.available === true ? recordUnderTheHoodSnapshot(report) : null;
    result({ report, recorded: Boolean(observation), observation, accountHealth: getAccountHealthSummary() });
    return;
  }

  if (command === 'persona-tone') {
    result({ tone: getDailyPersonaTone(), rubric: DAILY_TONE_RUBRIC, scope: 'wording_only' });
    return;
  }

  if (command === 'persona-tone-set') {
    const authority = requireConfirmedOrDelegated(payload.confirmSet, 'Daily persona tone');
    result({ tone: setDailyPersonaTone(payload, { actor: authority.type === 'explicit_confirmation' ? 'human' : 'agent' }) });
    return;
  }

  if (command === 'dynamic-expression') {
    const store = await import('./store.js');
    result(getDynamicExpressionSummary(store));
    return;
  }

  if (command === 'persona-model') {
    const consumer = String(payload.consumer || '').trim();
    if (consumer === 'orchestrator' && payload.detail !== true) {
      result({
        slice: getPersonaSlice(consumer),
        compact: true,
        detailHint: DETAIL_HINT,
      });
      return;
    }
    result({
      model: getPersonaModelSummary(),
      ...(consumer ? { slice: getPersonaSlice(consumer) } : {}),
      currentStances: getCurrentPersonaStances({ limit: Math.max(1, Math.min(500, Number(payload.limit || 200))) }),
    });
    return;
  }

  if (command === 'persona-stances') {
    const subject = String(payload.subject || '').trim();
    const status = String(payload.status || '').trim();
    result({
      current: getCurrentPersonaStances({ limit: Math.max(1, Math.min(500, Number(payload.limit || 200))) }),
      history: listPersonaStanceEvents({
        subject: subject || null,
        status: status || null,
        limit: Math.max(1, Math.min(1000, Number(payload.historyLimit || payload.limit || 200))),
      }),
    });
    return;
  }

  if (command === 'persona-stance-record') {
    if (payload.confirmRecord !== true) throw new Error('persona-stance-record requires confirmRecord=true.');
    const stance = recordPersonaStanceEvent({
      subject: payload.subject,
      position: payload.position,
      confidence: payload.confidence || 'medium',
      status: payload.status || 'provisional',
      basis: payload.basis,
      sourceRef: payload.sourceRef ?? payload.source_ref ?? '',
      provenance: {
        ...(payload.provenance && typeof payload.provenance === 'object' && !Array.isArray(payload.provenance) ? payload.provenance : {}),
        recordedBy: 'human_bridge',
      },
      supersedesId: payload.supersedesId ?? payload.supersedes_id ?? null,
      observedAt: payload.observedAt ?? payload.observed_at ?? Date.now(),
    });
    result({ stance, current: getCurrentPersonaStances({ limit: 500 }) });
    return;
  }

  if (command === 'behavior-select') {
    const key = String(payload.key || '').trim();
    if (!key) throw new Error('behavior-select requires key.');
    const selected = setBehaviorDecision(key, payload.behavior || {}, { actor: 'agent' });
    result(selected);
    return;
  }

  if (command === 'relationship-targets') {
    result({
      targets: listRelationshipProfiles({
        className: payload.className || payload.class || undefined,
        stage: payload.stage || undefined,
        minTargetScore: Number(payload.minTargetScore ?? payload.minScore ?? 0),
        limit: Math.max(1, Math.min(200, Number(payload.limit || 30))),
      }),
    });
    return;
  }

  if (command === 'relationship-context') {
    result(readRelationshipContext(payload.username, { limit: payload.limit === undefined ? 20 : payload.limit }));
    return;
  }

  if (command === 'relationship-inspect') {
    const username = String(payload.username || '').replace(/^@/, '');
    if (!username) throw new Error('relationship-inspect requires username.');
    const profile = getRelationshipProfile(username);
    if (!profile) throw new Error(`Relationship profile not found: ${username}`);
    result({ profile, events: listRelationshipEvents(username, { limit: Math.max(1, Math.min(200, Number(payload.limit || 30))) }) });
    return;
  }

  if (command === 'relationship-events') {
    const username = String(payload.username || '').replace(/^@/, '');
    if (!username) throw new Error('relationship-events requires username.');
    result({ username, events: listRelationshipEvents(username, { limit: Math.max(1, Math.min(200, Number(payload.limit || 50))) }) });
    return;
  }

  if (command === 'audience-sync') {
    result(await syncAudience(payload.username || process.env.X_ACCOUNT || 'ham_zax'));
    return;
  }

  if (command === 'audience-review') {
    result(await reviewAudienceFollowing());
    return;
  }

  if (command === 'audience') {
    const minScore = Number(payload.minScore || 12);
    result({
      summary: getAudienceSummary(),
      targetAccounts: listAudienceProfiles({ youFollow: true, followsYou: false, minScore, limit: Number(payload.limit || 30) }),
      relevantFollowers: listAudienceProfiles({ followsYou: true, minScore, limit: Number(payload.limit || 30) }),
    });
    return;
  }

  throw new Error('Usage: node agent_bridge.js <social-discover|social-status|social-list|social-claim|social-start|social-repost-menu-start|social-resolve|editorial-plan|editorial-refresh|editorial-recommendation|editorial-select|editorial-dismiss|editorial-add-source|editorial-outcomes|writing-strategy|writing-strategy-recommend|writing-strategy-select|learn-classify-published|ai-config|ai-runtimes|ai-select-default|ai-bind-role|x-for-you-ingest|x-signal-watchlist|x-signal-watchlist-update|ingest|inspect|create-draft|writer-generate|quote-prepare|writer-packet|apply-writer-output|mission-approve|update-draft|queue|operator-status|topic-collect|topic-read|topic-brief-save|topic-brief-read|operator-readiness|operator-priority-set|agent-runtime-heartbeat|growth-run-begin|growth-run-status|growth-run-resume|growth-run-next|growth-run-finish|growth-focus|growth-focus-expand|publication-attempts|publication-attempt-send-start|publication-attempt-resolve|act-target-status|reply-generate|act|operator-lease-acquire|operator-lease-renew|operator-lease-release|operator-memory-review|schedule-next|schedule-inspect|browser-publish-claim|route|workflow|research|performance|analytics|analytics-record|growth-scorecard|growth-refresh|growth-next|measurements|experiments|experiment-create|experiment-assign|experiment-update|experiment-summary|learning|learning-refresh|learning-accept|learning-retire|decide|record-action|record-disposition|engage-next|engage-refresh|engage-draft|browser-reply-claim|engage-resolve|account-health|health-observe|health-under-the-hood|persona-tone|persona-tone-set|dynamic-expression|persona-model|persona-stances|persona-stance-record|behavior-select|relationship-targets|relationship-context|relationship-inspect|relationship-events|audience-sync|audience-review|audience> < JSON');
}

// The compact projections above are importable for tests; the CLI only runs when
// this file is the entry point.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ error: error.message,
      ...(error.code === 'reply_input_invalid' ? {
        code: error.code, retryable: error.retryable, phase: error.phase, nextStep: error.nextStep,
      } : {}),
    })}\n`);
    process.exit(1);
  });
}
