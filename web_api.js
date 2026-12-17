import fs from 'fs/promises';
import { protectWebRequest, releaseWebRequest, logWebError } from './web_security.js';
import path from 'path';
import { inflateSync } from 'node:zlib';
import { createHash, randomUUID } from 'node:crypto';
import { ACCOUNT_PERFORMANCE_CAPABILITIES, fetchAccountPerformance } from './tech_news.js';
import {
  ACTION_PURPOSES,
  AFFECT_PROVENANCE,
  AFFECT_STRATEGIES,
  CONVERSATION_STAGES,
  INFORMATION_DEPTHS,
  SOCIAL_MODES,
} from './behavior.js';
import { applyWriterOutput, buildWriterPacket, scoreDraft } from './drafting.js';
import { getPersonaModelSummary, getPersonaSlice } from './persona.js';
import { generateWriterOutput, independentlyReviewAndSaveDraft } from './writer_runtime.js';
import { calculateProfileProofCoverage } from './profile_proof.js';
import { matchResearchTopics } from './research_topics.js';
import {
  EDITORIAL_OBJECTIVES,
  dismissEditorialRecommendation,
  refreshEditorialPlan,
  selectEditorialRecommendation,
} from './editorial.js';
import { attachEditorialResearchSource } from './research.js';
import { normalizeSourceKind, refreshAllSourceSnapshots, refreshSourceSnapshot } from './source_refresh.js';
import {
  approveEngagementQueueItem,
  approveQueueItem,
  discardCandidateDraft,
  ensureCandidateWorkflow,
  inspectWorkflow,
  recordManualRepost,
  refreshCandidateRecommendations,
  refreshQueueRecommendation,
  rescoreCandidateRelevance,
  requestQueueReview,
  resolveEngagementItem,
  routeCandidate,
  setBehaviorDecision,
  setRelevanceDecision,
  setRoutingDecision,
} from './pipeline.js';
import { rankMainFeedItems, recommendMainFeedSchedule } from './scheduler.js';
import {
  configureAutonomousReplyGrant,
  getAutonomousReplyReadModel,
  pauseAutonomousReplies,
  startAutonomousReplies,
  stopAutonomousReplies,
} from './autonomous_reply.js';
import { assessStrategicRelevance, getActiveContentGroups, getAudienceNicheLabels, getNicheLabels, isOpportunityCandidate } from './strategy.js';
import { extractViralStyleFeatures, VIRAL_STYLE_CLASSIFIER_VERSION } from './viral_style.js';
import { getAudienceAiReview, reviewAudienceFollowing, syncAudience, unfollowAudienceUser } from './audience.js';
import { CONTENT_METRICS, EXPERIMENT_DIMENSIONS, NETWORK_METRICS } from './experiments.js';
import {
  AI_ROLES,
  SOURCE_SNAPSHOT_KINDS,
  acceptLearnedRule,
  assignExperimentVariant,
  createExperiment,
  createAiProfile,
  clearAiDefaultProfile,
  configureGrowthOperatorDelegation,
  clearAiRoleBinding,
  countAiProfilesUsingSecretRef,
  deleteAiProfile,
  getAiProfile,
  getAppState,
  getGrowthProductPolicyView,
  saveGrowthProductPolicy,
  getGrowthPerformanceAnalysis,
  refreshGrowthPerformanceAnalysis,
  getStoreHealth,
  setAppState,
  getAiRuntimeSettings,
  getAiRoleBinding,
  getCandidate,
  getCandidateSourceKinds,
  getDraft,
  getDraftByCandidate,
  getEditorialRecommendation,
  getEditorialOutcomeSummary,
  getEditorialSelectionByRecommendation,
  getExperiment,
  getExperimentSummary,
  getGrowthOperatorDelegation,
  getLearningOverview,
  getMainFeedScheduleItem,
  getLatestEditorialSelectionForQueueItem,
  getLatestWritingStrategySelectionForQueueItem,
  getLatestEditorialPlan,
  getNewFollowerQuality,
  getNicheProfile,
  getPerformanceSnapshot,
  getPreferenceProfile,
  getCurrentPersonaStances,
  getQueueItem,
  getQueueItemByCandidate,
  getQueueReviewRevision,
  hasCurrentHumanReplyApproval,
  getRelationshipProfile,
  getAudienceSummary,
  getAccountHealthSummary,
  getAutonomousReplyDecisionForTarget,
  getDiscoverSnapshot,
  getSourceMomentum,
  listAcceptedLearnedRules,
  listAiProfiles,
  listAiRuns,
  listApprovedMainFeedItems,
  listAudienceProfiles,
  listCandidateActions,
  listCandidates,
  listEngagementItems,
  listExperimentAssignments,
  listExperiments,
  listPublicationMeasurementSeries,
  listPublishedMainFeedContent,
  listPersonaStanceEvents,
  listQueueItems,
  listQueueSources,
  listRecentMainFeedPublications,
  listRecentPublishedContent,
  listResearchEvidence,
  markCandidateSaved,
  recordPerformanceSnapshot,
  recordPersonaStanceEvent,
  refreshLearnedRuleSuggestion,
  resetNicheProfile,
  retireLearnedRule,
  runStoreTransaction,
  saveDraft,
  recordServerWriterGeneration,
  requireWriterSourceSnapshot,
  writerEditorialSnapshot,
  saveQueueItem,
  saveGrowthFocusObjective,
  saveNicheProfile,
  startGrowthOperatorDelegation,
  pauseGrowthOperatorDelegation,
  stopGrowthOperatorDelegation,
  setAiDefaultProfile,
  setAiProfileEnabled,
  setAiRoleBinding,
  setExperimentStatus,
  setMainFeedSchedule,
  updateAiProfile,
  resolveAiProfileForRole,
} from './store.js';
import { getAiSecretStatus, removeAiSecret, setAiSecret } from './ai_secrets.js';
import { checkAiProfileConnection, listAiCatalog, listAiRuntimeAvailability, testAiProfile } from './ai_runtime.js';
import { runViralSweep, VIRAL_SWEEP_THRESHOLDS } from './viral_style_sweep.js';
import { viralStyleIntent } from './viral_style_intent.js';
import { analyzeStoredDataset, writeStoredAnalysis } from './viral_style_analyze.js';
import {
  buildWritingStrategyGenerationProvenance,
  classifyPublishedContent,
  getWritingStrategyGenerationContext,
  getWritingStrategyPreview,
  recommendWritingStrategy,
  selectWritingStrategy,
  validateWritingStrategyGenerationContext,
} from './writing_strategy.js';
import { getWritingStrategyFeedbackReadModel, getWritingStrategyOutcomeSummary } from './strategy_outcomes.js';
import { getOperatorReadiness } from './operator_readiness.js';
import { getXApiMainFeedCapability } from './x_api_publish.js';

const AUTO_POST = String(process.env.AUTO_POST || 'false').toLowerCase() === 'true';
const ACCOUNT = process.env.X_ACCOUNT || 'ham_zax';
const CONTENT_PIPELINES = new Set(['original', 'quote', 'thread', 'reply']);
const MAIN_FEED_PIPELINES = new Set(['original', 'quote', 'thread']);
const SCHEDULABLE_MAIN_FEED_PIPELINES = new Set(['original', 'quote', 'thread', 'repost']);
const MEDIA_TYPES = ['none', 'screenshot', 'chart', 'code', 'diagram'];
const DRAFT_MEDIA_DIR = path.resolve('.x-media');
const DRAFT_MEDIA_MIME = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
});
const MAX_DRAFT_MEDIA_BYTES = 5 * 1024 * 1024;
const DISCOVER_FEEDS = new Set(['to-review', 'x-for-you', 'creators', 'x', 'trending', 'opportunities', 'github', 'hn', 'all', 'saved', 'handled']);
const DISCOVER_SOURCE_KINDS = Object.freeze({
  'x-for-you': 'x_for_you',
  creators: 'x_creator_latest',
  x: 'x_latest',
  trending: 'x_momentum',
  github: 'github_trending',
  hn: 'hn_top',
});
const AUDIENCE_UNFOLLOW_JOBS = new Map();
const AUDIENCE_UNFOLLOW_JOB_TTL_MS = 10 * 60_000;
const VIRAL_RESEARCH_WINDOWS = new Set([14, 21, 30]);
const VIRAL_RESEARCH_RUNTIME_TYPES = new Set(['codex', 'opencode', 'agy', 'pi']);
let VIRAL_RESEARCH_JOB = null;
const WEB_JOB_STATE_KEY = 'web_jobs_v1';
function persistWebJobs() {
  const retained = [...AUDIENCE_UNFOLLOW_JOBS.values()].filter((job) => ['pending', 'uncertain'].includes(job.status) || Date.now() - (job.completedAt || job.startedAt) < AUDIENCE_UNFOLLOW_JOB_TTL_MS).slice(-100);
  AUDIENCE_UNFOLLOW_JOBS.clear();
  for (const job of retained) AUDIENCE_UNFOLLOW_JOBS.set(job.id, job);
  setAppState(WEB_JOB_STATE_KEY, JSON.stringify({ viral: VIRAL_RESEARCH_JOB, unfollows: retained }));
}
try {
  const stored = JSON.parse(getAppState(WEB_JOB_STATE_KEY, '{}'));
  VIRAL_RESEARCH_JOB = stored.viral || null;
  if (VIRAL_RESEARCH_JOB && ['running', 'stopping'].includes(VIRAL_RESEARCH_JOB.status)) {
    VIRAL_RESEARCH_JOB.status = 'interrupted';
    VIRAL_RESEARCH_JOB.error = 'Server restarted; research was not resumed.';
  }
  for (const job of (stored.unfollows || []).slice(-100)) {
    if (job.status === 'pending') {
      job.status = 'uncertain';
      job.error = 'Server restarted; inspect live follow state before further action.';
    }
    AUDIENCE_UNFOLLOW_JOBS.set(job.id, job);
  }
  persistWebJobs();
} catch (error) {
  throw validationError('Persisted web job state could not be loaded.', { cause: error });
}

function setViralResearchCheckpoint(job, checkpoint, message, details = {}, progressPercent = null) {
  job.checkpoint = checkpoint;
  if (progressPercent != null && Number.isFinite(Number(progressPercent))) {
    job.progressPercent = Math.max(Number(job.progressPercent || 0), Math.min(100, Math.max(0, Math.round(Number(progressPercent)))));
  }
  const event = {
    at: Date.now(),
    checkpoint,
    message: String(message || ''),
    details: details && typeof details === 'object' && !Array.isArray(details) ? details : {},
  };
  const previous = job.events?.[job.events.length - 1];
  if (!previous || previous.checkpoint !== event.checkpoint || previous.message !== event.message) {
    job.events = [...(job.events || []), event].slice(-60);
  }
  if (VIRAL_RESEARCH_JOB === job) persistWebJobs();
}

function viralCollectionProgressPercent(progress = {}) {
  const totalJobs = Math.max(1, Number(progress.totalJobs || 0));
  const completedJobs = Math.max(0, Math.min(totalJobs, Number(progress.completedJobs || 0)));
  let partial = 0;
  const candidate = progress.currentCandidate;
  if (candidate && Number(candidate.total) > 0) {
    partial = Math.max(0, Math.min(0.99, Number(candidate.completed || 0) / Number(candidate.total)));
  }
  return Math.min(70, 70 * ((completedJobs + partial) / totalJobs));
}

function formatViralResearchJob() {
  if (!VIRAL_RESEARCH_JOB) return null;
  const { stopRequested, ...job } = VIRAL_RESEARCH_JOB;
  return { ...job, stopRequested: stopRequested === true };
}

function normalizeViralResearchConfig(payload = {}) {
  const days = Number(payload.days || 21);
  if (!VIRAL_RESEARCH_WINDOWS.has(days)) throw validationError('Viral research window must be 14, 21, or 30 days.');

  const contentGroups = getActiveContentGroups();
  const validNiches = new Set(contentGroups.map((group) => group.tag));
  const niches = [...new Set((Array.isArray(payload.niches) ? payload.niches : contentGroups.map((group) => group.tag)).map(String))]
    .filter((tag) => validNiches.has(tag));
  if (!niches.length) throw validationError('Select at least one viral research niche.');

  const thresholdNames = Object.keys(VIRAL_SWEEP_THRESHOLDS);
  const thresholds = [...new Set((Array.isArray(payload.thresholds) ? payload.thresholds : ['strong']).map(String))]
    .filter((name) => thresholdNames.includes(name));
  if (!thresholds.length) throw validationError('Select at least one viral research discovery floor.');

  const limitPerQuery = Math.max(1, Math.min(20, Number(payload.limitPerQuery || 5)));
  const controlsPerSeed = Math.max(0, Math.min(4, Number(payload.controlsPerSeed || 0)));
  const threads = payload.threads !== false;

  const rawIntent = payload.intent && typeof payload.intent === 'object' && !Array.isArray(payload.intent) ? payload.intent : {};
  const intent = { enabled: rawIntent.enabled === true, mode: String(rawIntent.mode || 'profile') };
  if (intent.enabled && intent.mode === 'profile') {
    const profile = assertAssignableAiProfile(requireAiProfile(rawIntent.profileId));
    intent.profileId = profile.id;
    intent.profileName = profile.name;
    intent.runtime = profile.runtime;
    intent.model = profile.model;
    intent.reasoning = profile.reasoning || '';
  } else if (intent.enabled && intent.mode === 'runtime') {
    const runtime = String(rawIntent.runtime || '').trim();
    const model = String(rawIntent.model || '').trim();
    const reasoning = String(rawIntent.reasoning || '').trim();
    if (!VIRAL_RESEARCH_RUNTIME_TYPES.has(runtime)) throw validationError('Select a supported structured runtime for viral intent analysis.');
    if (!model) throw validationError('Select an exact model for viral intent analysis.');
    Object.assign(intent, { runtime, model, reasoning });
  } else if (intent.enabled) {
    throw validationError('Viral intent mode must be profile or runtime.');
  }

  return { days, niches, thresholds, limitPerQuery, controlsPerSeed, threads, intent };
}

function viralIntentProfile(config) {
  if (!config.intent?.enabled) return null;
  if (config.intent.mode === 'profile') return String(config.intent.profileId);
  return {
    name: `Viral intent ${config.intent.runtime}/${config.intent.model}`,
    runtime: config.intent.runtime,
    providerKind: 'runtime_managed',
    baseUrl: '',
    protocol: 'runtime_native',
    model: config.intent.model,
    reasoning: config.intent.reasoning || '',
    runtimeProfile: '',
    secretRef: '',
    settings: {},
    enabled: true,
  };
}

function startViralResearchJob(config) {
  if (VIRAL_RESEARCH_JOB && ['running', 'stopping'].includes(VIRAL_RESEARCH_JOB.status)) {
    throw validationError('A viral research run is already active.');
  }
  const job = {
    id: randomUUID(),
    status: 'running',
    stage: 'collecting',
    checkpoint: 'queued',
    progressPercent: 0,
    events: [],
    startedAt: Date.now(),
    completedAt: null,
    config,
    progress: { totalJobs: 0, completedJobs: 0, totalSeeds: 0, totalErrors: 0, current: null },
    intentProgress: null,
    summary: null,
    error: null,
    stopRequested: false,
  };
  setViralResearchCheckpoint(job, 'queued', 'Research run queued. Preparing read-only X discovery.', {}, 0);
  VIRAL_RESEARCH_JOB = job;
  persistWebJobs();

  void (async () => {
    try {
      const sweep = await runViralSweep({
        days: config.days,
        niches: config.niches,
        thresholds: config.thresholds,
        limitPerQuery: config.limitPerQuery,
        controlsPerSeed: config.controlsPerSeed,
        threads: config.threads,
        shouldStop: () => job.stopRequested === true,
        onProgress: (progress) => {
          job.stage = 'collecting';
          job.progress = { ...job.progress, ...progress };
          const checkpoint = progress.checkpoint || 'discovering';
          const message = progress.currentCandidate?.message
            || (progress.current
              ? `${progress.current.nicheLabel} · ${progress.current.threshold} · ${progress.current.since} to ${progress.current.until}`
              : 'Preparing historical X discovery.');
          setViralResearchCheckpoint(job, checkpoint, message, {
            nicheTag: progress.current?.nicheTag || null,
            nicheLabel: progress.current?.nicheLabel || null,
            threshold: progress.current?.threshold || null,
            since: progress.current?.since || null,
            until: progress.current?.until || null,
            candidateId: progress.currentCandidate?.candidateId || null,
            completedCandidates: progress.currentCandidate?.completed ?? null,
            totalCandidates: progress.currentCandidate?.total ?? null,
          }, viralCollectionProgressPercent(progress));
        },
      });
      job.summary = { sweep: { totalSeeds: sweep.totalSeeds, totalErrors: sweep.totalErrors, stopped: sweep.stopped } };
      if (job.stopRequested || sweep.stopped) {
        job.status = 'stopped';
        job.stage = 'stopped';
        setViralResearchCheckpoint(job, 'stopped', 'Research stopped after the current bounded collection unit.');
        job.completedAt = Date.now();
        return;
      }

      if (config.intent.enabled) {
        job.stage = 'intent';
        setViralResearchCheckpoint(job, 'intent_ai', 'Starting structured AI intent classification.', {}, 70);
        const intentResult = await viralStyleIntent.enrich({
          days: config.days,
          profile: viralIntentProfile(config),
          shouldStop: () => job.stopRequested === true,
          onProgress: (progress) => {
            job.stage = 'intent';
            job.intentProgress = progress;
            const totalBatches = Math.max(1, Number(progress.totalBatches || 0));
            const completedBatches = Math.max(0, Math.min(totalBatches, Number(progress.completedBatches || 0)));
            const percent = 70 + 20 * (completedBatches / totalBatches);
            setViralResearchCheckpoint(job, 'intent_ai', `AI intent batch ${completedBatches}/${progress.totalBatches || 0}; ${progress.classified || 0} posts classified.`, {
              completedBatches,
              totalBatches: Number(progress.totalBatches || 0),
              classified: Number(progress.classified || 0),
              currentBatchSize: Number(progress.currentBatchSize || 0),
            }, percent);
          },
        });
        job.summary.intent = {
          eligible: intentResult.eligible,
          classified: intentResult.classified,
          skippedCached: intentResult.skippedCached,
          errorCount: intentResult.errors.length,
          stopped: intentResult.stopped === true,
        };
        if (job.stopRequested || intentResult.stopped) {
          job.status = 'stopped';
          job.stage = 'stopped';
          setViralResearchCheckpoint(job, 'stopped', 'Research stopped after the current AI intent batch.');
          job.completedAt = Date.now();
          return;
        }
      }

      job.stage = 'analyzing';
      setViralResearchCheckpoint(job, 'analyzing', 'Recomputing mature retrospective evidence.', {}, config.intent.enabled ? 92 : 75);
      const analysis = await writeStoredAnalysis({
        days: config.days,
        matureHours: 24,
        confidence: 0.90,
        onProgress: (progress) => {
          if (progress.checkpoint === 'exporting') {
            job.stage = 'exporting';
            setViralResearchCheckpoint(job, 'exporting', progress.message, {}, 97);
          } else {
            job.stage = 'analyzing';
            setViralResearchCheckpoint(job, 'analyzing', progress.message, {}, config.intent.enabled ? 92 : 75);
          }
        },
      });
      job.summary.analysis = {
        eligiblePosts: analysis.report.dataset.eligiblePosts,
        eligibleAuthors: analysis.report.dataset.eligibleAuthors,
        supportedGroups: analysis.report.supportedGroups.length,
        aiIntentLabeledPosts: analysis.report.dataset.aiIntentLabeledPosts,
      };
      job.status = 'complete';
      job.stage = 'complete';
      setViralResearchCheckpoint(job, 'complete', 'Research collection, intent enrichment, analysis, and exports are complete.', {}, 100);
      job.completedAt = Date.now();
    } catch (error) {
      job.status = 'failed';
      job.stage = 'failed';
      job.completedAt = Date.now();
      job.error = String(error?.message || error || 'Viral research failed.');
      setViralResearchCheckpoint(job, 'failed', job.error);
    } finally {
      persistWebJobs();
    }
  })();

  return formatViralResearchJob();
}

async function viralResearchView(days = 21, postLimit = 200) {
  const report = await analyzeStoredDataset({ days, matureHours: 24, confidence: 0.90 });
  const posts = report.rows
    .slice()
    .sort((left, right) => Number(right.viewsPerFollower || 0) - Number(left.viewsPerFollower || 0))
    .slice(0, postLimit);
  const { rows, ...summary } = report;
  return {
    options: {
      windows: [14, 21, 30],
      niches: getActiveContentGroups().map((group) => ({ tag: group.tag, label: group.label })),
      thresholds: Object.values(VIRAL_SWEEP_THRESHOLDS),
      runtimeTypes: [...VIRAL_RESEARCH_RUNTIME_TYPES],
    },
    job: formatViralResearchJob(),
    report: { ...summary, posts },
  };
}

function findPendingAudienceUnfollowJob(username) {
  for (const job of AUDIENCE_UNFOLLOW_JOBS.values()) {
    if (job.username === username && ['pending', 'uncertain'].includes(job.status)) return job;
  }
  return null;
}

function startAudienceUnfollowJob(username) {
  const normalized = String(username || '').replace(/^@/, '').trim().toLowerCase();
  const existing = findPendingAudienceUnfollowJob(normalized);
  if (existing) return existing;

  persistWebJobs();
  if (AUDIENCE_UNFOLLOW_JOBS.size >= 100) throw validationError('Unfollow job history limit reached; unresolved actions require inspection.');
  const job = {
    id: randomUUID(),
    username: normalized,
    status: 'pending',
    startedAt: Date.now(),
    completedAt: null,
    profile: null,
    error: null,
  };
  AUDIENCE_UNFOLLOW_JOBS.set(job.id, job);
  persistWebJobs();

  void unfollowAudienceUser(normalized)
    .then((updated) => {
      job.status = 'success';
      job.completedAt = Date.now();
      job.profile = formatAudienceProfile(updated);
    })
    .catch((error) => {
      job.status = 'uncertain';
      job.completedAt = Date.now();
      job.error = 'Unfollow result could not be confirmed; inspect live follow state.';
    })
    .finally(() => {
      persistWebJobs();
      const timer = setTimeout(() => persistWebJobs(), AUDIENCE_UNFOLLOW_JOB_TTL_MS + 1);
      timer.unref?.();
    });

  return job;
}

export const STATUS_LABELS = Object.freeze({
  triage: 'Needs a decision',
  researching: 'Research suggested',
  drafting: 'Draft in progress',
  needs_review: 'Needs review',
  approved: 'Approved',
  publishing: 'Publishing',
  published: 'Published',
  watching: 'On hold',
  ignored: 'Skipped',
  expired: 'Expired',
  failed: 'Action failed',
});

export const PIPELINE_LABELS = Object.freeze({
  triage: 'Not chosen',
  original: 'Original post',
  quote: 'Quote post',
  thread: 'Thread',
  reply: 'Reply',
  repost: 'Repost',
  research: 'Research further',
  watch: 'Pause',
  ignore: 'Skip source',
});

export const EVIDENCE_LABELS = Object.freeze({
  insufficient: 'Not enough evidence',
  preliminary: 'Early signal',
  directional: 'Promising — needs more evidence',
  repeated: 'Consistent pattern — still observational',
});

export const EXPERIMENT_DIMENSION_LABELS = Object.freeze({
  style: 'Writing style', hook_type: 'Opening / hook', media_type: 'Media type', format: 'Content format', hashtag_count: 'Canonical hashtag count', timing_bucket: 'Publishing time',
  target_class: 'Type of person/account', target_score_bucket: 'Relationship fit', target_size_bucket: 'Account size', reply_age_bucket: 'How fresh the conversation is',
  conversation_saturation_bucket: 'Recent interaction level', reply_archetype: 'Reply style', relationship_stage: 'Relationship stage',
  interaction_volume_bucket: 'Interaction volume', target_concentration_bucket: 'Target concentration', archetype_repetition_bucket: 'Reply-style repetition',
});

export const EXPERIMENT_METRIC_LABELS = Object.freeze({
  views_per_hour: 'Views per hour', replies_per_1000_views: 'Replies per 1,000 views', reposts_per_1000_views: 'Reposts per 1,000 views',
  visible_engagement_per_1000_views: 'Visible engagement per 1,000 views', profile_visits_per_1000_views: 'Profile visits per 1,000 views',
  post_attributed_follows_per_1000_views: 'Post-attributed follows per 1,000 views', associated_follows_per_1000_views: 'Associated account follows per 1,000 views',
  author_response_rate: 'People who respond', conversation_continuation_rate: 'Conversations that continue', relationship_stage_progression: 'Relationship progression',
  connected_target_conversion: 'New connected relationships', recurring_relationship_conversion: 'New recurring relationships', mutual_relationship_count: 'New mutual relationships',
  interaction_yield: 'Useful outcomes per interaction', target_diversity: 'Target diversity', class_diversity: 'Audience-class diversity', topic_diversity: 'Topic diversity',
  top_target_concentration: 'Top-target concentration',
});

export const HEALTH_STATE_COPY = Object.freeze({
  healthy: 'Normal',
  watch: 'Watch',
  constrained: 'Limited',
});

export const QUALITY_SIGNAL_LABELS = Object.freeze({
  hook: { label: 'Opening', max: 8, description: 'Whether the first line quickly gives someone a reason to keep reading.' },
  insight: { label: 'Useful insight', max: 10, description: 'Whether the post adds a concrete implication instead of repeating the source.' },
  evidence: { label: 'Support', max: 10, description: 'Whether the draft uses useful source material, data, steps, or observed results.' },
  action: { label: 'Takeaway', max: 7, description: 'Whether the reader leaves with a useful next step, decision, or question.' },
  originality: { label: 'Original angle', max: 5, description: 'Whether the wording adds something distinct from the source.' },
});

function label(map, value) {
  return map[value] || String(value || 'unknown').replaceAll('_', ' ');
}

function queueStatusLabel(queueItem) {
  if (!queueItem) return 'Unknown';
  const engagement = queueItem.lane === 'engagement';
  if (queueItem.status === 'drafting') return engagement ? (queueItem.draftId ? 'Reply draft in progress' : 'Reply not drafted') : 'Draft in progress';
  if (queueItem.status === 'needs_review') return engagement ? 'Reply needs review' : 'Needs review';
  if (queueItem.status === 'approved') {
    if (engagement) return 'Approved · ready to send';
    if (queueItem.pipeline === 'repost') return 'Approved · ready for browser-agent or manual repost';
    return 'Approved · awaiting publish';
  }
  if (queueItem.status === 'publishing') return engagement ? 'Sending now' : 'Publishing now';
  if (queueItem.status === 'published') {
    if (engagement) return 'Reply sent';
    if (queueItem.pipeline === 'repost') return 'Reposted';
    return 'Published';
  }
  if (queueItem.status === 'unresolved') return engagement ? 'Reply outcome unresolved · do not retry' : 'Publication outcome unresolved · do not retry';
  if (queueItem.status === 'failed') return engagement ? 'Send failed' : 'Publish failed';
  return label(STATUS_LABELS, queueItem.status);
}

function candidateActionView(action, queueItem) {
  const type = String(action?.action || '');
  const occurredAt = Number(action?.created_at || action?.createdAt || 0) || null;
  const outputUrl = action?.output_url || action?.outputUrl || null;
  if (type === 'quote') return { action: type, label: 'Quoted', summary: 'You quoted this source.', outputUrl, occurredAt };
  if (type === 'reply') return { action: type, label: 'Replied', summary: 'You replied to this source.', outputUrl, occurredAt };
  if (type === 'repost') return { action: type, label: 'Reposted', summary: 'You reposted this source.', outputUrl, occurredAt };
  if (queueItem?.pipeline === 'thread') return { action: type, label: 'Published thread', summary: 'You published a thread from this source.', outputUrl, occurredAt };
  return { action: type || 'direct', label: 'Published post', summary: 'You published a post from this source.', outputUrl, occurredAt };
}

function opportunityLabel(score) {
  const value = Number(score || 0);
  if (value >= 80) return 'Strong';
  if (value >= 60) return 'Worth considering';
  if (value >= 40) return 'Possible';
  return 'Low priority';
}

function nicheTagLabel(tag) {
  const audienceLabels = getAudienceNicheLabels();
  const contentLabels = getNicheLabels();
  return audienceLabels[tag] || contentLabels[tag] || tag;
}

// ---------------------------------------------------------------------------
// Shared orchestration (used by /api routes and the legacy dashboard renderer)
// ---------------------------------------------------------------------------

export function schedulerContext(now = Date.now()) {
  const recentPosts = listRecentMainFeedPublications({ limit: 20 });
  return {
    now,
    recentPosts,
    lastMainFeedPostAt: recentPosts[0]?.publishedAt ?? null,
    learnedRules: listAcceptedLearnedRules({ limit: 500 }),
  };
}

export function evaluateDraftQuality(candidate, draft, pipeline, {
  relevanceOverride = null,
  growthObjective = null,
} = {}) {
  const queueItem = getQueueItemByCandidate(candidate.key);
  const strategySelection = queueItem ? getLatestWritingStrategySelectionForQueueItem(queueItem.id) : null;
  const evidence = writerEditorialContext(candidate, queueItem).evidence;
  const username = String(queueItem?.targetUsername || candidate.username || candidate.authorUsername || candidate.author || '')
    .replace(/^@/, '')
    .trim();
  const relationship = username ? getRelationshipProfile(username) : null;
  return scoreDraft(draft, candidate, {
    pipeline,
    behavior: draft?.editor?.writerBehaviorSelected && draft?.editor?.behavior?.decision === 'ACT'
      ? draft.editor.behavior
      : queueItem?.behavior?.decision === 'ACT'
        ? queueItem.behavior
        : draft?.editor?.behavior || null,
    relationship,
    evidence,
    recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: candidate.key }),
    recentReplies: pipeline === 'reply' ? listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key }) : [],
    mediaReady: Boolean(draft?.editor?.media?.attachment?.localPath),
    mediaPublishingAvailable: true,
    relevanceOverride,
    growthObjective,
    strategyMode: strategySelection?.mode || null,
    strategySelectionId: strategySelection?.id ?? null,
    generationStrategySelectionId: draft?.editor?.generation?.strategySelectionId ?? null,
    generationStrategyMode: draft?.editor?.generation?.strategyMode ?? null,
    hasGenerationProvenance: Boolean(draft?.editor?.generation),
    strategyApproach: strategySelection?.guidance?.rationale || '',
  });
}

function writerEditorialContext(candidate, queueItem) {
  const selection = queueItem ? getLatestEditorialSelectionForQueueItem(queueItem.id) : null;
  if (selection) {
    const recommendation = getEditorialRecommendation(selection.editorialRecommendationId);
    if (!recommendation) throw validationError(`Editorial selection ${selection.id} references missing recommendation ${selection.editorialRecommendationId}.`);
    const storyEvidence = listResearchEvidence({ editorialRunId: recommendation.editorialRunId, storyKey: recommendation.storyKey });
    const linkedIds = new Set((recommendation.evidenceIds || []).map((id) => String(id)));
    return {
      recommendation,
      evidence: recommendation.decision === 'RESEARCH_MORE'
        ? storyEvidence
        : storyEvidence.filter((item) => linkedIds.has(String(item.id))),
      profileProof: recommendation.profileProof || {},
    };
  }

  const researchTopic = matchResearchTopics(candidate)[0] || null;
  return {
    recommendation: null,
    evidence: [],
    profileProof: calculateProfileProofCoverage({
      topic: researchTopic,
      semanticAnchors: researchTopic?.matchedAnchors || [],
      publishedMainFeedItems: listPublishedMainFeedContent({ limit: 30 }),
    }),
  };
}

// Shared with autonomous preparation: the UI and mission runner must build
// the *same* evidence/source-aware packet, including editorial aggregate X
// sources whose canonical draft candidate is not itself a source post.
export function buildGeneratedWriterPacket({ candidate, queueItem, draft, strategyGeneration, editorialContext }) {
  const username = String(queueItem.targetUsername || candidate.username || candidate.authorUsername || candidate.author || '').replace(/^@/, '').trim();
  const packet = buildWriterPacket({
    candidate, queueItem, draft,
    evidence: editorialContext.evidence,
    sourceCandidates: listQueueSources(queueItem.id).map(source => getCandidate(source.candidateKey)).filter(Boolean),
    profileProof: editorialContext.profileProof,
    editorialRecommendation: editorialContext.recommendation,
    relationship: username ? getRelationshipProfile(username) : null,
    recentPosts: listRecentPublishedContent({ kind: 'main', limit: 20, excludeCandidateKey: candidate.key }),
    recentReplies: listRecentPublishedContent({ kind: 'reply', limit: 20, excludeCandidateKey: candidate.key }),
    health: getAccountHealthSummary().health,
    writingStrategy: strategyGeneration.writingStrategy,
  });
  packet.editorialSnapshot = writerEditorialSnapshot(queueItem);
  return packet;
}

export async function generateDraftCandidate(current, executionContext = {}) {
  const candidate = getCandidate(current.candidateKey);
  if (!candidate) throw validationError('Draft source candidate not found.');
  const queueItem = getQueueItemByCandidate(candidate.key) || ensureCandidateWorkflow(candidate.key).queueItem;
  if (current.status === 'published' || queueItem.status === 'published' || queueItem.publishedAt || queueItem.outputTweetId) {
    throw validationError('Published text is historical record and cannot be regenerated.');
  }
  const pipeline = CONTENT_PIPELINES.has(queueItem.pipeline) ? queueItem.pipeline : 'original';
  const editorialContext = writerEditorialContext(candidate, queueItem);
  const strategyGeneration = getWritingStrategyGenerationContext(queueItem.id);
  if (pipeline !== 'reply' && (!strategyGeneration.selectionId || !strategyGeneration.mode)) {
    throw validationError('Choose and save No influence, Advice only, or Use for this draft before generating.');
  }
  const packet = buildGeneratedWriterPacket({ candidate, queueItem, draft: current,
    strategyGeneration, editorialContext });
  const promptDocumentText = await fs.readFile(path.resolve(packet.promptDocument), 'utf8');
  const output = await generateWriterOutput(packet, promptDocumentText, { skipReview: true, metadata: executionContext });
  const latestDraft = getDraft(current.id);
  const latestQueue = getQueueItem(queueItem.id);
  if (!latestDraft || latestDraft.updatedAt !== current.updatedAt || latestDraft.status !== current.status || !latestQueue || latestQueue.status !== queueItem.status || latestQueue.pipeline !== queueItem.pipeline) {
    throw Object.assign(validationError('Draft changed during generation; generated output was not saved.'), { code: 'DRAFT_CONFLICT', status: 409 });
  }
  if (output.pipeline !== pipeline) throw validationError(`AI returned ${output.pipeline}; expected ${pipeline}.`);
  const validatedStrategyGeneration = validateWritingStrategyGenerationContext(queueItem.id, strategyGeneration);
  const writerBase = current.editor?.pipeline && current.editor.pipeline !== pipeline
    ? { ...current, editor: Array.isArray(current.editor?.generationHistory) ? { generationHistory: [...current.editor.generationHistory] } : {} }
    : current;
  const generationProvenance = buildWritingStrategyGenerationProvenance(validatedStrategyGeneration, {
    writerAiExecution: output.execution || null,
    writerExecutionSource: 'writer_runtime',
  });
  const next = applyWriterOutput(writerBase, output, { generationProvenance, writerPacket: packet });
  let analysis;
  let saved = runStoreTransaction(() => {
    requireWriterSourceSnapshot(packet);
    const beforeSave = getDraft(current.id);
    const queue = getQueueItem(queueItem.id);
    if (beforeSave?.updatedAt !== current.updatedAt || queue?.status !== queueItem.status || queue?.pipeline !== pipeline) {
      throw Object.assign(validationError('Draft or queue changed during generation.'), { code: 'DRAFT_CONFLICT', status: 409 });
    }
    if (queue.status !== 'drafting') routeCandidate(candidate.key, pipeline, { actor: 'agent' });
    saveQueueItem({ ...getQueueItem(queueItem.id), behavior: next.editor.behavior });
    analysis = evaluateDraftQuality(candidate, next, pipeline, { relevanceOverride: queueItem.relevance?.humanOverride || null });
    return saveDraft({ ...next, gates: analysis.gates, qualityScore: analysis.score, status: 'draft' }, { expectedUpdatedAt: getDraft(current.id).updatedAt });
  });
  // The server executes the independent review; browser/API input cannot
  // mint its attestation. A failed review leaves the draft editable.
  const reviewed = await independentlyReviewAndSaveDraft(saved, packet, output);
  saved = reviewed.draft;
  analysis = evaluateDraftQuality(candidate, saved, pipeline, {
    relevanceOverride: queueItem.relevance?.humanOverride || null,
  });
  saved = saveDraft({ ...saved, gates: analysis.gates, qualityScore: analysis.score });
  if (output.decision === 'POST') runStoreTransaction(() => recordServerWriterGeneration(saved, { execution: output.execution, ...executionContext, packet }));
  return { saved, queueItem: getQueueItemByCandidate(candidate.key), output, analysis };
}

function editorialObjective(value = null) {
  const objective = String(value || getNicheProfile().profile.defaultObjective || 'qualified_growth');
  if (!EDITORIAL_OBJECTIVES.includes(objective)) throw validationError(`Unsupported editorial objective: ${objective}.`);
  return objective;
}

function sourceFreshnessView() {
  return SOURCE_SNAPSHOT_KINDS.map((kind) => {
    const snapshot = getDiscoverSnapshot(kind);
    return {
      kind,
      fetchedAt: snapshot.fetchedAt,
      lastRefreshAttemptAt: snapshot.lastRefreshAttemptAt,
      error: snapshot.error,
      legacyFallback: snapshot.legacyFallback,
      candidateCount: snapshot.candidates.length,
    };
  });
}

function editorialEvidenceRows(recommendation) {
  const storyEvidence = listResearchEvidence({ editorialRunId: recommendation.editorialRunId, storyKey: recommendation.storyKey });
  if (recommendation.decision === 'RESEARCH_MORE') return storyEvidence;
  const referenced = new Set((recommendation.evidenceIds || []).map((id) => String(id)));
  return storyEvidence.filter((item) => referenced.has(String(item.id)));
}

function formatEditorialEvidence(item) {
  return {
    id: String(item.id),
    claim: item.claim,
    claimType: item.claimType,
    status: item.status,
    sourceKind: item.sourceKind,
    sourceFamily: item.sourceFamily,
    requestedUrl: item.requestedUrl,
    resolvedUrl: item.resolvedUrl,
    title: item.title,
    summary: item.summary,
    observedAt: item.observedAt,
  };
}

function formatEditorialRecommendationView(recommendation) {
  const evidence = editorialEvidenceRows(recommendation);
  const statusCounts = {};
  for (const item of evidence) statusCounts[item.status] = (statusCounts[item.status] || 0) + 1;
  const selection = getEditorialSelectionByRecommendation(recommendation.id);
  const queueItem = selection ? getQueueItem(selection.queueItemId) : null;
  return {
    id: recommendation.id,
    rank: recommendation.rank,
    decision: recommendation.decision,
    pipeline: recommendation.pipeline,
    objective: recommendation.objective,
    title: recommendation.title,
    thesis: recommendation.thesis,
    whyNow: recommendation.whyNow,
    whyThisFormat: recommendation.whyThisFormat,
    desiredReaderOutcome: recommendation.desiredReaderOutcome,
    behavior: recommendation.behavior || null,
    candidateKeys: recommendation.candidateKeys,
    targetCandidateKey: recommendation.targetCandidateKey,
    potentials: recommendation.potentials || {},
    authority: recommendation.authority || {},
    profileProof: recommendation.profileProof || {},
    evidenceIds: (recommendation.evidenceIds || []).map(String),
    evidence: evidence.map(formatEditorialEvidence),
    evidenceState: {
      count: evidence.length,
      statuses: statusCounts,
      sourceFamilies: [...new Set(evidence.map((item) => item.sourceFamily).filter(Boolean))],
    },
    algorithmEvidence: recommendation.algorithmEvidence || [],
    learnedContext: recommendation.learnedContext || {},
    aiExecution: recommendation.aiExecution || {},
    risks: recommendation.risks || [],
    alternatives: recommendation.alternatives || [],
    researchQuestions: recommendation.researchQuestions || [],
    status: recommendation.status,
    selectedAt: recommendation.selectedAt,
    dismissedAt: recommendation.dismissedAt,
    createdAt: recommendation.createdAt,
    sources: (recommendation.candidateKeys || []).map((key) => getCandidate(key)).filter(Boolean).map((candidate) => ({
      key: candidate.key,
      source: candidate.source,
      title: candidate.title || '',
      text: candidate.text || '',
      url: candidate.url || '',
    })),
    selection: selection ? {
      id: selection.id,
      queueItemId: selection.queueItemId,
      selectedPipeline: selection.selectedPipeline,
      selectedAt: selection.selectedAt,
      candidateKey: queueItem?.candidateKey || null,
      draftId: queueItem?.draftId ?? null,
      queueStatus: queueItem?.status || null,
    } : null,
  };
}

function editorialPlanView(objective) {
  const selectedObjective = editorialObjective(objective);
  const plan = getLatestEditorialPlan(selectedObjective);
  const recommendations = plan ? plan.recommendations.map(formatEditorialRecommendationView) : [];
  return {
    objective: selectedObjective,
    hasPlan: Boolean(plan),
    run: plan ? {
      id: plan.run.id,
      status: plan.run.status,
      createdAt: plan.run.createdAt,
      completedAt: plan.run.completedAt,
      sourceSnapshot: plan.run.sourceSnapshot || {},
      aiExecution: plan.run.aiExecution || {},
    } : null,
    sourceFreshness: sourceFreshnessView(),
    recommendations,
    noStrongAction: Boolean(plan && recommendations.length === 0),
    noStrongActionReason: plan?.run?.context?.noStrongCurrentActionReason || '',
  };
}

export function requireEngagementSendAllowed() {
  const summary = getAccountHealthSummary();
  if (summary.health.state !== 'constrained') return summary;
  const reason = summary.health.reasons.find((item) => item.level === 'constrained');
  throw validationError(`Engagement send blocked by supported observed constraint: ${reason?.message || 'account health constrained'}`);
}

// ---------------------------------------------------------------------------
// Payload formatting helpers
// ---------------------------------------------------------------------------

function formatCandidate(candidate, { includeQueue = true, sourceKind = null, editorialRecommendation = null, objective = null } = {}) {
  const metrics = candidate.metrics || {};
  const niche = candidate.niche || {};
  const sourceShape = candidate.source === 'x' ? extractViralStyleFeatures({
    text: candidate.text || '', mediaType: metrics.mediaType,
  }) : null;
  // Prefer a matched source-snapshot numerator/denominator. A stale candidate
  // metric must not be mislabelled with a newer feed-observation timestamp.
  const sourceMomentum = sourceKind ? getSourceMomentum(candidate.key, sourceKind) : null;
  const rateMetrics = sourceMomentum?.current ? sourceMomentum.current.metrics : metrics;
  const observedViews = Number(rateMetrics.views);
  const observedBookmarks = Number(rateMetrics.bookmarks);
  const bookmarksPerThousandViews = rateMetrics.views != null && rateMetrics.bookmarks != null
    && Number.isFinite(observedViews) && observedViews > 0 && Number.isFinite(observedBookmarks) && observedBookmarks >= 0
    ? Math.round(observedBookmarks / observedViews * 10_000) / 10 : null;
  let queueItem = includeQueue ? getQueueItemByCandidate(candidate.key) : null;
  if (includeQueue && candidate.saved && queueItem && !queueItem.recommendedPipeline) {
    queueItem = refreshQueueRecommendation(candidate.key).queueItem;
  }
  const workflow = includeQueue && queueItem ? inspectWorkflow(candidate.key) : null;
  const growthFit = assessStrategicRelevance(candidate, {
    objective,
    humanOverride: queueItem?.relevance?.humanOverride || null,
  });
  const draft = workflow?.draft || (includeQueue && queueItem?.draftId ? getDraft(queueItem.draftId) : null);
  const actions = includeQueue ? listCandidateActions(candidate.key) : [];
  const actionViews = actions.map((action) => candidateActionView(action, queueItem));
  const publishedWithoutAction = includeQueue && queueItem && (queueItem.status === 'published' || queueItem.publishedAt || queueItem.outputTweetId)
    ? candidateActionView({
        action: queueItem.pipeline === 'quote' ? 'quote' : queueItem.pipeline === 'reply' ? 'reply' : queueItem.pipeline === 'repost' ? 'repost' : 'direct',
        outputUrl: queueItem.outputUrl || null,
        createdAt: queueItem.publishedAt || null,
      }, queueItem)
    : null;
  const completion = actionViews[0] || publishedWithoutAction;
  return {
    key: candidate.key,
    title: candidate.title || candidate.text?.slice(0, 80) || 'Untitled',
    text: candidate.text || '',
    displayText: candidate.source === 'hn' && candidate.text === candidate.title ? '' : candidate.text,
    url: candidate.url || '',
    source: candidate.source || 'unknown',
    timestamp: candidate.timestamp || null,
    score: candidate.score || 0,
    saved: Boolean(candidate.saved),
    sourceStyle: sourceShape ? {
      hookLabels: sourceShape.hookLabels,
      styleLabels: sourceShape.styleLabels,
      bookmarksPerThousandViews,
      mediaType: ['image', 'video', 'mixed'].includes(metrics.mediaType) ? metrics.mediaType : null,
      classifierVersion: VIRAL_STYLE_CLASSIFIER_VERSION,
      observation: sourceMomentum?.current?.observedAt ? {
        source: sourceKind, observedAt: sourceMomentum.current.observedAt,
      } : metrics.mediaObservedAt ? { source: 'candidate_media_observation', observedAt: metrics.mediaObservedAt } : null,
    } : null,
    sourceKinds: getCandidateSourceKinds(candidate.key),
    metrics: candidate.source === 'github'
      ? metrics.starsToday != null && metrics.rank != null
        ? {
            stars: metrics.stars,
            starsToday: metrics.starsToday,
            forks: metrics.forks,
            language: metrics.language,
            rank: metrics.rank,
            kind: 'github',
          }
        : { stars: metrics.stars, starsPerDay: metrics.starsPerDay, kind: 'github_legacy' }
      : candidate.source === 'hn'
        ? metrics.rank != null
          ? { points: metrics.points, comments: metrics.comments, by: metrics.by, rank: metrics.rank, hnUrl: metrics.hnUrl, kind: 'hn' }
          : { points: metrics.points, comments: metrics.comments, kind: 'hn_legacy' }
        : { views: metrics.views, likes: metrics.likes, retweets: metrics.retweets, replies: metrics.replies,
          ...(metrics.bookmarks != null ? { bookmarks: metrics.bookmarks } : {}), kind: 'x' },
    niche: {
      tags: (niche.tags || []).map((tag) => ({ tag, label: getNicheLabels()[tag] || tag })),
      matches: niche.matches || [],
      score: niche.score ?? null,
      status: niche.status || 'unclassified',
      profileRevision: niche.profileRevision ?? null,
      classifierVersion: niche.classifierVersion ?? null,
      classifiedAt: niche.classifiedAt ?? null,
    },
    growthFit,
    viral: candidate.viral
      ? {
          tier: candidate.viral.tier,
          label: candidate.viral.tier === 'breakout' ? 'Breaking out' : candidate.viral.tier === 'viral' ? 'Widely discussed' : 'Picking up',
          ageHours: candidate.viral.ageHours,
          viewsPerHour: Math.round(candidate.viral.viewsPerHour || 0),
          engagementsPerHour: candidate.viral.engagementsPerHour,
          score: candidate.viral.score,
        }
      : null,
    sourceMomentum: sourceMomentum?.current ? {
      snapshotKind: sourceMomentum.snapshotKind,
      current: sourceMomentum.current,
      previous: sourceMomentum.previous,
      intervalMs: sourceMomentum.intervalMs,
      intervalHours: sourceMomentum.intervalHours,
      deltas: sourceMomentum.deltas,
      reason: sourceMomentum.reason,
    } : null,
    editorialPlan: editorialRecommendation ? {
      recommendationId: editorialRecommendation.id,
      rank: editorialRecommendation.rank,
      decision: editorialRecommendation.decision,
      pipeline: editorialRecommendation.pipeline,
      status: editorialRecommendation.status,
      title: editorialRecommendation.title,
      behavior: editorialRecommendation.behavior || null,
    } : null,
    queue: queueItem
      ? {
          id: queueItem.id,
          pipeline: queueItem.pipeline,
          pipelineLabel: label(PIPELINE_LABELS, queueItem.pipeline),
          status: queueItem.status,
          statusLabel: queueStatusLabel(queueItem),
          recommendedPipeline: queueItem.recommendedPipeline || null,
          recommendedPipelineLabel: queueItem.recommendedPipeline ? label(PIPELINE_LABELS, queueItem.recommendedPipeline) : null,
          routingReason: queueItem.routingReason || '',
          behavior: queueItem.behavior || null,
          personaModelVersion: queueItem.behavior?.personaModelVersion || draft?.editor?.personaModelVersion || '',
          routingDecision: queueItem.routingDecision || {},
          draftId: queueItem.draftId ?? null,
          draftQualityScore: draft?.qualityScore ?? null,
          potentials: {
            reach: Math.round(workflow?.scores?.reachPotential ?? queueItem.reachPotential ?? 0),
            follow: Math.round(workflow?.scores?.followPotential ?? queueItem.followPotential ?? 0),
            conversation: Math.round(workflow?.scores?.conversationPotential ?? queueItem.conversationPotential ?? 0),
            relationship: Math.round(workflow?.scores?.relationshipPotential ?? queueItem.relationshipPotential ?? 0),
          },
        }
      : null,
    completion,
    actions: actionViews,
  };
}

function formatGates(gates = {}) {
  const failures = gates.failures || [];
  return {
    passed: gates.passed === true,
    approvalFailures: failures,
    warnings: gates.warnings || [],
  };
}

function formatDraft(draft, { analysis = null } = {}) {
  if (!draft) return null;
  const currentGates = analysis?.gates || draft.gates || {};
  const attachment = draft.editor?.media?.attachment;
  const editor = attachment
    ? {
        ...(draft.editor || {}),
        media: {
          ...(draft.editor?.media || {}),
          attachment: {
            fileName: attachment.fileName || '',
            mimeType: attachment.mimeType || '',
            size: Number(attachment.size || 0),
            attachedAt: Number(attachment.attachedAt || 0),
            provenance: attachment.provenance || '',
          },
        },
      }
    : (draft.editor || {});
  const payload = {
    id: draft.id,
    candidateKey: draft.candidateKey,
    updatedAt: draft.updatedAt,
    hook: draft.hook || '',
    insight: draft.insight || '',
    evidence: draft.evidence || '',
    action: draft.action || '',
    body: draft.body || '',
    threadParts: draft.threadParts || [],
    editor,
    behavior: editor?.behavior || null,
    personaModelVersion: editor?.personaModelVersion || editor?.behavior?.personaModelVersion || '',
    gates: currentGates,
    gatesView: formatGates(currentGates),
    growthPackaging: analysis?.growthPackaging || null,
    qualityScore: analysis?.score ?? draft.qualityScore ?? 0,
    status: draft.status,
    scheduledAt: draft.scheduledAt || null,
    publishedTweetId: draft.publishedTweetId || null,
    publishedAt: draft.publishedAt || null,
  };
  if (analysis) {
    payload.liveAnalysis = {
      score: analysis.score,
      gates: analysis.gates,
      gatesView: formatGates(analysis.gates),
      breakdown: analysis.breakdown || {},
      weightedLength: analysis.weightedLength ?? null,
      growthPackaging: analysis.growthPackaging || null,
    };
  }
  return payload;
}

function formatQueueItem(queueItem) {
  if (!queueItem) return null;
  const snapshot = inspectWorkflow(queueItem.candidateKey);
  const draft = queueItem.draftId ? getDraft(queueItem.draftId) : null;
  const candidate = snapshot.candidate;
  return {
    id: queueItem.id,
    candidateKey: queueItem.candidateKey,
    title: candidate?.title || queueItem.candidateKey,
    text: candidate?.text || '',
    url: candidate?.url || '',
    source: candidate?.source || '',
    pipeline: queueItem.pipeline,
    pipelineLabel: label(PIPELINE_LABELS, queueItem.pipeline),
    status: queueItem.status,
    statusLabel: queueStatusLabel(queueItem),
    lane: queueItem.lane,
    reviewRevision: queueItem.pipeline === 'repost' ? getQueueReviewRevision(queueItem, null, candidate) : null,
    targetUsername: queueItem.targetUsername || null,
    behavior: queueItem.behavior || null,
    personaModelVersion: queueItem.behavior?.personaModelVersion || draft?.editor?.personaModelVersion || '',
    draftId: queueItem.draftId ?? null,
    draft: formatDraft(draft, {
      analysis: draft
        && queueItem.status !== 'published'
        && !queueItem.publishedAt
        && !queueItem.outputTweetId
        && CONTENT_PIPELINES.has(queueItem.pipeline)
        ? evaluateDraftQuality(candidate, draft, queueItem.pipeline, {
            relevanceOverride: queueItem.relevance?.humanOverride || null,
          })
        : null,
    }),
    recommendedPipeline: queueItem.recommendedPipeline || null,
    recommendedPipelineLabel: queueItem.recommendedPipeline ? label(PIPELINE_LABELS, queueItem.recommendedPipeline) : null,
    routingReason: queueItem.routingReason || '',
    routingDecision: queueItem.routingDecision || {},
    expiresAt: queueItem.expiresAt || null,
    scheduledAt: queueItem.scheduledAt || null,
    scheduleUrgency: queueItem.scheduleUrgency || 'evergreen',
    scheduleSource: queueItem.scheduleSource || '',
    humanApprovedAt: queueItem.humanApprovedAt || null,
    approvedText: queueItem.approvedText || null,
    publishStartedAt: queueItem.publishStartedAt || null,
    publishedAt: queueItem.publishedAt || null,
    publishedTweetId: queueItem.publishedTweetId || queueItem.outputTweetId || null,
    outputUrl: queueItem.outputUrl || null,
    publishError: queueItem.publishError || null,
    growthFit: snapshot.growthFit,
    potentials: {
      reach: Math.round(queueItem.reachPotential || 0),
      follow: Math.round(queueItem.followPotential || 0),
      conversation: Math.round(queueItem.conversationPotential || 0),
      relationship: Math.round(queueItem.relationshipPotential || 0),
    },
  };
}

function draftEditorPayload(draftId) {
  const draft = getDraft(Number(draftId));
  if (!draft) return null;
  const candidate = getCandidate(draft.candidateKey);
  if (!candidate) return null;
  const queueItem = getQueueItemByCandidate(candidate.key);
  const pipeline = CONTENT_PIPELINES.has(queueItem?.pipeline) ? queueItem.pipeline : 'original';
  const growthFit = assessStrategicRelevance(candidate, { humanOverride: queueItem?.relevance?.humanOverride || null });
  const analysis = evaluateDraftQuality(candidate, draft, pipeline, {
    relevanceOverride: queueItem?.relevance?.humanOverride || null,
  });
  const engagementReply = queueItem?.lane === 'engagement' && pipeline === 'reply';
  const health = getAccountHealthSummary();
  const engagementConstrained = engagementReply && health.health.state === 'constrained';
  const gatesPassed = analysis.gates?.passed === true;
  const readOnly = draft.status === 'published' || ['publishing', 'published', 'unresolved'].includes(queueItem?.status) || Boolean(queueItem?.publishedAt || queueItem?.outputTweetId);
  const reviewRevision = readOnly ? null : getQueueReviewRevision(queueItem, draft, candidate);
  const isApprovedReply = engagementReply && queueItem?.status === 'approved' && Boolean(queueItem.humanApprovedAt);
  const hasApprovedReply = isApprovedReply && hasCurrentHumanReplyApproval(queueItem, draft);
  const backgroundPublication = MAIN_FEED_PIPELINES.has(queueItem?.pipeline)
    ? !AUTO_POST
      ? 'off'
      : getXApiMainFeedCapability({
        pipeline: queueItem.pipeline, threadParts: draft.threadParts, media: draft.editor?.media, candidate,
      }).supported ? 'configured' : 'unavailable'
    : null;
  let schedule = null;
  if (queueItem?.status === 'approved' && ['main', 'main_feed'].includes(queueItem.lane) && SCHEDULABLE_MAIN_FEED_PIPELINES.has(queueItem.pipeline)) {
    const item = getMainFeedScheduleItem(queueItem.candidateKey);
    if (item) {
      const context = schedulerContext();
      const scheduleDecision = recommendMainFeedSchedule(item, context);
      schedule = {
        recommendedAt: scheduleDecision.recommendedAt ?? null,
        eligible: Boolean(scheduleDecision.eligible),
        reason: scheduleDecision.reason || '',
        blockers: scheduleDecision.blockers || [],
        warnings: scheduleDecision.warnings || [],
        conflicts: scheduleDecision.conflicts || [],
        priority: scheduleDecision.priority ?? null,
        manualOnly: queueItem.pipeline === 'repost',
        scheduledAt: queueItem.scheduledAt || null,
        expiresAt: queueItem.expiresAt || null,
        scheduleUrgency: queueItem.scheduleUrgency || 'evergreen',
        scheduleSource: queueItem.scheduleSource || '',
        automation: AUTO_POST,
      };
    }
  }
  const username = String(queueItem?.engagementTargetUsername || candidate.username || candidate.authorUsername || candidate.author || '').replace(/^@/, '').trim();
  const relationship = engagementReply && username ? getRelationshipProfile(username) : null;
  return {
    mode: engagementReply ? 'conversation' : 'create',
    draft: formatDraft(draft, { analysis: readOnly ? null : analysis }),
    candidate: {
      key: candidate.key,
      title: candidate.title,
      text: candidate.text,
      url: candidate.url,
      source: candidate.source,
    },
    pipeline,
    pipelineLabel: label(PIPELINE_LABELS, pipeline),
    reviewRevision,
    backgroundPublication,
    queueItem: formatQueueItem(queueItem),
    growthFit,
    analysis: {
      score: analysis.score,
      gates: analysis.gates,
      gatesView: formatGates(analysis.gates),
      breakdown: analysis.breakdown || {},
      growthPackaging: analysis.growthPackaging || null,
    },
    flags: {
      engagementReply,
      engagementConstrained,
      readOnly,
      canReview: !readOnly && CONTENT_PIPELINES.has(pipeline)
        && (['drafting', 'needs_review'].includes(queueItem?.status) || isApprovedReply && !hasApprovedReply),
      canApprove: Boolean(reviewRevision) && MAIN_FEED_PIPELINES.has(pipeline) && analysis.score >= 40 && gatesPassed && analysis.growthPackaging?.ready === true,
      canApproveReply: Boolean(reviewRevision) && engagementReply && !engagementConstrained && analysis.score >= 40 && gatesPassed && analysis.growthPackaging?.ready === true,
      approvedReplyReadyForBrowser: hasApprovedReply && !engagementConstrained,
      replyApprovalNeedsReview: isApprovedReply && !hasApprovedReply,
      approvedMainFeed: !engagementReply && queueItem?.status === 'approved' && Boolean(queueItem.humanApprovedAt),
    },
    relationship: relationship
      ? {
          username: relationship.username,
          stage: relationship.relationshipStage,
          targetScore: Math.round(relationship.targetScore || 0),
          classes: relationship.classes || [],
          theirRepliesToUs: relationship.theirRepliesToUs || 0,
          meaningfulInteractions: relationship.meaningfulInteractions || 0,
        }
      : null,
    schedule,
  };
}

function formatConversationDetail(key) {
  const queueItem = getQueueItemByCandidate(key);
  if (!queueItem || queueItem.lane !== 'engagement') return null;
  const candidate = getCandidate(queueItem.candidateKey);
  const draft = getDraftByCandidate(key);
  const profile = queueItem.targetUsername ? getRelationshipProfile(queueItem.targetUsername) : null;
  const score = queueItem.engagement || {};
  const health = getAccountHealthSummary();
  const constrained = health.health.state === 'constrained';
  const payload = draftEditorPayload(draft?.id);
  return {
    key,
    targetUsername: queueItem.targetUsername || profile?.username || 'unknown',
    engagementKind: queueItem.engagementKind || 'initial_reply',
    engagementKindLabel: queueItem.engagementKind === 'initial_reply' ? 'New conversation' : 'Continue conversation',
    status: queueItem.status,
    statusLabel: queueStatusLabel(queueItem),
    priority: queueItem.priority,
    priorityLabel: opportunityLabel(queueItem.priority),
    contribution: queueItem.contributionSummary || score.contribution?.summary || '',
    replyArchetype: queueItem.replyArchetype || score.contribution?.archetype || '',
    expiresAt: queueItem.expiresAt || null,
    freshness: score.freshness || null,
    rejectionReasons: score.rejectionReasons || [],
    expiry: score.expiry || {},
    softPressure: score.explanation?.softPressure || null,
    saturationSummary: score.explanation?.saturationSummary || null,
    repetitionSummary: score.explanation?.repetitionSummary || null,
    learnedAdjustment: score.learnedAdjustment || score.explanation?.learning || null,
    components: score.components || {},
    candidate: candidate
      ? { key: candidate.key, title: candidate.title, text: candidate.text, url: candidate.url }
      : null,
    relationship: profile
      ? {
          username: profile.username,
          displayName: profile.displayName,
          stage: profile.relationshipStage,
          targetScore: Math.round(profile.targetScore || 0),
          targetScoreLabel: opportunityLabel(profile.targetScore),
          classes: profile.classes || [],
          theirRepliesToUs: profile.theirRepliesToUs || 0,
          meaningfulInteractions: profile.meaningfulInteractions || 0,
        }
      : null,
    editor: payload,
    health: {
      state: health.health.state,
      constrained,
    },
    autonomousDecision: queueItem.targetTweetId ? getAutonomousReplyDecisionForTarget(queueItem.targetTweetId) : null,
    flags: {
      canReview: Boolean(payload?.flags?.canReview) || Boolean(draft) && queueItem.status === 'failed',
      canApproveReply: Boolean(payload?.flags?.canApproveReply),
      approved: Boolean(payload?.flags?.approvedReplyReadyForBrowser),
    },
  };
}

function formatMeasurementSeries(series, { latestOnly = false } = {}) {
  return series.map(({ queueItem, candidate, measurements }) => {
    if (latestOnly) {
      const latest = measurements.at(-1) || null;
      if (!latest) return null;
      const windowLabel = Number(latest.windowMinutes) === 1440 ? '24h' : Number(latest.windowMinutes) === 360 ? '6h' : Number(latest.windowMinutes) === 60 ? '1h' : `${latest.windowMinutes}m`;
      return {
        title: candidate?.title || queueItem.candidateKey,
        pipeline: queueItem.pipeline,
        publishedAt: queueItem.publishedAt || null,
        outputUrl: queueItem.outputUrl || null,
        windowLabel,
        latest,
      };
    }
    return {
      title: candidate?.title || queueItem.candidateKey,
      pipeline: queueItem.pipeline,
      publishedAt: queueItem.publishedAt || null,
      outputUrl: queueItem.outputUrl || null,
      measurements,
    };
  }).filter(Boolean);
}

function formatAudienceProfile(profile) {
  const signals = profile.fitBucket === 'outside_niche'
    ? (profile.exclusionMatches?.length
      ? { kind: 'exclusion', terms: profile.exclusionMatches.slice(0, 4) }
      : profile.deprioritizationMatches?.length
        ? { kind: 'deprioritized', terms: profile.deprioritizationMatches.slice(0, 4) }
        : { kind: 'none', terms: [] })
    : profile.fitBucket === 'uncertain'
      ? (profile.deprioritizationMatches?.length
        ? { kind: 'deprioritized', terms: profile.deprioritizationMatches.slice(0, 4) }
        : { kind: 'none', terms: [] })
      : { kind: 'niche', terms: (profile.nicheTags || []).map(nicheTagLabel) };
  return {
    username: profile.username,
    displayName: profile.displayName || profile.username,
    bio: profile.bio || '',
    followsYou: Boolean(profile.followsYou),
    youFollow: Boolean(profile.youFollow),
    fitBucket: profile.fitBucket || 'uncertain',
    relevanceScore: profile.relevanceScore || 0,
    nicheTags: (profile.nicheTags || []).map(nicheTagLabel),
    matchedKeywords: profile.matchedKeywords || [],
    exclusionMatches: profile.exclusionMatches || [],
    deprioritizationMatches: profile.deprioritizationMatches || [],
    signals,
    lastSeenAt: profile.lastSeenAt || null,
    firstSeenAt: profile.firstSeenAt || null,
  };
}

function formatExperimentSummary(summary) {
  if (!summary) return null;
  return {
    primaryMetric: summary.primaryMetric,
    primaryMetricLabel: label(EXPERIMENT_METRIC_LABELS, summary.primaryMetric),
    primaryMetricValues: summary.primaryMetricValues || {},
    completedByVariant: summary.completedByVariant || {},
    cohorts: summary.cohorts || {},
    evidence: summary.evidence ? { ...summary.evidence, label: label(EVIDENCE_LABELS, summary.evidence.state) } : null,
  };
}

function formatExperiment(experiment, { queueItems = [] } = {}) {
  const result = getExperimentSummary(experiment.id);
  const network = EXPERIMENT_DIMENSIONS.network.includes(experiment.dimension);
  const summaries = network
    ? [{ label: 'Conversation outcomes', summary: result.summary }]
    : Object.entries(result.byWindow || {}).map(([window, summary]) => ({ label: `${window}m window`, summary }));
  const assignedItems = listExperimentAssignments(experiment.id);
  const assignable = experiment.status === 'active'
    ? queueItems.filter((item) => {
        if (item.experimentVariantId != null || !['triage', 'researching', 'watching', 'drafting'].includes(item.status)) return false;
        return network ? item.lane === 'engagement' : ['main', 'main_feed'].includes(item.lane);
      })
    : [];
  return {
    id: experiment.id,
    name: experiment.name,
    hypothesis: experiment.hypothesis,
    dimension: experiment.dimension,
    dimensionLabel: label(EXPERIMENT_DIMENSION_LABELS, experiment.dimension),
    primaryMetric: experiment.primaryMetric,
    primaryMetricLabel: label(EXPERIMENT_METRIC_LABELS, experiment.primaryMetric),
    secondaryMetrics: experiment.secondaryMetrics || [],
    population: experiment.population || {},
    minimumCompletedPerVariant: experiment.minimumCompletedPerVariant,
    status: experiment.status,
    isNetwork: network,
    variants: (experiment.variants || []).map((variant) => variant.label),
    summaries: summaries.map(({ label: summaryLabel, summary }) => ({ label: summaryLabel, summary: formatExperimentSummary(summary) })),
    assignments: assignedItems.map(({ queueItem, variantLabel }) => ({
      candidateKey: queueItem.candidateKey,
      variantLabel,
      lane: queueItem.lane,
      pipeline: queueItem.pipeline,
      status: queueItem.status,
      statusLabel: queueStatusLabel(queueItem),
      assignedAt: queueItem.experimentAssignedAt || null,
    })),
    assignableItems: assignable.map((item) => {
      const candidate = getCandidate(item.candidateKey);
      const itemLabel = network && item.targetUsername ? `@${item.targetUsername}` : (candidate?.title || item.candidateKey);
      return { key: item.candidateKey, label: itemLabel, status: item.status, statusLabel: queueStatusLabel(item) };
    }),
  };
}

function formatLearnedRule(rule) {
  const adjustment = rule.adjustment || {};
  const evidence = rule.evidence || {};
  const review = rule.review || {};
  const comparison = rule.comparison || {};
  return {
    id: rule.id,
    ruleId: rule.ruleId,
    status: rule.status,
    statusLabel: rule.status === 'accepted' ? 'Accepted change' : rule.status === 'retired' ? 'Past learning' : 'Suggested change',
    scope: rule.scope,
    key: rule.key,
    finding: rule.finding || '',
    recommendation: rule.recommendation || '',
    primaryMetric: rule.primaryMetric || null,
    primaryMetricLabel: rule.primaryMetric ? label(EXPERIMENT_METRIC_LABELS, rule.primaryMetric) : null,
    evidence: {
      ...evidence,
      label: label(EVIDENCE_LABELS, evidence.state || 'insufficient'),
    },
    comparison,
    adjustment,
    match: rule.match || {},
    mechanismTags: rule.mechanismTags || [],
    acceptance: rule.acceptance || null,
    review,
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

function aiProfileInput(payload = {}) {
  const input = {};
  for (const key of ['name', 'runtime', 'providerKind', 'baseUrl', 'protocol', 'model', 'reasoning', 'runtimeProfile', 'settings', 'enabled']) {
    if (payload[key] !== undefined) input[key] = payload[key];
  }
  return input;
}

async function formatAiProfile(profile) {
  if (!profile) return null;
  const secret = await getAiSecretStatus(profile.secretRef || '');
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
    secret: { source: secret.source, hasSecret: secret.hasSecret },
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

async function formatAiRole(role) {
  const binding = getAiRoleBinding(role);
  const resolved = resolveAiProfileForRole(role);
  return {
    role,
    activity: role === 'continuous_scan' ? 'not_active' : (resolved.profile ? 'configured' : 'unconfigured'),
    primaryProfileId: binding?.primaryProfileId ?? null,
    fallbackProfileId: binding?.fallbackProfileId ?? null,
    primaryProfile: binding?.primaryProfile ? await formatAiProfile(binding.primaryProfile) : null,
    fallbackProfile: binding?.fallbackProfile ? await formatAiProfile(binding.fallbackProfile) : null,
    resolvedProfile: resolved.profile ? await formatAiProfile(resolved.profile) : null,
    resolutionSource: resolved.source,
  };
}

async function aiSettingsView() {
  const profiles = await Promise.all(listAiProfiles({ limit: 500 }).map(formatAiProfile));
  const runtimeSettings = getAiRuntimeSettings();
  return {
    profiles,
    defaultProfileId: runtimeSettings.defaultProfileId,
    defaultProfile: runtimeSettings.defaultProfile ? await formatAiProfile(runtimeSettings.defaultProfile) : null,
    roles: await Promise.all(AI_ROLES.map(formatAiRole)),
  };
}

function requireAiProfile(id) {
  const profile = getAiProfile(Number(id));
  if (!profile) throw validationError(`AI profile not found: ${id}`);
  return profile;
}

function assertAssignableAiProfile(profile, { confirmUnknownCapability = false } = {}) {
  if (!profile.enabled) throw validationError(`AI profile is disabled: ${profile.id}`);
  const capability = aiProfileCapability(profile);
  if (capability === 'unsupported') throw validationError(`${profile.name} does not support the structured-output path required by AI roles.`);
  if (capability === 'unknown' && confirmUnknownCapability !== true) {
    throw validationError(`${profile.name} has unknown structured-output capability. Confirm the advanced assignment explicitly.`);
  }
  return profile;
}

async function cleanupUnreferencedAiSecret(secretRef) {
  if (!String(secretRef || '').startsWith('file:')) return;
  if (countAiProfilesUsingSecretRef(secretRef) > 0) return;
  await removeAiSecret(secretRef);
}

async function createAiProfileFromPayload(payload) {
  const input = aiProfileInput(payload);
  const apiKey = String(payload.apiKey || '').trim();
  const secretEnv = String(payload.secretEnv || '').trim();
  if (apiKey && secretEnv) throw validationError('Choose either a local API key or an environment-variable secret, not both.');
  if (input.runtime !== 'direct_api' && (apiKey || secretEnv)) {
    throw validationError('Runtime-managed profiles use runtime-managed credentials, not product API keys.');
  }

  let createdSecretRef = '';
  if (apiKey) {
    const secret = await setAiSecret(null, apiKey);
    input.secretRef = secret.secretRef;
    createdSecretRef = secret.secretRef;
  } else if (secretEnv) {
    input.secretRef = `env:${secretEnv}`;
  }

  try {
    return createAiProfile(input);
  } catch (error) {
    if (createdSecretRef) await cleanupUnreferencedAiSecret(createdSecretRef).catch(() => {});
    throw error;
  }
}

async function updateAiProfileFromPayload(id, payload) {
  const current = requireAiProfile(id);
  const input = aiProfileInput(payload);
  const nextRuntime = String(input.runtime ?? current.runtime);
  const apiKey = String(payload.apiKey || '').trim();
  const secretEnv = String(payload.secretEnv || '').trim();
  if (apiKey && secretEnv) throw validationError('Choose either a local API key or an environment-variable secret, not both.');
  if (nextRuntime !== 'direct_api' && (apiKey || secretEnv)) {
    throw validationError('Runtime-managed profiles use runtime-managed credentials, not product API keys.');
  }

  let nextSecretRef = current.secretRef;
  let createdSecretRef = '';
  if (nextRuntime !== 'direct_api') {
    nextSecretRef = '';
  } else if (apiKey) {
    const existingFileRef = String(current.secretRef || '').startsWith('file:') ? current.secretRef : null;
    const secret = await setAiSecret(existingFileRef, apiKey);
    nextSecretRef = secret.secretRef;
    if (!existingFileRef) createdSecretRef = secret.secretRef;
  } else if (secretEnv) {
    nextSecretRef = `env:${secretEnv}`;
  }
  if (nextSecretRef !== current.secretRef) input.secretRef = nextSecretRef;

  let updated;
  try {
    updated = updateAiProfile(current.id, input);
  } catch (error) {
    if (createdSecretRef) await cleanupUnreferencedAiSecret(createdSecretRef).catch(() => {});
    throw error;
  }
  if (current.secretRef && current.secretRef !== updated.secretRef) await cleanupUnreferencedAiSecret(current.secretRef);
  return updated;
}

function formatAiRun(run) {
  const profile = run.profileId == null ? null : getAiProfile(run.profileId);
  return {
    id: run.id,
    invocationId: run.invocationId,
    attempt: run.attempt,
    attemptKind: run.attemptKind,
    role: run.role,
    profileId: run.profileId,
    profileName: profile?.name || (run.metadata?.compatibilityProfile ? 'Current Codex configuration' : null),
    profileSource: run.metadata?.profileSource || null,
    runtime: run.runtime,
    providerKind: run.providerKind,
    model: run.model,
    reasoning: run.reasoning,
    fallbackProfileId: run.fallbackProfileId,
    fallbackUsed: run.fallbackUsed,
    status: run.status,
    errorCode: run.errorCode,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    durationMs: run.durationMs,
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    costUsd: run.costUsd,
    requestCount: run.metadata?.requestCount ?? null,
    repairAttempted: run.metadata?.repairAttempted === true,
  };
}

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function validationError(message, options) {
  return Object.assign(new Error(message, options), { code: 'WEB_VALIDATION' });
}

async function readJson(req) {
  let body = '';
  let bytes = 0;
  for await (const chunk of req) {
    bytes += Buffer.byteLength(chunk);
    body += chunk;
    if (bytes > 128_000) throw validationError('Request too large.');
  }
  if (!body.trim()) return {};
  const parsed = JSON.parse(body);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw validationError('Request body must be a JSON object.');
  return parsed;
}

async function readBinary(req, maxBytes = MAX_DRAFT_MEDIA_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw validationError(`Image exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit.`);
    chunks.push(chunk);
  }
  if (!size) throw validationError('Image upload is empty.');
  return Buffer.concat(chunks, size);
}

function draftMediaAttachment(draft) {
  const attachment = draft?.editor?.media?.attachment;
  if (!attachment || typeof attachment !== 'object') return null;
  const localPath = path.resolve(String(attachment.localPath || ''));
  if (!localPath.startsWith(`${DRAFT_MEDIA_DIR}${path.sep}`)) return null;
  return { ...attachment, localPath };
}

// Container validation bounds image dimensions before storage. Browser decoders own pixel decoding.
function pngCrc(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function validateImage(buffer, mimeType) {
  let width = 0, height = 0;
  const bad = () => { throw validationError('Invalid or unsupported image data.'); };
  if (mimeType === 'image/png') {
    if (buffer.length < 45 || !buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) bad();
    let offset = 8, seenData = false, ended = false;
    const data = [];
    while (offset + 12 <= buffer.length) {
      const size = buffer.readUInt32BE(offset);
      if (size > buffer.length - offset - 12) bad();
      if (pngCrc(buffer.subarray(offset + 4, offset + 8 + size)) !== buffer.readUInt32BE(offset + 8 + size)) bad();
      const type = buffer.toString('ascii', offset + 4, offset + 8);
      if (offset === 8) {
        if (type !== 'IHDR' || size !== 13) bad();
        width = buffer.readUInt32BE(offset + 8); height = buffer.readUInt32BE(offset + 12);
      }
      if (type === 'IDAT' && size) { seenData = true; data.push(buffer.subarray(offset + 8, offset + 8 + size)); }
      offset += size + 12;
      if (type === 'IEND') { if (size || offset !== buffer.length) bad(); ended = true; break; }
    }
    if (!ended || !seenData || !width || !height || width * height > 40_000_000) bad();
    try { if (!inflateSync(Buffer.concat(data), { maxOutputLength: Math.min(64 * 1024 * 1024, height * (width * 8 + 16)) }).length) bad(); } catch { bad(); }
  } else if (mimeType === 'image/jpeg') {
    if (buffer.length < 12 || buffer.readUInt16BE(0) !== 0xffd8 || buffer.readUInt16BE(buffer.length - 2) !== 0xffd9) bad();
    let offset = 2, scan = false;
    while (offset + 4 <= buffer.length) {
      if (buffer[offset++] !== 0xff) bad();
      while (buffer[offset] === 0xff) offset++;
      const marker = buffer[offset++];
      if (marker === 0xda) { scan = true; break; }
      const size = buffer.readUInt16BE(offset);
      if (size < 2 || offset + size > buffer.length) bad();
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (size < 8) bad();
        height = buffer.readUInt16BE(offset + 3); width = buffer.readUInt16BE(offset + 5);
      }
      offset += size;
    }
    if (!scan) bad();
  } else if (mimeType === 'image/gif') {
    if (buffer.length < 14 || !['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6)) || buffer.at(-1) !== 0x3b) bad();
    width = buffer.readUInt16LE(6); height = buffer.readUInt16LE(8);
    if (!buffer.includes(0x2c, 13)) bad();
  } else if (mimeType === 'image/webp') {
    if (buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP' || buffer.readUInt32LE(4) + 8 !== buffer.length) bad();
    let offset = 12, seenPixels = false;
    while (offset + 8 <= buffer.length) {
      const type = buffer.toString('ascii', offset, offset + 4), size = buffer.readUInt32LE(offset + 4), start = offset + 8;
      if (start + size > buffer.length) bad();
      if (type === 'VP8X' && size >= 10) { width = 1 + buffer.readUIntLE(start + 4, 3); height = 1 + buffer.readUIntLE(start + 7, 3); }
      if (type === 'VP8 ' && size >= 10) {
        if (!buffer.subarray(start + 3, start + 6).equals(Buffer.from([0x9d, 0x01, 0x2a]))) bad();
        width ||= buffer.readUInt16LE(start + 6) & 0x3fff; height ||= buffer.readUInt16LE(start + 8) & 0x3fff; seenPixels = true;
      }
      if (type === 'VP8L' && size >= 5 && buffer[start] === 0x2f) {
        const bits = buffer.readUInt32LE(start + 1); width ||= (bits & 0x3fff) + 1; height ||= ((bits >>> 14) & 0x3fff) + 1; seenPixels = true;
      }
      if (type === 'ANMF' && size >= 16) seenPixels = true;
      offset = start + size + (size % 2);
    }
    if (offset !== buffer.length || !seenPixels) bad();
  } else bad();
  if (!width || !height || width > 16384 || height > 16384 || width * height > 40_000_000) bad();
  return { width, height };
}

let mediaUploadBusy = false;
async function persistDraftMedia(draft, req) {
  if (mediaUploadBusy) throw validationError('Another media upload is in progress.');
  mediaUploadBusy = true;
  try { return await persistDraftMediaUnlocked(draft, req); }
  finally { mediaUploadBusy = false; }
}
async function persistDraftMediaUnlocked(draft, req) {
  const mimeType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const extension = DRAFT_MEDIA_MIME[mimeType];
  if (!extension) throw validationError('Attach a JPEG, PNG, WebP, or GIF image.');
  const buffer = await readBinary(req);
  validateImage(buffer, mimeType);
  await fs.mkdir(DRAFT_MEDIA_DIR, { recursive: true, mode: 0o700 });
  const entries = await fs.readdir(DRAFT_MEDIA_DIR, { withFileTypes: true });
  let totalBytes = 0;
  let files = 0;
  for (const entry of entries) if (entry.isFile()) { files++; totalBytes += (await fs.stat(path.join(DRAFT_MEDIA_DIR, entry.name))).size; }
  if (files >= 100 || totalBytes + buffer.length > 200 * 1024 * 1024) throw validationError('Media storage limit reached; remove unused attachments.');
  const rawName = String(req.headers['x-file-name'] || 'image');
  let fileName = rawName;
  try { fileName = decodeURIComponent(rawName); } catch {}
  fileName = path.basename(fileName).slice(0, 180) || `draft-${draft.id}.${extension}`;
  const localPath = path.join(DRAFT_MEDIA_DIR, `draft-${draft.id}-${randomUUID()}.${extension}`);
  await fs.writeFile(localPath, buffer, { mode: 0o600, flag: 'wx' });
  const sha256 = createHash('sha256').update(buffer).digest('hex');

  const previous = draftMediaAttachment(draft);
  const media = {
    ...(draft.editor?.media || {}),
    required: true,
    attachment: {
      localPath,
      fileName,
      mimeType,
      size: buffer.length,
      sha256,
      attachedAt: Date.now(),
      provenance: 'operator_upload',
    },
  };
  try {
    const saved = saveDraft({ ...draft, editor: { ...(draft.editor || {}), media }, gates: {}, status: 'draft' }, { expectedUpdatedAt: draft.updatedAt });
    if (previous?.localPath && previous.localPath !== localPath) await fs.rm(previous.localPath, { force: true }).catch(() => {});
    return saved;
  } catch (error) {
    await fs.rm(localPath, { force: true }).catch(() => {});
    throw error;
  }
}

function growthOperatorView() {
  return {
    grant: getGrowthOperatorDelegation(),
    autoPost: AUTO_POST,
    readiness: getOperatorReadiness(),
  };
}

// ---------------------------------------------------------------------------
// API entrypoint
// ---------------------------------------------------------------------------

export async function handleApi(req, res, requestUrl) {
  if (!protectWebRequest(req, res, requestUrl)) return;
  const sendJson = (status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  };
  const sendSuccess = (data) => sendJson(200, { state: 'success', data });
  const sendNotFound = (message = 'API route not found') => sendJson(404, { state: 'error', code: 'NOT_FOUND', message });

  try {
    const segments = requestUrl.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const method = req.method;
    const query = requestUrl.searchParams;
    let body = null;
    const readBody = async () => (body ??= await readJson(req));

    if (method === 'GET' && segments.length === 1 && segments[0] === 'health') {
      try {
        const storage = getStoreHealth();
        return sendJson(storage.ready ? 200 : 503, { state: storage.ready ? 'success' : 'error', data: { ready: storage.ready, storage } });
      } catch (error) {
        logWebError(error, req);
        return sendJson(503, { state: 'error', data: { ready: false }, message: 'Storage health check failed.', requestId: req.webRequestId });
      }
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'session') {
      const now = Date.now();
      const health = getAccountHealthSummary();
      const decisions = rankMainFeedItems(listApprovedMainFeedItems({ automatedOnly: true, limit: 100 }), schedulerContext(now));
      const nextScheduled = decisions.find((item) => item.eligible) || null;
      return sendSuccess({
        automation: AUTO_POST,
        account: ACCOUNT,
        health: {
          state: health.health.state,
          label: label(HEALTH_STATE_COPY, health.health.state),
          explanation: health.health.explanation || '',
        },
        nextScheduled: nextScheduled
          ? { recommendedAt: nextScheduled.recommendedAt, title: nextScheduled.item.candidate?.title || nextScheduled.item.candidateKey }
          : null,
        labels: {
          statuses: STATUS_LABELS,
          pipelines: PIPELINE_LABELS,
          evidence: EVIDENCE_LABELS,
          dimensions: EXPERIMENT_DIMENSION_LABELS,
          metrics: EXPERIMENT_METRIC_LABELS,
          healthStates: HEALTH_STATE_COPY,
          qualitySignals: QUALITY_SIGNAL_LABELS,
          dimensionGroups: {
            content: [...EXPERIMENT_DIMENSIONS.content, ...EXPERIMENT_DIMENSIONS.timing],
            network: EXPERIMENT_DIMENSIONS.network,
          },
          metricsByKind: { content: CONTENT_METRICS, network: NETWORK_METRICS },
          behavior: {
            purposes: ACTION_PURPOSES,
            socialModes: SOCIAL_MODES,
            affectStrategies: AFFECT_STRATEGIES,
            affectProvenance: AFFECT_PROVENANCE,
            informationDepths: INFORMATION_DEPTHS,
            conversationStages: CONVERSATION_STAGES,
          },
        },
      });
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'persona') {
      const consumer = String(query.get('consumer') || '').trim();
      if (consumer && !['editorial', 'engagement', 'writer'].includes(consumer)) {
        throw validationError('Persona consumer must be editorial, engagement, or writer.');
      }
      return sendSuccess({
        model: getPersonaModelSummary(),
        ...(consumer ? { slice: getPersonaSlice(consumer) } : {}),
        currentStances: getCurrentPersonaStances({ limit: Math.max(1, Math.min(500, Number(query.get('limit') || 200))) }),
      });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'persona' && segments[1] === 'stances') {
      const subject = String(query.get('subject') || '').trim();
      const status = String(query.get('status') || '').trim();
      const limit = Math.max(1, Math.min(1000, Number(query.get('limit') || 200)));
      return sendSuccess({
        current: getCurrentPersonaStances({ limit: Math.min(500, limit) }),
        history: listPersonaStanceEvents({ subject: subject || null, status: status || null, limit }),
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'persona' && segments[1] === 'stances') {
      const payload = await readBody();
      if (payload.confirmRecord !== true) throw validationError('Recording a persona stance requires confirmRecord=true.');
      const stance = recordPersonaStanceEvent({
        subject: payload.subject,
        position: payload.position,
        confidence: payload.confidence || 'medium',
        status: payload.status || 'provisional',
        basis: payload.basis,
        sourceRef: payload.sourceRef ?? payload.source_ref ?? '',
        provenance: {
          ...(payload.provenance && typeof payload.provenance === 'object' && !Array.isArray(payload.provenance) ? payload.provenance : {}),
          recordedBy: 'human_web',
        },
        supersedesId: payload.supersedesId ?? payload.supersedes_id ?? null,
        observedAt: payload.observedAt ?? payload.observed_at ?? Date.now(),
      });
      return sendSuccess({ stance, current: getCurrentPersonaStances({ limit: 500 }) });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'behavior' && segments[1] === 'select') {
      const payload = await readBody();
      const key = String(payload.key || '').trim();
      if (!key) throw validationError('Behavior selection requires candidate key.');
      const selected = setBehaviorDecision(key, payload.behavior || {}, { actor: 'human' });
      return sendSuccess({
        behavior: selected.behavior,
        queueItem: formatQueueItem(selected.queueItem),
        draft: selected.draft ? draftEditorPayload(selected.draft.id) : null,
      });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'settings') {
      return sendSuccess(await aiSettingsView());
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'profiles') {
      return sendSuccess({ profiles: await Promise.all(listAiProfiles({ limit: 500 }).map(formatAiProfile)) });
    }

    if (method === 'GET' && segments.length === 3 && segments[0] === 'ai' && segments[1] === 'profiles') {
      return sendSuccess({ profile: await formatAiProfile(requireAiProfile(segments[2])) });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'profiles') {
      const profile = await createAiProfileFromPayload(await readBody());
      return sendSuccess({ profile: await formatAiProfile(profile) });
    }

    if (method === 'POST' && segments.length === 3 && segments[0] === 'ai' && segments[1] === 'profiles') {
      const profile = await updateAiProfileFromPayload(segments[2], await readBody());
      return sendSuccess({ profile: await formatAiProfile(profile) });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'enabled') {
      const payload = await readBody();
      const profile = setAiProfileEnabled(Number(segments[2]), payload.enabled === true);
      return sendSuccess({ profile: await formatAiProfile(profile) });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'delete') {
      const deleted = deleteAiProfile(Number(segments[2]));
      if (!deleted) throw validationError(`AI profile not found: ${segments[2]}`);
      if (deleted.profile.secretRef && !deleted.secretRefStillUsed) await cleanupUnreferencedAiSecret(deleted.profile.secretRef);
      return sendSuccess({ deletedProfileId: deleted.profile.id });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'secret') {
      const current = requireAiProfile(segments[2]);
      if (current.runtime !== 'direct_api') throw validationError('Runtime-managed profiles do not use product-managed API keys.');
      const payload = await readBody();
      const apiKey = String(payload.apiKey || '').trim();
      if (!apiKey) throw validationError('Replace key requires a non-empty API key.');
      const existingFileRef = String(current.secretRef || '').startsWith('file:') ? current.secretRef : null;
      const secret = await setAiSecret(existingFileRef, apiKey);
      const profile = secret.secretRef === current.secretRef ? current : updateAiProfile(current.id, { secretRef: secret.secretRef });
      return sendSuccess({ profile: await formatAiProfile(profile) });
    }

    if (method === 'POST' && segments.length === 5 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'secret' && segments[4] === 'remove') {
      const current = requireAiProfile(segments[2]);
      if (!current.secretRef) return sendSuccess({ profile: await formatAiProfile(current) });
      const oldSecretRef = current.secretRef;
      const profile = updateAiProfile(current.id, { secretRef: '' });
      await cleanupUnreferencedAiSecret(oldSecretRef);
      return sendSuccess({ profile: await formatAiProfile(profile) });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'default') {
      const settings = getAiRuntimeSettings();
      return sendSuccess({
        defaultProfileId: settings.defaultProfileId,
        defaultProfile: settings.defaultProfile ? await formatAiProfile(settings.defaultProfile) : null,
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'default') {
      const payload = await readBody();
      const profile = assertAssignableAiProfile(requireAiProfile(payload.profileId), {
        confirmUnknownCapability: payload.confirmUnknownCapability === true,
      });
      const settings = setAiDefaultProfile(profile.id);
      return sendSuccess({ defaultProfileId: settings.defaultProfileId, defaultProfile: await formatAiProfile(settings.defaultProfile) });
    }

    if (method === 'POST' && segments.length === 3 && segments[0] === 'ai' && segments[1] === 'default' && segments[2] === 'clear') {
      const settings = clearAiDefaultProfile();
      return sendSuccess({ defaultProfileId: settings.defaultProfileId, defaultProfile: null });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'roles') {
      return sendSuccess({ roles: await Promise.all(AI_ROLES.map(formatAiRole)) });
    }

    if (method === 'POST' && segments.length === 3 && segments[0] === 'ai' && segments[1] === 'roles') {
      const role = segments[2];
      if (!AI_ROLES.includes(role)) throw validationError(`Invalid AI role: ${role}`);
      const payload = await readBody();
      const confirmUnknownCapability = payload.confirmUnknownCapability === true;
      const primaryProfileId = payload.primaryProfileId == null || payload.primaryProfileId === '' ? null : Number(payload.primaryProfileId);
      const fallbackProfileId = payload.fallbackProfileId == null || payload.fallbackProfileId === '' ? null : Number(payload.fallbackProfileId);
      if (primaryProfileId != null) assertAssignableAiProfile(requireAiProfile(primaryProfileId), { confirmUnknownCapability });
      if (fallbackProfileId != null) assertAssignableAiProfile(requireAiProfile(fallbackProfileId), { confirmUnknownCapability });
      setAiRoleBinding(role, { primaryProfileId, fallbackProfileId });
      return sendSuccess({ role: await formatAiRole(role) });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'roles' && segments[3] === 'clear') {
      const role = segments[2];
      if (!AI_ROLES.includes(role)) throw validationError(`Invalid AI role: ${role}`);
      clearAiRoleBinding(role);
      return sendSuccess({ role: await formatAiRole(role) });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'runtimes') {
      return sendSuccess({ runtimes: await listAiRuntimeAvailability() });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'catalog-preview') {
      const payload = await readBody();
      const runtime = String(payload.runtime || '').trim();
      if (!['codex', 'opencode', 'agy', 'pi'].includes(runtime)) {
        throw validationError('Catalog preview before saving is supported for Codex, OpenCode, AGY, and Pi runtime profiles.');
      }
      const profile = {
        id: null,
        name: 'Catalog preview',
        runtime,
        providerKind: 'runtime_managed',
        baseUrl: '',
        protocol: 'runtime_native',
        model: runtime === 'codex' ? 'inherit' : 'catalog-preview',
        reasoning: '',
        runtimeProfile: runtime === 'codex' ? String(payload.runtimeProfile || '').trim() : '',
        secretRef: '',
        settings: {},
        enabled: true,
      };
      return sendSuccess(await listAiCatalog(profile, { refresh: true }));
    }

    if (method === 'GET' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'catalog') {
      const profile = requireAiProfile(segments[2]);
      return sendSuccess(await listAiCatalog(profile, { refresh: query.get('refresh') === '1' || query.get('refresh') === 'true' }));
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'catalog') {
      const profile = requireAiProfile(segments[2]);
      return sendSuccess(await listAiCatalog(profile, { refresh: true }));
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'check') {
      const profile = requireAiProfile(segments[2]);
      return sendSuccess(await checkAiProfileConnection(profile));
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'ai' && segments[1] === 'profiles' && segments[3] === 'test') {
      const profile = requireAiProfile(segments[2]);
      return sendSuccess(await testAiProfile(profile));
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'ai' && segments[1] === 'runs') {
      const options = { limit: Math.max(1, Math.min(200, Number(query.get('limit') || 50))) };
      if (query.get('role')) options.role = query.get('role');
      if (query.get('profileId')) options.profileId = Number(query.get('profileId'));
      if (query.get('invocationId')) options.invocationId = query.get('invocationId');
      if (query.get('status')) options.status = query.get('status');
      return sendSuccess({ runs: listAiRuns(options).map(formatAiRun) });
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'viral-research') {
      const days = Number(query.get('days') || 21);
      if (!VIRAL_RESEARCH_WINDOWS.has(days)) throw validationError('Viral research window must be 14, 21, or 30 days.');
      const postLimit = Math.max(20, Math.min(500, Number(query.get('limit') || 200)));
      return sendSuccess(await viralResearchView(days, postLimit));
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'viral-research' && segments[1] === 'status') {
      return sendSuccess({ job: formatViralResearchJob() });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'viral-research' && segments[1] === 'run') {
      const config = normalizeViralResearchConfig(await readBody());
      return sendSuccess({ job: startViralResearchJob(config) });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'viral-research' && segments[1] === 'stop') {
      if (VIRAL_RESEARCH_JOB && ['running', 'stopping'].includes(VIRAL_RESEARCH_JOB.status)) {
        VIRAL_RESEARCH_JOB.stopRequested = true;
        persistWebJobs();
        VIRAL_RESEARCH_JOB.status = 'stopping';
      }
      return sendSuccess({ job: formatViralResearchJob() });
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'writing-strategy') {
      const queueItemId = Number(query.get('queueItemId'));
      if (!Number.isInteger(queueItemId) || queueItemId < 1) throw validationError('writing-strategy requires queueItemId.');
      return sendSuccess(await getWritingStrategyPreview(queueItemId));
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'writing-strategy' && segments[1] === 'recommend') {
      const payload = await readBody();
      const queueItemId = Number(payload.queueItemId);
      if (!Number.isInteger(queueItemId) || queueItemId < 1) throw validationError('writing-strategy recommend requires queueItemId.');
      return sendSuccess(await recommendWritingStrategy(queueItemId, { profile: payload.profileId ?? null }));
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'writing-strategy' && segments[1] === 'select') {
      const payload = await readBody();
      return sendSuccess({ selection: await selectWritingStrategy(payload) });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'learn' && segments[1] === 'classify-published') {
      const payload = await readBody();
      return sendSuccess(await classifyPublishedContent({
        queueItemIds: payload.queueItemIds || [],
        limit: payload.limit,
        profile: payload.profileId ?? null,
      }));
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'editorial') {
      return sendSuccess(editorialPlanView(query.get('objective')));
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'editorial' && segments[1] === 'refresh') {
      const payload = await readBody();
      const objective = editorialObjective(payload.objective);
      await refreshEditorialPlan({ objective, refreshSources: payload.refreshSources === true });
      return sendSuccess(editorialPlanView(objective));
    }

    if (method === 'GET' && segments.length === 3 && segments[0] === 'editorial' && segments[1] === 'recommendations') {
      const recommendation = getEditorialRecommendation(Number(segments[2]));
      if (!recommendation) return sendNotFound(`Editorial recommendation not found: ${segments[2]}`);
      return sendSuccess({ recommendation: formatEditorialRecommendationView(recommendation) });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'editorial' && segments[1] === 'recommendations' && segments[3] === 'select') {
      const payload = await readBody();
      const selected = selectEditorialRecommendation(Number(segments[2]), {
        pipelineOverride: payload.pipelineOverride == null || payload.pipelineOverride === '' ? null : String(payload.pipelineOverride),
      });
      return sendSuccess({
        recommendation: formatEditorialRecommendationView(selected.recommendation),
        selection: selected.selection,
        queueItem: formatQueueItem(selected.queueItem),
        candidateKey: selected.queueItem.candidateKey,
        draftId: selected.queueItem.draftId ?? null,
        research: selected.research || null,
        idempotent: selected.idempotent === true,
      });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'editorial' && segments[1] === 'recommendations' && segments[3] === 'dismiss') {
      const recommendation = dismissEditorialRecommendation(Number(segments[2]));
      return sendSuccess({ recommendation: formatEditorialRecommendationView(recommendation) });
    }

    if (method === 'POST' && segments.length === 4 && segments[0] === 'editorial' && segments[1] === 'recommendations' && segments[3] === 'research-source') {
      const payload = await readBody();
      const evidence = await attachEditorialResearchSource(Number(segments[2]), {
        url: payload.url,
        claim: payload.claim,
        claimType: payload.claimType || 'other',
      });
      const recommendation = getEditorialRecommendation(Number(segments[2]));
      return sendSuccess({ evidence: formatEditorialEvidence(evidence), recommendation: formatEditorialRecommendationView(recommendation) });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'editorial' && segments[1] === 'outcomes') {
      return sendSuccess({
        outcomes: getEditorialOutcomeSummary({
          windowMinutes: Number(query.get('windowMinutes') || 1440),
          limit: Math.max(1, Math.min(200, Number(query.get('limit') || 200))),
        }),
      });
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'today') {
      const now = Date.now();
      const engagementItems = listEngagementItems({ limit: 100 });
      const activeConversations = engagementItems.filter((item) => item.engagementKind !== 'initial_reply');
      const newOpportunities = engagementItems.filter((item) => item.engagementKind === 'initial_reply');
      const reviewItems = listQueueItems({ lane: 'main', status: 'needs_review', limit: 20 });
      const followerQuality = getNewFollowerQuality({ since: Number(now) - 24 * 3_600_000 });
      const accountHealth = getAccountHealthSummary();
      const decisions = rankMainFeedItems(listApprovedMainFeedItems({ automatedOnly: true, limit: 100 }), schedulerContext(now));
      const nextScheduled = decisions.find((item) => item.eligible) || null;

      const actions = [];

      if (accountHealth?.health?.state === 'constrained') {
        actions.push({
          eyebrow: 'Account limitation',
          title: 'Some actions are temporarily limited',
          body: accountHealth.health.explanation || 'Observed account evidence is limiting some actions until it is resolved.',
          href: '/legacy?source=health',
          action: 'Review account status',
          tone: 'danger',
        });
      }

      const conversation = activeConversations[0];
      if (conversation) {
        const candidate = getCandidate(conversation.candidateKey);
        const profile = conversation.targetUsername ? getRelationshipProfile(conversation.targetUsername) : null;
        const contribution = conversation.contributionSummary || conversation.engagement?.contribution?.summary || 'Review the conversation and decide whether you have something useful to add.';
        actions.push({
          eyebrow: 'Continue a conversation',
          title: `@${conversation.targetUsername || profile?.username || 'conversation'} has new activity`,
          body: contribution,
          note: candidate?.text ? `Source: ${candidate.text.slice(0, 140)}${candidate.text.length > 140 ? '…' : ''}` : '',
          href: `#/conversations/${encodeURIComponent(conversation.candidateKey)}`,
          action: 'Open conversation',
          tone: 'primary',
        });
      }

      const reviewItem = reviewItems[0];
      if (reviewItem) {
        const draft = getDraftByCandidate(reviewItem.candidateKey);
        const candidate = getCandidate(reviewItem.candidateKey);
        const analysis = draft && candidate && CONTENT_PIPELINES.has(reviewItem.pipeline)
          ? evaluateDraftQuality(candidate, draft, reviewItem.pipeline, {
              relevanceOverride: reviewItem.relevance?.humanOverride || null,
            })
          : null;
        const ready = analysis?.publishable === true;
        actions.push({
          eyebrow: 'Review a post',
          title: candidate?.title || 'A draft needs your decision',
          body: ready ? 'The draft passed its checks and is ready for your approval.' : 'The draft still needs a fix or confirmation before it can be approved.',
          note: draft ? `Quality ${analysis?.score ?? draft.qualityScore}/50 · ${label(PIPELINE_LABELS, reviewItem.pipeline)}` : label(PIPELINE_LABELS, reviewItem.pipeline),
          href: draft ? `#/draft/${draft.id}` : '#/create',
          action: 'Review draft',
          tone: ready ? 'success' : 'warning',
        });
      }

      if (nextScheduled?.item) {
        const candidate = nextScheduled.item.candidate || getCandidate(nextScheduled.item.candidateKey);
        const dueNow = Number(nextScheduled.recommendedAt) <= Number(now);
        actions.push({
          eyebrow: 'Next post',
          title: candidate?.title || 'An approved post is ready',
          body: dueNow ? 'Approved and ready to publish when your publishing mode allows it.' : `Approved and recommended for around ${new Date(nextScheduled.recommendedAt).toLocaleString()}.`,
          note: AUTO_POST ? 'Main-feed automation is enabled.' : 'Main-feed automation is off. Nothing is auto-published from this recommendation.',
          href: '#/create',
          action: 'View publishing plan',
          tone: 'primary',
        });
      }

      if (!activeConversations.length && newOpportunities[0]) {
        const item = newOpportunities[0];
        actions.push({
          eyebrow: 'Worth considering',
          title: `A conversation with @${item.targetUsername || 'this account'} looks useful`,
          body: item.contributionSummary || 'There is a fresh conversation opportunity with a legitimate reason to act.',
          href: `#/conversations/${encodeURIComponent(item.candidateKey)}`,
          action: 'Review opportunity',
          tone: 'primary',
        });
      }

      return sendSuccess({
        taskCount: actions.length,
        actions,
        stats: {
          activeConversations: activeConversations.length,
          waitingForReview: reviewItems.length,
          meaningfulInteractions7d: accountHealth.interactionCounts?.meaningfulInteractions7d || 0,
          newRelevantFollowers24h: followerQuality.nicheAlignedNewFollowers,
          newlyObservedFollowers24h: followerQuality.newlyObservedFollowers,
        },
        accountHealth: {
          state: accountHealth.health.state,
          label: label(HEALTH_STATE_COPY, accountHealth.health.state),
        },
        nextScheduled: nextScheduled
          ? { recommendedAt: nextScheduled.recommendedAt, item: { candidateKey: nextScheduled.item.candidateKey, title: nextScheduled.item.candidate?.title } }
          : null,
        automation: AUTO_POST,
      });
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'discover') {
      const requestedFeed = query.get('feed') || 'to-review';
      const canonicalFeed = requestedFeed === 'for-you' ? 'to-review' : requestedFeed;
      const feed = DISCOVER_FEEDS.has(canonicalFeed) ? canonicalFeed : 'to-review';
      const tag = query.get('tag') || '';
      const objective = editorialObjective(query.get('objective'));
      const currentPlan = getLatestEditorialPlan(objective);
      const editorialByCandidate = new Map();
      for (const recommendation of currentPlan?.recommendations || []) {
        for (const candidateKey of recommendation.candidateKeys || []) {
          if (!editorialByCandidate.has(candidateKey)) editorialByCandidate.set(candidateKey, recommendation);
        }
      }
      let candidates;
      let snapshotAt = null;
      let lastRefreshAttemptAt = null;
      let sourceError = null;
      let legacyFallback = false;
      const sourceKind = DISCOVER_SOURCE_KINDS[feed] || null;
      switch (feed) {
        case 'x-for-you': {
          const snapshot = getDiscoverSnapshot('x_for_you');
          candidates = snapshot.candidates;
          snapshotAt = snapshot.fetchedAt;
          lastRefreshAttemptAt = snapshot.lastRefreshAttemptAt;
          sourceError = snapshot.error;
          legacyFallback = snapshot.legacyFallback;
          break;
        }
        case 'creators': {
          const snapshot = getDiscoverSnapshot('x_creator_latest');
          candidates = snapshot.candidates;
          snapshotAt = snapshot.fetchedAt;
          lastRefreshAttemptAt = snapshot.lastRefreshAttemptAt;
          sourceError = snapshot.error;
          legacyFallback = snapshot.legacyFallback;
          break;
        }
        case 'x': {
          const snapshot = getDiscoverSnapshot('x_latest');
          candidates = snapshot.candidates;
          snapshotAt = snapshot.fetchedAt;
          lastRefreshAttemptAt = snapshot.lastRefreshAttemptAt;
          sourceError = snapshot.error;
          legacyFallback = snapshot.legacyFallback;
          break;
        }
        case 'trending': {
          const snapshot = getDiscoverSnapshot('x_momentum');
          candidates = snapshot.candidates;
          snapshotAt = snapshot.fetchedAt;
          lastRefreshAttemptAt = snapshot.lastRefreshAttemptAt;
          sourceError = snapshot.error;
          legacyFallback = snapshot.legacyFallback;
          break;
        }
        case 'opportunities':
          candidates = listCandidates({ source: 'x', withinHours: 168, resolution: 'actionable', limit: 250 }).filter(isOpportunityCandidate);
          break;
        case 'github': {
          const snapshot = getDiscoverSnapshot('github_trending');
          candidates = snapshot.candidates;
          snapshotAt = snapshot.fetchedAt;
          lastRefreshAttemptAt = snapshot.lastRefreshAttemptAt;
          sourceError = snapshot.error;
          legacyFallback = snapshot.legacyFallback;
          break;
        }
        case 'hn': {
          const snapshot = getDiscoverSnapshot('hn_top');
          candidates = snapshot.candidates;
          snapshotAt = snapshot.fetchedAt;
          lastRefreshAttemptAt = snapshot.lastRefreshAttemptAt;
          sourceError = snapshot.error;
          legacyFallback = snapshot.legacyFallback;
          break;
        }
        case 'all':
          candidates = listCandidates({ limit: 150 });
          break;
        case 'saved':
          candidates = listCandidates({ saved: true, limit: 150 });
          break;
        case 'handled':
          candidates = listCandidates({ resolution: 'handled', limit: 150 });
          break;
        default:
          candidates = listCandidates({ resolution: 'actionable', limit: 500 })
            .filter((candidate) => candidate.source !== 'github' || candidate.metrics?.starsToday != null)
            .slice(0, 250);
      }
      if (tag) candidates = candidates.filter((item) => item.niche?.tags?.includes(tag));
      const visible = candidates.slice(0, 60).map((candidate) => formatCandidate(candidate, {
        sourceKind,
        editorialRecommendation: editorialByCandidate.get(candidate.key) || null,
        objective,
      }));
      const refreshable = feed === 'x' ? 'x' : feed === 'trending' ? 'viral' : ['github', 'hn'].includes(feed) ? feed : null;
      return sendSuccess({
        feed,
        refreshable,
        sourceKind,
        snapshotAt,
        lastRefreshAttemptAt,
        sourceError,
        legacyFallback,
        editorialObjective: objective,
        topicFilters: Object.entries(getNicheLabels()).map(([value, labelText]) => ({ value, label: labelText })),
        candidates: visible,
        total: candidates.length,
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'discover' && segments[1] === 'refresh') {
      const payload = await readBody();
      const requested = String(payload.feed || 'x');
      const kind = normalizeSourceKind(requested);
      const refresh = kind === 'all' ? await refreshAllSourceSnapshots() : await refreshSourceSnapshot(kind);
      return sendSuccess({ refreshedFeed: requested, refresh });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'discover' && segments[1] === 'triage') {
      const payload = await readBody();
      const key = String(payload.key || '');
      const action = String(payload.action || '');
      const candidate = getCandidate(key);
      if (!candidate) throw validationError('Candidate not found. Refresh research first.');

      if (action === 'save') {
        const candidate = markCandidateSaved(key, true);
        return sendSuccess({ action, candidate: { key: candidate.key, saved: candidate.saved }, queueItem: formatQueueItem(getQueueItemByCandidate(key)) });
      }
      if (action === 'unsave') {
        const candidate = markCandidateSaved(key, false);
        return sendSuccess({ action, candidate: { key: candidate.key, saved: candidate.saved }, queueItem: formatQueueItem(getQueueItemByCandidate(key)) });
      }
      if (action === 'discard') {
        const queueItem = discardCandidateDraft(key);
        return sendSuccess({ action, queueItem: formatQueueItem(queueItem), draftId: null });
      }
      if (['original', 'quote', 'thread', 'repost', 'research', 'watch'].includes(action)) {
        if (action === 'quote' && candidate.source !== 'x') throw validationError('Quote posts require an X source.');
        ensureCandidateWorkflow(key);
        routeCandidate(key, action, { actor: 'human' });
        const draft = getDraftByCandidate(key);
        const queueItem = getQueueItemByCandidate(key);
        return sendSuccess({
          action,
          generated: false,
          draftId: draft?.id ?? null,
          queueItem: formatQueueItem(queueItem),
        });
      }
      if (action === 'reply') {
        routeCandidate(key, 'reply', { actor: 'human' });
        const draft = getDraftByCandidate(key);
        const queueItem = getQueueItemByCandidate(key);
        return sendSuccess({ action, generated: false, draftId: draft?.id ?? null, queueItem: formatQueueItem(queueItem) });
      }
      if (action === 'ignore') {
        const queueItem = routeCandidate(key, 'ignore', { actor: 'human', reason: 'Operator ignored this candidate from Discover.' });
        return sendSuccess({ action, queueItem: formatQueueItem(queueItem) });
      }
      throw validationError(`Unknown triage action: ${action || '(missing)'}`);
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'growth-policy') {
      return sendSuccess(getGrowthProductPolicyView());
    }
    if (method === 'POST' && segments.length === 1 && segments[0] === 'growth-policy') {
      const payload = await readBody();
      if (payload.confirmChange !== true || !payload.policy || typeof payload.policy !== 'object') {
        throw validationError('Saving a growth policy requires a policy object and confirmChange=true.');
      }
      saveGrowthProductPolicy(payload.policy);
      return sendSuccess(getGrowthProductPolicyView());
    }
    if (method === 'GET' && segments.length === 1 && segments[0] === 'growth-analysis') {
      return sendSuccess(getGrowthPerformanceAnalysis() || { measuredPosts: 0, recommendations: ['Collect observed post analytics to generate evidence-backed recommendations.'] });
    }
    if (method === 'POST' && segments.length === 2 && segments[0] === 'growth-analysis' && segments[1] === 'refresh') {
      const payload = await readBody();
      if (payload.confirmRefresh !== true) throw validationError('Analysis refresh requires confirmRefresh=true.');
      return sendSuccess(refreshGrowthPerformanceAnalysis());
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'growth-operator') {
      return sendSuccess(growthOperatorView());
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'growth-operator') {
      const action = segments[1];
      const payload = await readBody();
      if (action === 'configure') configureGrowthOperatorDelegation(payload, { actor: 'human' });
      else if (action === 'start') startGrowthOperatorDelegation({ actor: 'human' });
      else if (action === 'pause') pauseGrowthOperatorDelegation({ actor: 'human' });
      else if (action === 'stop') stopGrowthOperatorDelegation({ actor: 'human' });
      else throw validationError(`Unknown Growth Operator action: ${action}.`);
      return sendSuccess(growthOperatorView());
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'autonomous-replies') {
      return sendSuccess(getAutonomousReplyReadModel({ limit: 100 }));
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'autonomous-replies') {
      const action = segments[1];
      const payload = await readBody();
      if (action === 'configure') configureAutonomousReplyGrant(payload, { actor: 'human' });
      else if (action === 'start') startAutonomousReplies({ actor: 'human' });
      else if (action === 'pause') pauseAutonomousReplies({ actor: 'human' });
      else if (action === 'stop') stopAutonomousReplies({ actor: 'human' });
      else throw validationError(`Unknown autonomous reply action: ${action}.`);
      return sendSuccess(getAutonomousReplyReadModel({ limit: 100 }));
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'conversations') {
      const items = listEngagementItems({ limit: 200 });
      const health = getAccountHealthSummary();
      const autonomous = getAutonomousReplyReadModel({ limit: 100 });
      const autonomousByTarget = new Map(autonomous.recentDecisions.map((decision) => [decision.targetTweetId, decision]));
      const formatItem = (item) => {
        const candidate = getCandidate(item.candidateKey);
        const profile = item.targetUsername ? getRelationshipProfile(item.targetUsername) : null;
        const draft = getDraftByCandidate(item.candidateKey);
        const draftAnalysis = draft && candidate && CONTENT_PIPELINES.has(item.pipeline)
          ? evaluateDraftQuality(candidate, draft, item.pipeline, {
              relevanceOverride: item.relevance?.humanOverride || null,
            })
          : null;
        const score = item.engagement || {};
        return {
          key: item.candidateKey,
          targetUsername: item.targetUsername || profile?.username || 'unknown',
          engagementKind: item.engagementKind || 'initial_reply',
          engagementKindLabel: item.engagementKind === 'initial_reply' ? 'New conversation' : 'Continue conversation',
          status: item.status,
          statusLabel: queueStatusLabel(item),
          priority: item.priority,
          priorityLabel: opportunityLabel(item.priority),
          contribution: item.contributionSummary || score.contribution?.summary || 'Review the conversation',
          sourceText: candidate?.text?.slice(0, 240) || '',
          sourceUrl: candidate?.url || '',
          draftId: draft?.id ?? null,
          draftQualityScore: draftAnalysis?.score ?? draft?.qualityScore ?? null,
          expiresAt: item.expiresAt || null,
          autonomousDecision: autonomousByTarget.get(item.targetTweetId) || null,
          relationship: profile
            ? {
                stage: profile.relationshipStage,
                targetScore: Math.round(profile.targetScore || 0),
                theirRepliesToUs: profile.theirRepliesToUs || 0,
                meaningfulInteractions: profile.meaningfulInteractions || 0,
              }
            : null,
        };
      };
      const active = items.filter((item) => item.engagementKind !== 'initial_reply').map(formatItem);
      const cold = items.filter((item) => item.engagementKind === 'initial_reply').map(formatItem);
      return sendSuccess({
        activeConversations: active,
        newOpportunities: cold.slice(0, 20),
        health: {
          state: health.health.state,
          label: label(HEALTH_STATE_COPY, health.health.state),
          explanation: health.health.explanation || '',
        },
        autonomous: {
          grant: autonomous.grant,
          runtime: autonomous.runtime,
          recentDecisions: autonomous.recentDecisions.slice(0, 20),
        },
      });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'conversations') {
      const key = decodeURIComponent(segments[1]);
      const detail = formatConversationDetail(key);
      if (!detail) return sendNotFound(`Conversation not found: ${key}`);
      return sendSuccess(detail);
    }

    if (method === 'POST' && segments.length === 3 && segments[0] === 'conversations') {
      const key = decodeURIComponent(segments[1]);
      const action = segments[2];
      const payload = await readBody();

      if (action === 'draft') {
        let draft = getDraftByCandidate(key);
        const needsInitialGeneration = !draft;
        routeCandidate(key, 'reply', { actor: 'human' });
        draft = getDraftByCandidate(key);
        if (needsInitialGeneration && draft) draft = (await generateDraftCandidate(draft)).saved;
        if (!draft) throw validationError('Reply draft could not be created.');
        return sendSuccess({ draftId: draft.id, editor: draftEditorPayload(draft.id) });
      }

      if (action === 'review') {
        const result = requestQueueReview(key);
        return sendSuccess({ queueItem: formatQueueItem(result.queueItem), editor: draftEditorPayload(result.draft.id) });
      }

      if (action === 'approve') {
        requireEngagementSendAllowed();
        const approved = approveEngagementQueueItem(key, { actor: 'human', reviewRevision: payload.reviewRevision });
        return sendSuccess({
          queueItem: formatQueueItem(approved.queueItem),
          draft: formatDraft(approved.draft),
          approved: true,
          sent: false,
          nextStep: 'This approval records the exact draft and target without sending anything. Review the target before taking any separate action.',
        });
      }

      if (action === 'approve-send' || action === 'send') {
        throw validationError(`Conversation action ${action} is retired. Approval records the exact reply and target without sending anything.`);
      }

      if (action === 'resolve') {
        const resolution = String(payload.action || '');
        if (!['ignore', 'expire'].includes(resolution)) throw validationError(`Invalid resolution: ${resolution || '(missing)'}`);
        const queueItem = resolveEngagementItem(key, resolution, String(payload.reason || ''));
        return sendSuccess({ queueItem: formatQueueItem(queueItem) });
      }

      if (action === 'quote') {
        routeCandidate(key, 'quote', { actor: 'human', reason: 'Operator chose Quote instead from Conversations.' });
        const draft = getDraftByCandidate(key);
        return sendSuccess({ draftId: draft?.id ?? null, queueItem: formatQueueItem(getQueueItemByCandidate(key)) });
      }

      throw validationError(`Unknown conversation action: ${action}`);
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'create') {
      const recentItems = listQueueItems({ lane: 'main', limit: 250 });
      const unresolvedItems = ['main', 'main_feed'].flatMap((lane) => listQueueItems({ lane, status: 'unresolved', limit: 250 }));
      const items = [...new Map([...recentItems, ...unresolvedItems].map((item) => [item.id, item])).values()];
      const context = schedulerContext();
      const groups = [
        { id: 'ideas', title: 'Sources to decide', note: 'Choose a drafting route, research further, pause, or skip.', statuses: ['triage'] },
        { id: 'research', title: 'Research suggested', note: 'Sources you deliberately held for additional context or a later decision.', statuses: ['researching'] },
        { id: 'onHold', title: 'On hold', note: 'Sources you paused so they do not compete with active decisions.', statuses: ['watching'] },
        { id: 'drafting', title: 'Drafts in progress', note: 'Posts currently being written or edited.', statuses: ['drafting'] },
        { id: 'needsReview', title: 'Needs review', note: 'Required review confirmations or your approval decision are still pending.', statuses: ['needs_review'] },
        { id: 'approved', title: 'Approved', note: 'Approved posts await publication; approved reposts await your manual repost.', statuses: ['approved'] },
        { id: 'publishing', title: 'Publishing', note: 'A publish action is currently in progress.', statuses: ['publishing'] },
        { id: 'unresolved', title: 'Publication outcome unknown', note: 'Inspect the original outcome before taking any further action. Do not retry an uncertain send.', statuses: ['unresolved'] },
        { id: 'failed', title: 'Publish failed', note: 'A publishing attempt failed and requires your decision.', statuses: ['failed'] },
        { id: 'published', title: 'Published', note: 'Completed main-feed work retained for context.', statuses: ['published'] },
      ];
      const schedulePlans = new Map();
      for (const item of items) {
        if (item.status === 'approved' && ['main', 'main_feed'].includes(item.lane) && SCHEDULABLE_MAIN_FEED_PIPELINES.has(item.pipeline)) {
          const scheduleItem = getMainFeedScheduleItem(item.candidateKey);
          if (scheduleItem) {
            const decision = recommendMainFeedSchedule(scheduleItem, context);
            schedulePlans.set(item.candidateKey, {
              recommendedAt: decision.recommendedAt ?? null,
              eligible: Boolean(decision.eligible),
              reason: decision.reason || '',
              scheduledAt: item.scheduledAt || null,
              expiresAt: item.expiresAt || null,
              scheduleUrgency: item.scheduleUrgency || 'evergreen',
              scheduleSource: item.scheduleSource || '',
              manualOnly: item.pipeline === 'repost',
            });
          }
        }
      }
      const formatted = items.map((item) => {
        const formattedItem = formatQueueItem(item);
        return { ...formattedItem, schedule: schedulePlans.get(item.candidateKey) || null };
      });
      return sendSuccess({
        sections: groups.map((group) => ({
          ...group,
          items: formatted.filter((item) => group.statuses.includes(item.status)),
        })).filter((group) => group.items.length > 0),
        counts: {
          ideas: items.filter((item) => item.status === 'triage').length,
          drafting: items.filter((item) => item.status === 'drafting').length,
          review: items.filter((item) => item.status === 'needs_review').length,
          approvedWaiting: items.filter((item) => item.status === 'approved').length,
        },
        automation: AUTO_POST,
      });
    }

    if (method === 'GET' && segments.length === 2 && segments[0] === 'drafts') {
      const payload = draftEditorPayload(Number(segments[1]));
      if (!payload) return sendNotFound(`Draft not found: ${segments[1]}`);
      return sendSuccess(payload);
    }

    if (segments.length === 3 && segments[0] === 'drafts' && segments[2] === 'media') {
      const draftId = Number(segments[1]);
      const draft = getDraft(draftId);
      if (!draft) throw validationError(`Draft not found: ${draftId}`);
      const queueItem = getQueueItemByCandidate(draft.candidateKey);
      const readOnly = draft.status === 'published' || queueItem?.status === 'published' || Boolean(queueItem?.publishedAt || queueItem?.outputTweetId);

      if (method === 'GET') {
        const attachment = draftMediaAttachment(draft);
        if (!attachment) return sendNotFound('Draft has no attached image.');
        let image;
        try { image = await fs.readFile(attachment.localPath); } catch { return sendNotFound('Attached image file is unavailable.'); }
        res.writeHead(200, {
          'content-type': attachment.mimeType || 'application/octet-stream',
          'content-length': image.length,
          'cache-control': 'no-store',
          'content-disposition': `inline; filename="${String(attachment.fileName || 'image').replace(/["\\\r\n]/g, '_')}"`,
        });
        res.end(image);
        return;
      }

      if (method === 'POST') {
        if (readOnly) throw validationError('Published text is historical record and cannot accept a new attachment.');
        const saved = await persistDraftMedia(draft, req);
        return sendSuccess({ draft: formatDraft(saved), editor: draftEditorPayload(saved.id) });
      }

      if (method === 'DELETE') {
        if (readOnly) throw validationError('Published text is historical record and cannot remove its attachment.');
        const attachment = draftMediaAttachment(draft);
        const media = { ...(draft.editor?.media || {}) };
        delete media.attachment;
        const saved = saveDraft({ ...draft, editor: { ...(draft.editor || {}), media }, gates: {}, status: 'draft' }, { expectedUpdatedAt: draft.updatedAt });
        if (attachment?.localPath) await fs.rm(attachment.localPath, { force: true }).catch(() => {});
        return sendSuccess({ draft: formatDraft(saved), editor: draftEditorPayload(saved.id) });
      }
    }

    if (method === 'POST' && segments.length === 3 && segments[0] === 'drafts' && segments[1] !== undefined) {
      const draftId = Number(segments[1]);
      const action = segments[2];
      const payload = await readBody();
      const current = getDraft(draftId);
      if (!current) throw validationError(`Draft not found: ${draftId}`);
      if (['save', 'generate', 'thread-parts'].includes(action) && payload.expectedUpdatedAt !== undefined && (!Number.isSafeInteger(payload.expectedUpdatedAt) || payload.expectedUpdatedAt !== current.updatedAt)) {
        throw Object.assign(validationError('Draft changed since it was loaded; reload before saving or generating.'), { code: 'DRAFT_CONFLICT', status: 409 });
      }
      const candidate = getCandidate(current.candidateKey);
      if (!candidate) throw validationError('Draft source candidate not found.');
      const queueItem = getQueueItemByCandidate(candidate.key);
      const pipeline = CONTENT_PIPELINES.has(queueItem?.pipeline) ? queueItem.pipeline : 'original';
      const readOnly = current.status === 'published' || queueItem?.status === 'published' || Boolean(queueItem?.publishedAt || queueItem?.outputTweetId);
      if (readOnly && ['save', 'generate', 'thread-parts'].includes(action)) {
        throw Object.assign(validationError('Published text is historical record and cannot be edited.'), { code: 'DRAFT_CONFLICT', status: 409 });
      }

      if (action === 'preview') {
        const updated = applyEditorPayload(current, payload);
        const analysis = evaluateDraftQuality(candidate, updated, pipeline, {
          relevanceOverride: queueItem?.relevance?.humanOverride || null,
        });
        return sendSuccess({
          score: analysis.score,
          gates: analysis.gates,
          gatesView: formatGates(analysis.gates),
          breakdown: analysis.breakdown || {},
          weightedLength: analysis.weightedLength ?? null,
          growthPackaging: analysis.growthPackaging || null,
        });
      }

      if (action === 'save') {
        const result = runStoreTransaction(() => {
          let queue = queueItem || ensureCandidateWorkflow(candidate.key).queueItem;
          const updated = applyEditorPayload(current, payload);
          const scheduledRaw = payload.scheduledAt;
          const scheduledAt = scheduledRaw === undefined ? current.scheduledAt : (scheduledRaw === null ? null : Number(scheduledRaw));
          if (scheduledRaw != null && !Number.isFinite(scheduledAt)) throw validationError('Invalid schedule time.');
          updated.scheduledAt = scheduledAt;
          const analysis = evaluateDraftQuality(candidate, updated, CONTENT_PIPELINES.has(queue.pipeline) ? queue.pipeline : 'original', {
            relevanceOverride: queue.relevance?.humanOverride || null,
          });
          updated.gates = analysis.gates;
          updated.qualityScore = analysis.score;
          updated.status = current.status === 'published' ? 'published' : 'draft';
          saveDraft(updated, { expectedUpdatedAt: current.updatedAt });
          if (current.status !== 'published') routeCandidate(candidate.key, queue.pipeline, { actor: 'human' });
          queue = getQueueItemByCandidate(candidate.key);
          const saved = getDraft(current.id);
          return { draft: formatDraft(saved), queueItem: formatQueueItem(queue), editor: draftEditorPayload(saved.id) };
        });
        return sendSuccess(result);
      }

      if (action === 'generate') {
        const result = await generateDraftCandidate(current);
        return sendSuccess({ draft: formatDraft(result.saved), output: { decision: result.output.decision, riskFlags: result.output.riskFlags || [] }, editor: draftEditorPayload(result.saved.id) });
      }

      if (action === 'thread-parts') {
        if (queueItem?.pipeline !== 'thread') throw validationError('Thread controls require the thread pipeline.');
        const parts = current.threadParts?.length ? [...current.threadParts] : ['', ''];
        while (parts.length < 2) parts.push('');
        const op = String(payload.op || '');
        if (op === 'add' && parts.length < 6) parts.push('');
        if (op === 'remove' && parts.length > 2) parts.pop();
        if (!['add', 'remove'].includes(op)) throw validationError(`Unknown thread operation: ${op || '(missing)'}`);
        const result = runStoreTransaction(() => {
          saveDraft({
            ...current,
            threadParts: parts,
            editor: { ...(current.editor || {}), pipeline: 'thread', threadParts: [...parts] },
            gates: {},
            status: 'draft',
          }, { expectedUpdatedAt: current.updatedAt });
          routeCandidate(current.candidateKey, 'thread', { actor: 'human' });
          const saved = getDraft(current.id);
          return { draft: formatDraft(saved), editor: draftEditorPayload(saved.id) };
        });
        return sendSuccess(result);
      }

      throw validationError(`Unknown draft action: ${action}`);
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'work' && segments[1] === 'relevance-decision') {
      const payload = await readBody();
      const queueItem = payload.queueItemId == null ? null : getQueueItem(Number(payload.queueItemId));
      const key = queueItem?.candidateKey || String(payload.key || '');
      if (!key) throw validationError('Growth Focus decision requires queueItemId or candidate key.');
      const result = setRelevanceDecision(key, {
        decision: String(payload.decision || ''),
        reason: String(payload.reason || ''),
        actor: 'human',
      });
      return sendSuccess({
        queueItem: formatQueueItem(result.queueItem),
        growthFit: result.growthFit,
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'work' && segments[1] === 'routing-decision') {
      const payload = await readBody();
      const queueItem = payload.queueItemId == null ? null : getQueueItem(Number(payload.queueItemId));
      const key = queueItem?.candidateKey || String(payload.key || '');
      if (!key) throw validationError('Routing decision requires queueItemId or candidate key.');
      const saved = setRoutingDecision(key, {
        decision: String(payload.decision || ''),
        reason: String(payload.reason || ''),
        actor: 'human',
      });
      return sendSuccess({ queueItem: formatQueueItem(saved) });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'queue') {
      const action = segments[1];
      const payload = await readBody();
      const key = String(payload.key || '');

      if (action === 'route') {
        const pipeline = String(payload.pipeline || '');
        if (!['original', 'quote', 'thread', 'reply', 'repost', 'research', 'watch', 'ignore'].includes(pipeline)) {
          throw validationError(`Invalid pipeline: ${pipeline || '(missing)'}`);
        }
        const candidate = getCandidate(key);
        if (!candidate) throw validationError('Candidate not found.');
        const queueItem = routeCandidate(key, pipeline, { actor: 'human' });
        return sendSuccess({ queueItem: formatQueueItem(queueItem), draftId: queueItem.draftId ?? null });
      }

      if (action === 'review') {
        const result = requestQueueReview(key);
        return sendSuccess({ queueItem: formatQueueItem(result.queueItem), draft: formatDraft(result.draft) });
      }

      if (action === 'approve') {
        const result = approveQueueItem(key, { reviewRevision: payload.reviewRevision });
        return sendSuccess({ queueItem: formatQueueItem(result.queueItem), draft: formatDraft(result.draft) });
      }

      if (action === 'complete-repost') {
        if (payload.confirmCompleted !== true) throw validationError('Confirm that you already reposted this source on X.');
        const result = recordManualRepost(key, { actor: 'human' });
        return sendSuccess({ queueItem: formatQueueItem(result.queueItem), action: result.action });
      }

      if (action === 'schedule') {
        const scheduledAt = payload.scheduledAt === undefined ? undefined : (payload.scheduledAt === null ? null : Number(payload.scheduledAt));
        const expiresAt = payload.expiresAt === undefined ? undefined : (payload.expiresAt === null ? null : Number(payload.expiresAt));
        if (scheduledAt != null && !Number.isFinite(scheduledAt)) throw validationError('Invalid main-feed schedule override.');
        if (expiresAt != null && !Number.isFinite(expiresAt)) throw validationError('Invalid main-feed expiry.');
        const queueItem = setMainFeedSchedule(key, {
          scheduledAt,
          expiresAt,
          scheduleUrgency: payload.scheduleUrgency,
        }, { actor: 'human' });
        const scheduleItem = getMainFeedScheduleItem(key);
        const decision = scheduleItem ? recommendMainFeedSchedule(scheduleItem, schedulerContext()) : null;
        return sendSuccess({
          queueItem: formatQueueItem(queueItem),
          schedule: decision
            ? { recommendedAt: decision.recommendedAt ?? null, eligible: Boolean(decision.eligible), reason: decision.reason || '' }
            : null,
        });
      }

      if (action === 'discard') {
        const queueItem = discardCandidateDraft(key);
        return sendSuccess({ queueItem: formatQueueItem(queueItem), draftId: null });
      }

      throw validationError(`Unknown queue action: ${action}`);
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'results') {
      const snapshot = getPerformanceSnapshot(30);
      const audience = getAudienceSummary();
      const followerQuality = getNewFollowerQuality({ since: Date.now() - 24 * 3_600_000 });
      const accountHealth = getAccountHealthSummary();
      const account = snapshot.account;
      const previous = snapshot.previousAccount;
      const followerDelta = account && previous ? Number(account.followers || 0) - Number(previous.followers || 0) : null;
      const network = accountHealth?.networkQuality?.components || {};
      const measured = formatMeasurementSeries(listPublicationMeasurementSeries({ limit: 8 }), { latestOnly: true }).slice(0, 4);
      const technical = formatMeasurementSeries(listPublicationMeasurementSeries({ limit: 20 }));
      const editorialOutcomes = getEditorialOutcomeSummary({ windowMinutes: 1440, limit: 200 });
      const writingStrategyOutcomes = getWritingStrategyOutcomeSummary({ windowMinutes: 1440, limit: 200 });
      const writingStrategyFeedback = await getWritingStrategyFeedbackReadModel({
        windowMinutes: 1440,
        limit: 200,
        outcomes: writingStrategyOutcomes,
      });
      return sendSuccess({
        account: account
          ? {
              followers: account.followers,
              following: account.following,
              posts: account.posts,
              likes: account.likes,
              followerDelta,
              capturedAt: account.capturedAt || null,
              postsList: (snapshot.posts || []).slice(0, 20).map((post) => ({
                text: post.text,
                views: post.views,
                likes: post.likes,
                reposts: post.reposts,
                replies: post.replies,
                publishedAt: post.published_at || post.publishedAt || null,
              })),
            }
          : null,
        audience: {
          followers: audience.followers,
          relevantFollowers: audience.relevant_followers || 0,
        },
        followerQuality,
        conversations: {
          meaningfulInteractions7d: accountHealth?.interactionCounts?.meaningfulInteractions7d || 0,
          responseRate: network.authorResponseRate?.rate ?? null,
          continuationRate: network.conversationContinuationRate?.rate ?? null,
        },
        accountHealth: {
          state: accountHealth.health.state,
          label: label(HEALTH_STATE_COPY, accountHealth.health.state),
          explanation: accountHealth.health.explanation || '',
        },
        measuredPosts: measured,
        technical,
        editorialOutcomes,
        writingStrategyOutcomes,
        writingStrategyEvidence: {
          windowMinutes: writingStrategyFeedback.windowMinutes,
          externalEvidence: writingStrategyFeedback.externalEvidence,
          experimentEvidence: writingStrategyFeedback.experimentEvidence,
          comparisons: writingStrategyFeedback.comparisons,
          agreementInterpretation: writingStrategyFeedback.agreementInterpretation,
          limitations: writingStrategyFeedback.limitations,
        },
        measurementCapabilities: ACCOUNT_PERFORMANCE_CAPABILITIES,
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'results' && segments[1] === 'refresh-performance') {
      const result = await fetchAccountPerformance(ACCOUNT, 20);
      if (!result.error) recordPerformanceSnapshot(result);
      const snapshot = getPerformanceSnapshot(30);
      return sendSuccess({ error: result.error || null, account: snapshot.account || null });
    }

    if (method === 'GET' && segments.length === 1 && ['growth-focus', 'niche'].includes(segments[0])) {
      return sendSuccess(getNicheProfile());
    }

    if (method === 'POST' && segments.length === 1 && ['growth-focus', 'niche'].includes(segments[0])) {
      const payload = await readBody();
      const saved = saveNicheProfile(payload.profile || payload);
      return sendSuccess({ ...saved, queueRecommendationsRefreshed: refreshCandidateRecommendations().refreshed });
    }

    if (method === 'POST' && segments.length === 2 && ['growth-focus', 'niche'].includes(segments[0]) && segments[1] === 'reset') {
      const reset = resetNicheProfile();
      return sendSuccess({ ...reset, queueRecommendationsRefreshed: refreshCandidateRecommendations().refreshed });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'growth-focus' && segments[1] === 'objective') {
      const payload = await readBody();
      return sendSuccess(saveGrowthFocusObjective(editorialObjective(payload.objective)));
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'growth-focus' && segments[1] === 'rescore-candidates') {
      return sendSuccess(rescoreCandidateRelevance());
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'audience') {
      const summary = getAudienceSummary();
      const following = listAudienceProfiles({ youFollow: true, minScore: 0, limit: Math.max(100, summary.following + 20) });
      const followers = listAudienceProfiles({ followsYou: true, minScore: 0, limit: Math.max(100, summary.followers + 20) });
      const outsideFollowing = following
        .filter((profile) => profile.fitBucket === 'outside_niche')
        .sort((left, right) => Number(left.followsYou) - Number(right.followsYou) || left.username.localeCompare(right.username));
      const uncertainFollowing = following
        .filter((profile) => profile.fitBucket === 'uncertain')
        .sort((left, right) => Number(left.followsYou) - Number(right.followsYou) || left.username.localeCompare(right.username));
      const inNicheFollowing = following.filter((profile) => profile.fitBucket === 'in_niche');
      const inNicheFollowers = followers.filter((profile) => profile.fitBucket === 'in_niche');
      return sendSuccess({
        summary: {
          followers: summary.followers,
          following: summary.following,
          relevantFollowers: summary.relevant_followers || 0,
          relevantFollowing: summary.relevant_following || 0,
          targetAccounts: summary.target_accounts || 0,
        },
        counts: {
          outsideFollowing: outsideFollowing.length,
          uncertainFollowing: uncertainFollowing.length,
          inNicheFollowing: inNicheFollowing.length,
          inNicheFollowers: inNicheFollowers.length,
        },
        outsideFollowing: outsideFollowing.map(formatAudienceProfile),
        uncertainFollowing: uncertainFollowing.map(formatAudienceProfile),
        targets: inNicheFollowing.filter((profile) => !profile.followsYou).slice(0, 40).map(formatAudienceProfile),
        relevantFollowers: inNicheFollowers.slice(0, 20).map(formatAudienceProfile),
        aiReview: (() => {
          const review = getAudienceAiReview();
          if (!review) return null;
          return {
            ...review,
            suggestions: (review.suggestions || []).map((suggestion) => ({
              ...suggestion,
              profile: formatAudienceProfile(suggestion.profile),
            })),
          };
        })(),
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'audience' && segments[1] === 'review') {
      const review = await reviewAudienceFollowing();
      return sendSuccess({
        ...review,
        suggestions: (review.suggestions || []).map((suggestion) => ({
          ...suggestion,
          profile: formatAudienceProfile(suggestion.profile),
        })),
      });
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'audience' && segments[1] === 'unfollow') {
      const payload = await readBody();
      if (payload.confirmUnfollow !== true) throw validationError('Explicit unfollow confirmation is required.');
      const username = String(payload.username || '').replace(/^@/, '').trim().toLowerCase();
      if (!username) throw validationError('Username is required.');
      const job = startAudienceUnfollowJob(username);
      return sendJson(202, { state: 'success', data: { jobId: job.id, username: job.username, status: job.status } });
    }

    if (method === 'GET' && segments.length === 3 && segments[0] === 'audience' && segments[1] === 'unfollow') {
      const job = AUDIENCE_UNFOLLOW_JOBS.get(segments[2]);
      if (!job) return sendNotFound('Unfollow job not found.');
      return sendSuccess({
        jobId: job.id,
        username: job.username,
        status: job.status,
        profile: job.profile,
        error: job.error,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
      });
    }

    if (method === 'GET' && segments.length === 1 && segments[0] === 'improve') {
      const queueItems = listQueueItems({ limit: 250 });
      const experiments = listExperiments({ limit: 100 });
      const overview = getLearningOverview();
      const tests = experiments.map((experiment) => formatExperiment(experiment, { queueItems }));
      return sendSuccess({
        tests,
        learning: {
          suggested: overview.suggested,
          accepted: overview.accepted,
          retired: overview.retired,
          rules: (overview.rules || []).map(formatLearnedRule),
        },
      });
    }

    if (method === 'POST' && segments.length === 1 && segments[0] === 'tests') {
      const payload = await readBody();
      const guidedVariants = [payload.variantA, payload.variantB].map((value) => String(value || '').trim()).filter(Boolean);
      const variants = guidedVariants.length >= 2
        ? guidedVariants
        : String(payload.variants || '').split(',').map((value) => value.trim()).filter(Boolean);
      const population = payload.population && typeof payload.population === 'object' && !Array.isArray(payload.population)
        ? payload.population
        : {};
      const experiment = createExperiment({
        name: payload.name,
        hypothesis: payload.hypothesis,
        dimension: payload.dimension,
        population,
        primaryMetric: payload.primaryMetric,
        secondaryMetrics: Array.isArray(payload.secondaryMetrics) ? payload.secondaryMetrics : [],
        variants,
        minimumCompletedPerVariant: Number(payload.minimumCompletedPerVariant || 5),
        status: payload.status || 'draft',
      });
      return sendSuccess({ test: formatExperiment(experiment) });
    }

    if (method === 'POST' && segments.length === 3 && segments[0] === 'tests') {
      const experimentId = Number(segments[1]);
      const action = segments[2];
      const payload = await readBody();
      if (action === 'status') {
        const experiment = setExperimentStatus(experimentId, String(payload.status || ''));
        return sendSuccess({ test: formatExperiment(experiment) });
      }
      if (action === 'assign') {
        const context = payload.context && typeof payload.context === 'object' && !Array.isArray(payload.context)
          ? payload.context
          : {};
        const assignment = assignExperimentVariant(String(payload.key || ''), experimentId, String(payload.variant || ''), {
          context,
          timingHistorySufficient: payload.timingHistorySufficient === true,
        });
        return sendSuccess({ assignment: { candidateKey: assignment.queueItem?.candidateKey, variantLabel: assignment.variantLabel ?? payload.variant } });
      }
      throw validationError(`Unknown test action: ${action}`);
    }

    if (method === 'POST' && segments.length === 2 && segments[0] === 'learning') {
      const action = segments[1];
      const payload = await readBody();
      if (action === 'refresh') {
        const result = refreshLearnedRuleSuggestion({
          experimentId: Number(payload.experimentId),
          baselineLabel: payload.baselineLabel,
          comparisonLabel: payload.comparisonLabel,
          windowMinutes: payload.windowMinutes == null || payload.windowMinutes === '' ? null : Number(payload.windowMinutes),
          mechanismTags: Array.isArray(payload.mechanismTags) ? payload.mechanismTags : [],
        });
        return sendSuccess({
          created: Boolean(result.candidate?.created),
          persisted: result.persisted ? formatLearnedRule(result.persisted) : null,
        });
      }
      if (action === 'accept') {
        const rule = acceptLearnedRule(Number(payload.id));
        return sendSuccess({ rule: formatLearnedRule(rule) });
      }
      if (action === 'retire') {
        const rule = retireLearnedRule(Number(payload.id), { reason: String(payload.reason || '').trim() });
        return sendSuccess({ rule: formatLearnedRule(rule) });
      }
      throw validationError(`Unknown learning action: ${action}`);
    }

    return sendNotFound();
  } catch (err) {
    if (err instanceof SyntaxError) {
      return sendJson(400, { state: 'error', code: 'BAD_REQUEST', message: 'Invalid JSON body.' });
    }
    const conflict = ['DRAFT_CONFLICT', 'APPROVAL_CONFLICT'].includes(err?.code);
    const actionable = conflict || ['WEB_VALIDATION', 'NOT_FOUND_ERROR', 'DOMAIN_VALIDATION'].includes(err?.code);
    if (!actionable) logWebError(err, req);
    const status = err?.code === 'NOT_FOUND_ERROR' ? 404 : conflict ? 409 : actionable ? (err.status === 409 ? 409 : 400) : 500;
    return sendJson(status, {
      state: 'error',
      code: conflict ? err.code : actionable ? 'ACTION_REJECTED' : 'INTERNAL_ERROR',
      message: actionable ? err.message : 'Request failed; inspect server diagnostics using the request ID.',
      requestId: req.webRequestId,
    });
  } finally {
    releaseWebRequest(req);
  }
}

function draftOwnerEvidenceText(draft) {
  if (draft?.editor?.pipeline === 'thread') {
    const parts = Array.isArray(draft?.threadParts) ? draft.threadParts : draft?.editor?.threadParts || [];
    return parts.map((part) => String(part ?? '').trim()).join('\n\n');
  }
  return String(draft?.body ?? draft?.editor?.finalText ?? '').trim();
}

function applyEditorPayload(current, payload) {
  const updated = { ...current };
  let textChanged = false;
  if (payload.operatorContext !== undefined) {
    updated.editor = {
      ...(updated.editor || {}),
      operatorContext: String(payload.operatorContext || '').trim().slice(0, 12_000),
      operatorContextSource: 'human_web',
    };
  }
  if (payload.body !== undefined) {
    const nextBody = String(payload.body ?? '');
    textChanged = nextBody !== String(current.body ?? '');
    updated.body = nextBody;
    updated.editor = { ...(updated.editor || {}), finalText: updated.body };
  }
  if (Array.isArray(payload.threadParts)) {
    const nextParts = payload.threadParts.map((part) => String(part ?? ''));
    textChanged = JSON.stringify(nextParts) !== JSON.stringify(current.threadParts || []);
    updated.threadParts = nextParts;
    updated.body = '';
    updated.editor = { ...(updated.editor || {}), threadParts: [...updated.threadParts], pipeline: 'thread' };
  }
  if (payload.mediaType !== undefined) {
    const mediaType = String(payload.mediaType || 'none');
    if (!MEDIA_TYPES.includes(mediaType)) throw validationError(`Invalid media type: ${mediaType}`);
    const media = {
      ...(updated.editor?.media || {}),
      type: mediaType,
      required: payload.mediaRequired === true || (updated.editor?.media?.required && payload.mediaRequired === undefined),
    };
    if (payload.mediaReason !== undefined) media.reason = String(payload.mediaReason || '');
    if (payload.mediaSource !== undefined) media.source = String(payload.mediaSource || '');
    if (payload.mediaAltText !== undefined) media.altText = String(payload.mediaAltText || '');
    updated.editor = { ...(updated.editor || {}), media };
  }

  if (payload.confirmOwnerEvidence === true) {
    const claimSummary = String(payload.ownerEvidenceNote || '').trim().slice(0, 1_000);
    if (!claimSummary) throw validationError('Owner evidence confirmation requires a short factual/experience note.');
    const exactText = draftOwnerEvidenceText(updated);
    if (!exactText) throw validationError('Owner evidence confirmation requires non-empty draft text.');
    updated.editor = {
      ...(updated.editor || {}),
      ownerEvidence: {
        factsConfirmed: true,
        experienceConfirmed: true,
        claimSummary,
        attestedBy: 'human_web',
        attestedAt: Date.now(),
        textHash: createHash('sha256').update(exactText).digest('hex'),
      },
    };
  } else if (payload.confirmOwnerEvidence === false || textChanged) {
    const editor = { ...(updated.editor || {}) };
    delete editor.ownerEvidence;
    updated.editor = editor;
  }
  return updated;
}
