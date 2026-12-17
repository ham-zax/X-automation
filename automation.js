import { hasRequiredPostCounts, measurementPostCounts, observedCount } from './measurement_counts.js';
import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { fetchAccountPerformance } from './tech_news.js';
import { refreshAllSourceSnapshots, refreshSourceSnapshot } from './source_refresh.js';
import { refreshEditorialPlan } from './editorial.js';
import { authorizeMainFeedContent, findOwnPublishedPostBrowser } from './x_browser_publish.js';
import { getXApiMainFeedCapability, getXApiNotSentProof, publishMainFeedApi } from './x_api_publish.js';
import { refreshEngagementOpportunities } from './engagement.js';
import {
  getAutonomousReplyGrant,
  runAutonomousReplyCycle,
} from './autonomous_reply.js';
import { rankMainFeedItems } from './scheduler.js';
import {
  prepareAutonomousMainFeed,
  refreshGrowthOperatorFollowerState,
} from './autonomous_main_feed.js';
import { reconcileRecordedActionWorkflow } from './pipeline.js';
import {
  closePublicationAttemptUnresolved,
  confirmPublicationAttemptNotSent,
  confirmPublicationAttemptPublished,
  conservativeMainFeedActivityAt,
  ensureLegacyPublicationAttemptMigration,
  markPublicationAttemptInvestigating,
} from './publication_reconciliation.js';
import { getPersonaModelSummary } from './persona.js';
import { classifyPublishedContent } from './writing_strategy.js';
import {
  claimQueueItemForPublication,
  getAccountHealthSummary,
  getAppState,
  getCandidate,
  getDraftByCandidate,
  getPublicationFollowerBaseline,
  getPublicationAttempt,
  getQueueItem,
  listDueMeasurementWindows,
  listAcceptedLearnedRules,
  listApprovedMainFeedItems,
  listPublicationAttempts,
  listQueueItems,
  listRecentMainFeedPublications,
  markPublicationAttemptSendStarted,
  markQueuePublished,
  recordCandidateAction,
  recordPerformanceSnapshot,
  recordPublicationFollowerBaseline,
  recordPublicationMeasurement,
  runStoreTransaction,
  saveDraft,
  saveQueueItem,
  setAppState,
} from './store.js';

const AUTO_POST = String(process.env.AUTO_POST || 'false').toLowerCase() === 'true';
export const AUTO_EDITORIAL_PLAN_REFRESH = String(process.env.AUTO_EDITORIAL_PLAN_REFRESH || 'false').toLowerCase() === 'true';

const AUTOMATION_RUNTIME_STATE_KEY = 'automation_runtime';

function readAutomationRuntimeState() {
  try {
    const raw = getAppState(AUTOMATION_RUNTIME_STATE_KEY, null);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function updateAutomationRuntimeState(patch) {
  try {
    setAppState(AUTOMATION_RUNTIME_STATE_KEY, JSON.stringify({
      ...readAutomationRuntimeState(),
      ...patch,
    }));
  } catch (error) {
    console.log(`[automation] Runtime heartbeat write failed without changing cycle behavior: ${error.message}`);
  }
}

function recordAutomationCycleStart() {
  updateAutomationRuntimeState({
    cycleStartedAt: Date.now(),
    inProgress: true,
  });
}

function recordAutomationCycleSuccess() {
  const finishedAt = Date.now();
  updateAutomationRuntimeState({
    cycleFinishedAt: finishedAt,
    lastHealthyCompletionAt: finishedAt,
    latestError: null,
    inProgress: false,
  });
}

function recordAutomationCycleFailure(error) {
  const finishedAt = Date.now();
  updateAutomationRuntimeState({
    cycleFinishedAt: finishedAt,
    latestError: {
      at: finishedAt,
      message: error instanceof Error ? error.message : String(error),
    },
    inProgress: false,
  });
}

function compactMeasurementContext(summary) {
  const components = summary.networkQuality?.components || {};
  return {
    health: {
      state: summary.health.state,
      reasons: (summary.health.reasons || []).map((reason) => ({ code: reason.code, level: reason.level, evidence: reason.evidence })),
      generatedAt: summary.generatedAt,
    },
    networkContext: {
      targetDiversity: components.targetDiversity?.uniqueTargets ?? 0,
      classDiversity: components.classDiversity?.uniqueClasses ?? 0,
      topicDiversity: components.topicDiversity?.uniqueTopics ?? 0,
      topTargetConcentration: components.topTargetConcentration?.rate ?? null,
      interactionYield: summary.interactionYield?.value ?? null,
      interactionYieldComponents: summary.interactionYield?.components || {},
    },
  };
}

export async function capturePublicationFollowerBaseline({
  queueItemId,
  now = Date.now(),
  account = process.env.X_ACCOUNT || 'ham_zax',
  performanceSource = fetchAccountPerformance,
} = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new Error('Publication baseline now must be numeric.');
  try {
    const existing = getPublicationFollowerBaseline(Number(queueItemId));
    if (['queue_publication_baseline', 'publication_measurement'].includes(existing.source)) {
      return { captured: true, error: null, baseline: existing };
    }
  } catch {
    // No persisted baseline yet; capture one below without affecting publication state.
  }
  const performance = await performanceSource(account, 1);
  if (performance?.error) return { captured: false, error: performance.error, baseline: null };
  const capturedAt = Number(performance?.capturedAt || performance?.profile?.capturedAt || Date.now());
  const followers = observedCount(performance?.profile?.followersCount);
  if (!Number.isFinite(capturedAt) || followers === null) {
    return { captured: false, error: 'Publication follower baseline unavailable from performance read.', baseline: null };
  }
  recordPerformanceSnapshot({ profile: performance.profile, posts: performance.posts || [], capturedAt });
  const queueItem = recordPublicationFollowerBaseline(Number(queueItemId), { followers, capturedAt });
  return {
    captured: true,
    error: null,
    baseline: {
      capturedAt: queueItem.measurementBaselineAt,
      followers: queueItem.measurementBaselineFollowers,
      source: 'queue_publication_baseline',
      delayMinutes: Math.max(0, (queueItem.measurementBaselineAt - queueItem.publishedAt) / 60_000),
    },
  };
}

export async function captureDuePublicationMeasurements({
  now = Date.now(),
  account = process.env.X_ACCOUNT || 'ham_zax',
  performanceSource = fetchAccountPerformance,
  attributionContext = null,
} = {}) {
  const timestamp = Number(now);
  if (!Number.isFinite(timestamp)) throw new Error('Measurement capture now must be numeric.');
  const due = listDueMeasurementWindows(timestamp);
  if (!due.length) return { due: 0, captured: [], skipped: [], error: null };

  const uniqueTweets = new Set(due.map((item) => String(item.tweetId)));
  const performance = await performanceSource(account, Math.max(20, uniqueTweets.size * 2));
  if (performance?.error) return { due: due.length, captured: [], skipped: due, error: performance.error };
  const capturedAt = Number(performance?.capturedAt || performance?.profile?.capturedAt || Date.now());
  // This caller closes its selected windows with richer context below.
  // Letting snapshot import close them first would discard that context.
  recordPerformanceSnapshot({
    profile: performance.profile, posts: performance.posts || [], capturedAt, closePublicationWindows: false,
  });
  const followers = observedCount(performance?.profile?.followersCount);
  if (followers === null) return { due: due.length, captured: [], skipped: due, error: 'Follower count unavailable from performance read.' };
  const postsById = new Map((performance.posts || []).map((post) => [String(post.id || ''), post]));
  const healthContext = compactMeasurementContext(getAccountHealthSummary({ now: capturedAt }));
  const captured = [];
  const skipped = [];

  for (const item of due) {
    const post = postsById.get(String(item.tweetId));
    if (!post) {
      skipped.push({ ...item, reason: 'published_post_not_in_read' });
      continue;
    }
    const counts = measurementPostCounts(post);
    if (!hasRequiredPostCounts(counts) || capturedAt < item.dueAt) {
      skipped.push({ ...item, reason: capturedAt < item.dueAt ? 'snapshot_precedes_due_window' : 'post_counts_unavailable' });
      continue;
    }
    const baseline = getPublicationFollowerBaseline(item.queueItemId, { fallbackFollowers: followers, fallbackAt: capturedAt });
    const suppliedAttribution = typeof attributionContext === 'function'
      ? attributionContext(item) || {}
      : attributionContext || {};
    captured.push(recordPublicationMeasurement({
      queueItemId: item.queueItemId,
      tweetId: item.tweetId,
      windowMinutes: item.windowMinutes,
      baselineAt: baseline.capturedAt,
      baselineFollowers: baseline.followers,
      capturedAt,
      ...counts,
      followers,
      attribution: suppliedAttribution,
      metadata: {
        dueAt: item.dueAt,
        baselineSource: baseline.source,
        baselineDelayMinutes: baseline.delayMinutes,
        followerEvidenceAvailable: baseline.capturedAt < capturedAt,
        ...healthContext,
      },
    }));
  }
  return { due: due.length, captured, skipped, error: null };
}

async function refreshResearch() {
  const refreshed = await refreshAllSourceSnapshots();
  const byKind = new Map(refreshed.results.map((result) => [result.kind, result]));
  return {
    ranked: [
      ...(byKind.get('x_latest')?.candidates || []),
      ...(byKind.get('github_trending')?.candidates || []),
      ...(byKind.get('hn_top')?.candidates || []),
    ],
    viral: byKind.get('x_momentum')?.candidates || [],
    errors: refreshed.errors.map((item) => `${item.kind}: ${item.error}`),
  };
}

async function refreshReplySources() {
  const results = [];
  for (const kind of ['x_latest', 'x_momentum']) results.push(await refreshSourceSnapshot(kind));
  return results.filter((result) => result.error).map((result) => `${result.kind}: ${result.error}`);
}

export async function refreshBackgroundEditorialPlan({
  enabled = AUTO_EDITORIAL_PLAN_REFRESH,
  planner = refreshEditorialPlan,
} = {}) {
  if (!enabled) return { enabled: false, refreshed: false, planId: null, recommendationCount: 0, error: null };
  try {
    const plan = await planner({ objective: 'qualified_growth', refreshSources: false });
    return {
      enabled: true,
      refreshed: true,
      planId: plan?.run?.id ?? null,
      recommendationCount: Array.isArray(plan?.recommendations) ? plan.recommendations.length : 0,
      error: null,
    };
  } catch (error) {
    return { enabled: true, refreshed: false, planId: null, recommendationCount: 0, error: error.message };
  }
}

function publicationAction(pipeline) {
  if (['reply', 'quote', 'repost'].includes(pipeline)) return pipeline;
  return 'direct';
}

function reconciliationText(queueItem, draft) {
  if (queueItem.pipeline === 'thread') {
    return String(draft?.threadParts?.[0] || queueItem.threadParts?.[0] || '').trim();
  }
  return String(draft?.body || queueItem.approvedText || '').trim();
}

function reconciliationStartedAt(queueItem) {
  const send = queueItem.engagement?.send || {};
  const value = queueItem.publishStartedAt || send.postedAt || send.startedAt || queueItem.updatedAt || 0;
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

export async function reconcilePendingBrowserPublications({
  authToken = process.env.AUTH_TOKEN,
  account = process.env.X_ACCOUNT || 'ham_zax',
  finder = findOwnPublishedPostBrowser,
} = {}) {
  ensureLegacyPublicationAttemptMigration();
  const pending = listPublicationAttempts({ states: ['send_started', 'investigating'], oldestFirst: true, limit: 200 })
    .concat(listPublicationAttempts({ state: 'confirmed_published', limit: 200 }))
    .filter((attempt) => ['original', 'quote', 'thread', 'reply', 'repost'].includes(attempt.pipeline));
  if (!pending.length) return { checked: 0, reconciled: [], repaired: [], unresolved: [] };

  const reconciled = [];
  const repaired = [];
  const unresolved = [];
  for (const attempt of pending) {
    const queueItem = getQueueItem(attempt.queueItemId);
    const candidate = getCandidate(attempt.candidateKey);
    if (!queueItem || !candidate) {
      unresolved.push({ attemptId: attempt.attemptId, queueItemId: attempt.queueItemId, reason: queueItem ? 'missing_candidate' : 'missing_queue_item' });
      continue;
    }
    const action = publicationAction(attempt.pipeline);

    if (attempt.state === 'confirmed_published') {
      if (attempt.actionType !== 'repost' && !attempt.outputTweetId && !attempt.outputUrl) {
        unresolved.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, reason: 'confirmed_attempt_missing_output_identity' });
        continue;
      }
      const recorded = recordCandidateAction({
        candidateKey: candidate.key,
        action,
        outputTweetId: attempt.outputTweetId,
        outputUrl: attempt.outputUrl,
        commentary: attempt.approvedContent,
        createdAt: attempt.reconciledAt || attempt.sendStartedAt || attempt.claimedAt || Date.now(),
      });
      const reconciledQueue = reconcileRecordedActionWorkflow(candidate, action, recorded);
      repaired.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, candidateKey: queueItem.candidateKey, action, tweetId: attempt.outputTweetId, url: attempt.outputUrl, status: reconciledQueue?.status || null });
      continue;
    }

    if (attempt.transport === 'x_api_v2') {
      unresolved.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, reason: 'official_api_requires_exact_reconciliation' });
      continue;
    }
    if (!authToken) {
      unresolved.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, reason: 'missing_auth_token' });
      continue;
    }
    if (attempt.pipeline !== 'original') {
      unresolved.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, reason: 'structured_publication_requires_parent_or_thread_verification' });
      continue;
    }
    const draft = getDraftByCandidate(queueItem.candidateKey);
    const text = String(attempt.approvedContent || reconciliationText(queueItem, draft)).trim();
    if (!text) {
      unresolved.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, reason: 'missing_exact_text' });
      continue;
    }

    const identity = await finder(text, { authToken }, {
      account,
      publishedAfter: Math.max(0, Number(attempt.sendStartedAt || reconciliationStartedAt(queueItem)) - 5_000),
    });
    if (!identity?.tweetId) {
      if (attempt.state === 'send_started') {
        markPublicationAttemptInvestigating(attempt.attemptId, {
          reason: 'Live-X reconciliation did not find the exact Original; outcome remains unknown.',
          evidence: { checkedLiveX: true, exactText: text, found: false, account },
        });
      }
      unresolved.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, reason: 'not_found_on_live_x' });
      continue;
    }

    const observedPublishedAt = identity.publishedAt ? Date.parse(identity.publishedAt) : NaN;
    const reconciledAt = Number.isFinite(observedPublishedAt) ? observedPublishedAt : Date.now();
    confirmPublicationAttemptPublished(attempt.attemptId, {
      outputTweetId: identity.tweetId,
      outputUrl: identity.url || null,
      evidence: { checkedLiveX: true, exactText: text, found: true, account, tweetId: identity.tweetId },
      now: reconciledAt,
    });
    const recorded = recordCandidateAction({
      candidateKey: candidate.key,
      action,
      outputTweetId: identity.tweetId,
      outputUrl: identity.url || null,
      commentary: text,
      createdAt: reconciledAt,
    });
    const reconciledQueue = reconcileRecordedActionWorkflow(candidate, action, recorded);
    reconciled.push({ attemptId: attempt.attemptId, queueItemId: queueItem.id, candidateKey: queueItem.candidateKey, action, tweetId: identity.tweetId, url: identity.url || null, status: reconciledQueue?.status || null });
  }
  return { checked: pending.length, reconciled, repaired, unresolved };
}

function publicationCommentary(item) {
  return item.pipeline === 'thread' ? (item.threadParts || []).join('\n\n') : String(item.body || item.text || '');
}

export async function processMainFeedQueue({
  now = Date.now(),
  autoPost = AUTO_POST,
  apiAccessToken = process.env.X_API_ACCESS_TOKEN,
  account = process.env.X_ACCOUNT,
  accountId = process.env.X_ACCOUNT_ID,
  apiFetch = globalThis.fetch,
} = {}) {
  const currentTime = Number(now);
  if (!Number.isFinite(currentTime)) throw new Error('processMainFeedQueue requires a numeric now timestamp.');
  const items = listApprovedMainFeedItems({ automatedOnly: true, limit: 100 });
  const recentPosts = listRecentMainFeedPublications({ limit: 20 });
  const unresolvedActivityAt = conservativeMainFeedActivityAt();
  const lastMainFeedPostAt = Math.max(Number(recentPosts[0]?.publishedAt || 0), Number(unresolvedActivityAt || 0)) || null;
  const decisions = rankMainFeedItems(items, {
    now: currentTime,
    recentPosts,
    lastMainFeedPostAt,
    learnedRules: listAcceptedLearnedRules({ limit: 500 }),
  });
  const eligible = decisions.filter((item) => item.eligible);
  if (!eligible.length) return { action: items.length ? 'blocked' : 'no-main-feed', decision: null, decisions };
  const capabilityFor = (item) => getXApiMainFeedCapability(item, { accessToken: apiAccessToken, account, accountId });
  const decision = eligible.find((item) => capabilityFor(item.item).supported) || eligible[0];
  const capability = capabilityFor(decision.item);
  if (decision.recommendedAt > currentTime) {
    return { action: 'scheduled-wait', decision, decisions, transportCapability: capability };
  }
  if (!autoPost) return { action: 'preview', decision, decisions, transportCapability: capability };
  const personaVersion = getPersonaModelSummary().version;
  if (decision.item.pipeline !== 'repost'
    && decision.item.approvalAuthority?.type === 'mission_agent'
    && String(decision.item.behavior?.personaModelVersion || '') !== String(personaVersion || '')) {
    return {
      action: 'persona-stale',
      decision,
      decisions,
      transportCapability: capability,
      error: `Delegated approval used persona ${decision.item.behavior?.personaModelVersion || 'unknown'}; current persona is ${personaVersion || 'unknown'}. Re-review before publication.`,
    };
  }
  if (!capability.supported) {
    return {
      action: 'transport-blocked',
      decision,
      decisions,
      transportCapability: capability,
      error: capability.reason || 'No compliant X mutation transport is configured.',
    };
  }

  const contentGate = authorizeMainFeedContent(decision.item);
  const transportName = 'x_api_v2';
  let claimed = null;
  let attempt = null;
  const claimLost = new Error('The exact approved version changed before send.');

  let output;
  try {
    output = await publishMainFeedApi(decision.item, { accessToken: apiAccessToken }, {
      account, accountId, contentGate, fetchImpl: apiFetch,
      beforeDispatch: (identity) => {
        const checkedAt = Date.now();
        const claim = runStoreTransaction(() => {
          const result = claimQueueItemForPublication(decision.item.id, {
            expectedUpdatedAt: decision.item.updatedAt,
            now: checkedAt,
            transport: transportName,
            claimHolder: 'automation',
          });
          if (!result || JSON.stringify(result.queueItem.approvalSnapshot) !== JSON.stringify(decision.item.approvalSnapshot)) {
            throw claimLost;
          }
          const started = markPublicationAttemptSendStarted(result.attempt.attemptId, {
            now: checkedAt,
            preSendEvidence: {
              transport: transportName, capabilityCode: capability.code, authorityRevalidatedAt: checkedAt,
              accountId: identity.id, accountUsername: identity.username,
            },
          });
          return { queueItem: result.queueItem, attempt: started };
        });
        claimed = claim.queueItem;
        attempt = claim.attempt;
        return true;
      },
    });
  } catch (error) {
    const message = String(error?.message || error || 'Publication transport failed.');
    if (!attempt) {
      if (error === claimLost) return { action: 'claim-lost', decision, decisions };
      return { action: 'transport-blocked', decision, decisions, transportCapability: capability, error: message };
    }
    const notSentProof = getXApiNotSentProof(error);
    if (notSentProof) {
      const resolved = confirmPublicationAttemptNotSent(attempt.attemptId, {
        reason: message,
        evidence: {
          sendBoundaryCrossed: false,
          transport: transportName,
          code: error?.code || null,
          status: error?.status || null,
          notSentProof,
        },
      });
      return { action: 'not-sent', decision, decisions, attempt: resolved.attempt, queueItem: resolved.queueItem, error: message };
    }

    const uncertain = closePublicationAttemptUnresolved(attempt.attemptId, {
      reason: `Transport result requires reconciliation and must not be retried automatically: ${message}`,
      evidence: {
        transport: transportName,
        code: error?.code || null,
        outcomeKnown: false,
        automaticReconciliationAvailable: false,
      },
      executionEvidence: {
        tweetId: error?.tweetId || null,
        url: error?.url || null,
        threadTweetIds: Array.isArray(error?.threadTweetIds) ? error.threadTweetIds : [],
      },
      outputTweetId: error?.tweetId || null,
      outputUrl: error?.url || null,
    });
    return {
      action: 'posted-recording-incomplete',
      decision,
      decisions,
      attempt: uncertain.attempt,
      queueItem: uncertain.queueItem,
      tweetId: error?.tweetId || null,
      url: error?.url || null,
      threadTweetIds: error?.threadTweetIds || null,
      error: uncertain.attempt.lastError,
    };
  }

  const publishedAt = Date.now();
  confirmPublicationAttemptPublished(attempt.attemptId, {
    outputTweetId: output.tweetId,
    outputUrl: output.url || null,
    evidence: {
      transport: transportName,
      transportReturnedTweetId: Boolean(output.tweetId),
      tweetId: output.tweetId,
      threadTweetIds: output.threadTweetIds || null,
    },
    executionEvidence: output.result || {},
    now: publishedAt,
  });

  let queueItem;
  try {
    queueItem = markQueuePublished(claimed.id, output.tweetId, output.url || null, { publishedAt });
  } catch (error) {
    const current = saveQueueItem({
      ...claimed,
      status: 'publishing',
      outputTweetId: output.tweetId,
      outputUrl: output.url || null,
      publishError: `Publication attempt is confirmed published, but the queue transition is incomplete: ${error.message}`,
    });
    return {
      action: 'posted-recording-incomplete',
      decision,
      decisions,
      attempt: getPublicationAttempt(attempt.attemptId),
      queueItem: current,
      tweetId: output.tweetId,
      url: output.url || null,
      error: current.publishError,
    };
  }

  try {
    if (decision.item.draft) {
      saveDraft({ ...decision.item.draft, status: 'published', publishedTweetId: output.tweetId });
    }
    recordCandidateAction({
      candidateKey: decision.item.candidateKey,
      action: publicationAction(decision.item.pipeline),
      outputTweetId: output.tweetId,
      outputUrl: output.url || null,
      commentary: publicationCommentary(decision.item),
    });
  } catch (error) {
    queueItem = saveQueueItem({
      ...queueItem,
      publishError: `Published, but local draft/action recording is incomplete: ${error.message}`,
    });
    return {
      action: 'posted-recording-incomplete',
      decision,
      decisions,
      queueItem,
      tweetId: output.tweetId,
      url: output.url || null,
      error: queueItem.publishError,
    };
  }

  return { action: 'posted', decision, decisions, queueItem, tweetId: output.tweetId, url: output.url || null };
}

export async function runEngagementAutonomousCycle({
  refreshSources = true,
  refreshTargetTimelines = true,
  researchErrors = [],
} = {}) {
  let publicationReconciliation = { checked: 0, reconciled: [], unresolved: [] };
  try {
    publicationReconciliation = await reconcilePendingBrowserPublications();
    if (publicationReconciliation.reconciled.length) {
      console.log(`[automation] Reconciled ${publicationReconciliation.reconciled.length} ambiguous browser publication(s) from live X.`);
    }
    if (publicationReconciliation.repaired?.length) {
      console.log(`[automation] Replayed local records for ${publicationReconciliation.repaired.length} already-confirmed publication(s).`);
    }
  } catch (error) {
    publicationReconciliation = { checked: 0, reconciled: [], unresolved: [], error: error.message };
    console.log(`[automation] Browser publication reconciliation failed without enabling retry: ${error.message}`);
  }

  const sourceErrors = [...researchErrors];
  if (refreshSources) sourceErrors.push(...await refreshReplySources());

  let engagement = { items: [], activeConversations: [], newOpportunities: [], refreshed: 0, rejected: 0, expired: 0, errors: [], refreshFailed: false };
  try {
    engagement = await refreshEngagementOpportunities({ refreshTargetTimelines });
    const nextEngagement = engagement.items[0];
    if (nextEngagement) {
      console.log(`[automation] Engage Next leader: ${Math.round(nextEngagement.priority)}/100 @${nextEngagement.targetUsername} ${nextEngagement.engagementKind}.`);
    } else {
      console.log('[automation] No actionable Engage Next items this cycle.');
    }
    if (engagement.errors.length) console.log(`[automation] Partial engagement read errors: ${engagement.errors.join(' | ')}`);
  } catch (error) {
    engagement.errors = [error.message];
    engagement.refreshFailed = true;
    console.log(`[automation] Engagement refresh failed: ${error.message}`);
  }

  let autonomousReplies = { active: false, reason: getAutonomousReplyGrant().state, decisions: [] };
  try {
    autonomousReplies = await runAutonomousReplyCycle({
      refreshErrors: [...sourceErrors, ...engagement.errors],
      refreshFailed: engagement.refreshFailed,
    });
    if (autonomousReplies.blocked) {
      console.log(`[automation] Autonomous reply mutation blocked: ${autonomousReplies.runtime?.lastError || autonomousReplies.reason}.`);
    } else if (autonomousReplies.active && autonomousReplies.due !== false) {
      const counts = autonomousReplies.runtime?.lastDecisionCounts || { sent: 0, review: 0, skipped: 0 };
      console.log(`[automation] Autonomous replies ${autonomousReplies.grant.mode}: ${counts.sent} send candidate(s), ${counts.review} review, ${counts.skipped} skipped.`);
    } else if (autonomousReplies.active) {
      console.log(`[automation] Autonomous replies running; next evaluation ${autonomousReplies.runtime?.nextExpectedRefreshAt ? new Date(autonomousReplies.runtime.nextExpectedRefreshAt).toLocaleString() : 'on the next eligible refresh'}.`);
    }
  } catch (error) {
    autonomousReplies = { active: true, error: error.message, decisions: [] };
    console.log(`[automation] Autonomous reply cycle failed without stopping the daemon: ${error.message}`);
  }

  return { engagement, autonomousReplies, sourceErrors, publicationReconciliation };
}

async function runCycleBody() {
  let measurements = { due: 0, captured: [], skipped: [], error: null };
  try {
    measurements = await captureDuePublicationMeasurements();
    if (measurements.captured.length) console.log(`[automation] Captured ${measurements.captured.length} due publication measurement window(s).`);
    if (measurements.error) console.log(`[automation] Measurement capture skipped: ${measurements.error}`);
  } catch (error) {
    measurements.error = error.message;
    console.log(`[automation] Measurement capture failed: ${error.message}`);
  }
  let styleClassification = { requested: 0, classified: 0, reused: 0, error: null };
  if (measurements.captured.length) {
    const queueItemIds = [...new Set(measurements.captured.map((measurement) => Number(measurement.queueItemId)).filter(Number.isFinite))];
    try {
      const classified = await classifyPublishedContent({ queueItemIds, limit: queueItemIds.length || 1 });
      styleClassification = { ...classified, error: null };
      if (classified.classified) console.log(`[automation] Classified ${classified.classified} measured publication style(s) for own-account learning.`);
    } catch (error) {
      styleClassification.error = error.message;
      console.log(`[automation] Publication style classification skipped without changing measurement state: ${error.message}`);
    }
  }

  let growthOperatorFollowers;
  try {
    growthOperatorFollowers = await refreshGrowthOperatorFollowerState();
    if (growthOperatorFollowers.required && growthOperatorFollowers.error) {
      console.log(`[automation] Growth Operator follower refresh unavailable; continuing from last-known state: ${growthOperatorFollowers.error}`);
    }
  } catch (error) {
    growthOperatorFollowers = { required: true, fresh: false, error: error.message };
    console.log(`[automation] Growth Operator follower refresh failed without stopping the daemon: ${error.message}`);
  }

  const research = await refreshResearch();
  const editorialPlanRefresh = await refreshBackgroundEditorialPlan();
  if (editorialPlanRefresh.refreshed) {
    console.log(`[automation] Editorial plan ${editorialPlanRefresh.planId ?? 'unknown'}: ${editorialPlanRefresh.recommendationCount} recommendation(s).`);
  } else if (editorialPlanRefresh.error) {
    console.log(`[automation] Editorial plan refresh failed: ${editorialPlanRefresh.error}`);
  }
  const top = [...research.viral, ...research.ranked].sort((a, b) => b.score - a.score)[0] || null;
  if (top) {
    console.log(`[automation] Research leader: ${top.score}/100 ${top.source} ${top.title}`);
  } else {
    console.log('[automation] No research candidates this cycle.');
  }
  if (research.errors.length) console.log(`[automation] Partial research errors: ${research.errors.join(' | ')}`);

  const { engagement, autonomousReplies, publicationReconciliation } = await runEngagementAutonomousCycle({
    refreshSources: false,
    refreshTargetTimelines: true,
    researchErrors: research.errors,
  });

  let autonomousMainFeedPreparation;
  try {
    autonomousMainFeedPreparation = await prepareAutonomousMainFeed({
      editorialAlreadyRefreshed: editorialPlanRefresh.refreshed,
    });
    if (autonomousMainFeedPreparation.action === 'approved') {
      console.log(`[automation] Delegated Growth Operator preparation approved queue item ${autonomousMainFeedPreparation.queueItemId}.`);
    } else if (autonomousMainFeedPreparation.action !== 'noop') {
      console.log(`[automation] Delegated Growth Operator preparation: ${autonomousMainFeedPreparation.reason}.`);
    }
  } catch (error) {
    autonomousMainFeedPreparation = { action: 'error', reason: 'mission_preparation_failed', error: error.message };
    console.log(`[automation] Delegated Growth Operator preparation failed without stopping the daemon: ${error.message}`);
  }

  const mainFeed = await processMainFeedQueue();
  let publicationBaseline = null;
  const publicationReachedPublishedState = ['posted', 'posted-recording-incomplete'].includes(mainFeed.action)
    && mainFeed.queueItem?.status === 'published'
    && Boolean(mainFeed.tweetId);
  if (publicationReachedPublishedState) {
    try {
      publicationBaseline = await capturePublicationFollowerBaseline({ queueItemId: mainFeed.queueItem.id });
      if (publicationBaseline.captured) console.log(`[automation] Captured publication follower baseline for queue item ${mainFeed.queueItem.id}.`);
      else console.log(`[automation] Publication baseline capture skipped: ${publicationBaseline.error}`);
    } catch (error) {
      publicationBaseline = { captured: false, error: error.message, baseline: null };
      console.log(`[automation] Publication baseline capture failed without changing publish state: ${error.message}`);
    }
  }
  if (mainFeed.action === 'preview') {
    console.log(`[automation] Main-feed preview: ${mainFeed.decision.reason}`);
    console.log('[automation] AUTO_POST=false; no claim or publication write performed.');
  } else if (mainFeed.action === 'scheduled-wait') {
    console.log(`[automation] Main-feed recommendation waits until ${new Date(mainFeed.decision.recommendedAt).toLocaleString()}: ${mainFeed.decision.reason}`);
  } else if (mainFeed.action === 'posted') {
    console.log(`[automation] Published ${mainFeed.decision.item.pipeline} queue item ${mainFeed.decision.item.id} as ${mainFeed.tweetId}.`);
  } else if (mainFeed.action === 'not-sent') {
    console.log(`[automation] Publication transport proved the action was not sent; queue item returned to approved: ${mainFeed.error}`);
  } else if (mainFeed.action === 'posted-recording-incomplete') {
    console.log(`[automation] Publication outcome requires reconciliation and will not be retried automatically: ${mainFeed.error}`);
  } else if (mainFeed.action === 'claim-lost') {
    console.log('[automation] Main-feed recommendation changed before claim; no publication request was made.');
  } else if (mainFeed.action === 'transport-blocked') {
    console.log(`[automation] Main-feed mutation blocked without claiming queue work: ${mainFeed.error}`);
  } else if (mainFeed.action === 'blocked') {
    console.log('[automation] Approved main-feed items exist, but none currently pass scheduler eligibility.');
  } else {
    console.log('[automation] No approved automated main-feed items this cycle.');
  }
  return {
    ...mainFeed,
    top,
    engagement,
    autonomousReplies,
    publicationReconciliation,
    measurements,
    styleClassification,
    publicationBaseline,
    editorialPlanRefresh,
    growthOperatorFollowers,
    autonomousMainFeedPreparation,
    errors: [
      ...research.errors,
      ...engagement.errors,
      ...(measurements.error ? [measurements.error] : []),
      ...(styleClassification.error ? [styleClassification.error] : []),
      ...(growthOperatorFollowers?.error ? [growthOperatorFollowers.error] : []),
      ...(autonomousMainFeedPreparation?.error ? [autonomousMainFeedPreparation.error] : []),
    ],
  };
}

export async function runCycle() {
  recordAutomationCycleStart();
  try {
    const cycleResult = await runCycleBody();
    recordAutomationCycleSuccess();
    return cycleResult;
  } catch (error) {
    recordAutomationCycleFailure(error);
    throw error;
  }
}

function installAutomationSignalHandlers() {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      if (readAutomationRuntimeState().inProgress === true) {
        recordAutomationCycleFailure(new Error(`Automation cycle interrupted by ${signal}.`));
      }
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
}

async function main() {
  if (process.argv.includes('--measurements-only')) {
    console.log(JSON.stringify(await captureDuePublicationMeasurements()));
    return;
  }
  const once = process.argv.includes('--once');
  if (!once) {
    console.log('[automation] Continuous background operation is disabled. Live X browsing and autonomous operation require a reasoning-agent-owned Growth Run. Use --once only for an explicit maintenance cycle.');
    return;
  }
  await runCycle();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  installAutomationSignalHandlers();
  main().catch((error) => {
    console.error(`[automation] Fatal error: ${error.message}`);
    process.exit(1);
  });
}
