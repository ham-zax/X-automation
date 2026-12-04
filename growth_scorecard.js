import { DomainValidationError } from './errors.js';
import { analyzeGrowthPerformance, detectDeboostDays } from './growth_performance_learning.js';
import { evaluateSilentReplyDeboost } from './health.js';
import { DEFAULT_GROWTH_POLICY } from './growth_product_policy.js';

const DAY_MS = 86_400_000;
const MAIN_FEED = new Set(['original', 'quote', 'thread']);
const WATCH_TARGETS = Object.freeze({
  medianViewsTarget: 15,
  breakoutHitRateTarget: 0.4,
  authorReplyBackRateTarget: 0.3,
  mainFeedWeeklyTarget: 6,
});

const observed = (value) => Number.isFinite(value) && value >= 0;
const dated = (value) => Number.isFinite(value) && value > 0;
const username = (value) => String(value ?? '').trim().replace(/^@/, '').toLowerCase();
const sameId = (left, right) => Boolean(left && right && String(left) === String(right));

function followerSummary(history, inWindow, windowStartAt, now) {
  const entries = history.filter((entry) => dated(entry.observedAt) && entry.observedAt <= now
    && observed(entry.followers)).sort((a, b) => a.observedAt - b.observedAt);
  const recent = entries.filter((entry) => inWindow(entry.observedAt));
  const current = entries.at(-1);
  const prior = entries.findLast((entry) => entry.observedAt <= windowStartAt);
  const baseline = prior ?? (recent.length >= 2 ? recent[0] : null);
  return {
    current: current?.followers ?? null,
    baseline: baseline?.followers ?? null,
    netDelta: baseline && recent.length && current.observedAt > baseline.observedAt
      ? current.followers - baseline.followers : null,
    observationsInWindow: recent.length,
  };
}

function mutualSummary(profiles, events, inWindow, now) {
  const mutualSince = new Map();
  const followEvents = new Map();
  for (const event of events) {
    const handle = username(event.username);
    const at = event.occurredAt;
    if (!handle || !dated(at) || at > now) continue;
    if (event.eventType === 'mutual_reached') {
      mutualSince.set(handle, Math.min(mutualSince.get(handle) ?? at, at));
    }
    if (event.eventType === 'target_follow' || event.eventType === 'we_followed') {
      const state = followEvents.get(handle) ?? {};
      state[event.eventType] = Math.min(state[event.eventType] ?? at, at);
      followEvents.set(handle, state);
    }
  }
  for (const [handle, state] of followEvents) {
    if (!state.target_follow || !state.we_followed) continue;
    const at = Math.max(state.target_follow, state.we_followed);
    mutualSince.set(handle, Math.min(mutualSince.get(handle) ?? at, at));
  }
  const mutuals = new Set(profiles.filter((profile) => !(profile.firstSeenAt > now)
    && (profile.mutual || profile.relationshipStage === 'mutual'
      || (profile.followsYou ?? profile.followsUs) && (profile.youFollow ?? profile.weFollow)))
    .map((profile) => username(profile.username)).filter(Boolean));
  return {
    total: mutuals.size,
    newInWindow: [...mutualSince.values()].filter(inWindow).length,
  };
}

function targetUsername(attempt) {
  const identity = attempt.sourceIdentity || {};
  return username(attempt.targetUsername || identity.targetUsername
    || /(?:x|twitter)\.com\/([^/]+)\/status\//i.exec(attempt.targetUrl || identity.sourceUrl || attempt.candidateKey || '')?.[1]);
}

function countTargetReplies(replies, events) {
  const counts = new Map();
  for (const event of events) {
    if (event.eventType !== 'target_reply') continue;
    const author = username(event.username ?? event.targetUsername);
    const parentId = event.ourTweetId || event.metadata?.parentOurTweetId;
    let best;
    let bestStrength = 0;
    for (const reply of replies) {
      const delay = event.occurredAt - reply.createdAt;
      if (delay < 0 || delay > 3 * DAY_MS || (author && reply.targetUsername && author !== reply.targetUsername)) continue;
      let strength = 0;
      if (parentId) {
        if (sameId(parentId, reply.outputTweetId)) strength = 3;
      } else if (sameId(event.sourceTweetId, reply.sourceTweetId) || sameId(event.candidateKey, reply.candidateKey)) {
        strength = 2;
      } else if (author && author === reply.targetUsername) {
        strength = 1;
      }
      if (strength > bestStrength) {
        best = reply;
        bestStrength = strength;
      }
    }
    if (best) counts.set(best.outputTweetId, (counts.get(best.outputTweetId) ?? 0) + 1);
  }
  return counts;
}

function watchlistSummary(targets, inWindow, now) {
  const active = targets.filter((target) => target.enabled !== false && !(target.addedAt > now));
  const lastRefresh = (target) => Math.max(...[target.refreshedAt, target.updatedAt].filter(dated), 0);
  return {
    activeCount: active.length,
    maxActive: 60,
    addedInWindow: targets.filter((target) => inWindow(target.addedAt)).length,
    refreshedInWindow: targets.filter((target) => inWindow(lastRefresh(target))).length,
    staleCount: active.filter((target) => {
      const lastSeen = lastRefresh(target) || target.addedAt;
      return dated(lastSeen) && lastSeen < now - 14 * DAY_MS;
    }).length,
  };
}

function observedTotal(posts, field) {
  const values = posts.map((post) => post[field]).filter(observed);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
}

function scoreRate(trials, successes) {
  return {
    rawRate: trials ? successes / trials : null,
    smoothedRate: trials ? (successes + 1) / (trials + 4) : null,
  };
}

function watchSignals(views, breakoutHitRate, authorReplyBackRate, mainFeedWeekly) {
  const sorted = views.sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianViews = !sorted.length ? null : sorted.length % 2
    ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const status = medianViews == null || breakoutHitRate == null || authorReplyBackRate == null
    ? 'insufficient_data'
    : medianViews >= WATCH_TARGETS.medianViewsTarget && breakoutHitRate >= WATCH_TARGETS.breakoutHitRateTarget
      && authorReplyBackRate >= WATCH_TARGETS.authorReplyBackRateTarget && mainFeedWeekly >= WATCH_TARGETS.mainFeedWeeklyTarget
      ? 'met' : 'in_progress';
  return { ...WATCH_TARGETS, medianViews, breakoutHitRate, authorReplyBackRate, mainFeedWeekly, status };
}

export async function getGrowthScorecard(options) {
  const {
    getPerformanceSnapshot,
    getSilentReplyDeboostStatus,
    listGrowthFollowerHistory,
    listRelationshipEvents,
    readPublishedAttempts,
    readRelationshipProfiles,
  } = await import('./store.js');
  const { getXSignalWatchlist } = await import('./x_discovery.js');
  return buildGrowthScorecard({
    getPerformanceSnapshot, getSilentReplyDeboostStatus, getXSignalWatchlist, listGrowthFollowerHistory,
    listRelationshipEvents, readPublishedAttempts, readRelationshipProfiles,
  }, options);
}

export function buildGrowthScorecard(store, { windowDays = 14, now = Date.now() } = {}) {
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 90) {
    throw new DomainValidationError('Scorecard windowDays must be an integer from 1 to 90.');
  }
  if (!Number.isFinite(now)) throw new DomainValidationError('Scorecard now must be a finite timestamp.');

  const windowStartAt = now - windowDays * DAY_MS;
  const inWindow = (at) => dated(at) && at >= windowStartAt && at <= now;
  const readSince = Math.min(windowStartAt, now - 7 * DAY_MS);
  const history = store.listGrowthFollowerHistory({ limit: Number.MAX_SAFE_INTEGER });
  const { posts } = store.getPerformanceSnapshot(-1, { since: readSince, until: now });
  const metricsById = new Map(posts.map((post) => [String(post.tweet_id), post]));
  const attempts = store.readPublishedAttempts({ since: readSince, until: now });
  const byTweet = new Map();
  for (const attempt of attempts) {
    if (attempt.state !== 'confirmed_published' || !attempt.outputTweetId) continue;
    const outputTweetId = String(attempt.outputTweetId);
    if (byTweet.has(outputTweetId)) continue;
    const post = metricsById.get(outputTweetId);
    const createdAt = post?.published_at || attempt.sendStartedAt || attempt.createdAt;
    if (!dated(createdAt) || createdAt < readSince || createdAt > now) continue;
    byTweet.set(outputTweetId, { ...attempt, outputTweetId, createdAt, targetUsername: targetUsername(attempt),
      sourceTweetId: attempt.sourceTweetId || attempt.targetTweetId || attempt.sourceIdentity?.sourceTweetId });
  }

  const profiles = store.readRelationshipProfiles({ limit: 10_000 });
  const handles = new Set([...profiles.map((profile) => username(profile.username)), ...[...byTweet.values()]
    .map((attempt) => attempt.targetUsername)].filter(Boolean));
  const events = [...handles].flatMap((handle) => store.listRelationshipEvents(handle, { until: now, limit: 10_000 }))
    .filter((event) => dated(event.occurredAt) && event.occurredAt <= now && event.metadata?.invalidated !== true);
  const replies = [...byTweet.values()].filter((attempt) => attempt.pipeline === 'reply')
    .sort((a, b) => b.createdAt - a.createdAt);
  const targetReplies = countTargetReplies(replies, events);

  const metrics = posts.flatMap((post) => {
    const attempt = byTweet.get(String(post.tweet_id));
    const publishedAt = attempt?.createdAt || post.published_at;
    return inWindow(publishedAt) && post.captured_at >= publishedAt && post.captured_at <= now
      ? [{ ...post, published_at: publishedAt, pipeline: attempt?.pipeline || post.pipeline }] : [];
  });
  const deboostDays = detectDeboostDays(metrics);
  const regimeClean = (at) => !deboostDays.deboostDaySet.has(new Date(at).toISOString().slice(0, 10));
  const windowAttempts = [...byTweet.values()].filter((attempt) => inWindow(attempt.createdAt));
  const cleanReplies = replies.filter((reply) => inWindow(reply.createdAt) && regimeClean(reply.createdAt));
  const replyBacks = cleanReplies.filter((reply) => targetReplies.has(reply.outputTweetId)).length;
  const authorReplyBackRate = { replies: cleanReplies.length, replyBacks, ...scoreRate(cleanReplies.length, replyBacks) };
  const cleanMetrics = metrics.filter((post) => regimeClean(post.published_at)
    && [post.views, post.likes, post.replies].every(observed));
  const breakouts = cleanMetrics.filter((post) => post.views >= 10 || post.likes + post.replies >= 1).length;
  const breakoutHitRate = { measured: cleanMetrics.length, breakouts, ...scoreRate(cleanMetrics.length, breakouts) };

  const measuredReplies = replies.flatMap((reply) => {
    const post = metricsById.get(reply.outputTweetId);
    return post && observed(post.views) && post.captured_at >= reply.createdAt
      ? [{ createdAt: reply.createdAt, views: post.views, likes: post.likes, replies: post.replies,
        targetReplies: targetReplies.get(reply.outputTweetId) ?? 0 }] : [];
  });
  const cohort = evaluateSilentReplyDeboost({ replies: measuredReplies, now });
  const health = store.getSilentReplyDeboostStatus?.({ now }) ?? cohort;
  const mature = measuredReplies.filter((reply) => reply.createdAt >= now - 3 * DAY_MS
    && reply.createdAt <= now - DAY_MS / 2);
  const deboost = {
    active: health.active, state: health.state, cooldownUntil: health.cooldownUntil, probeMode: health.probeMode,
    matureReplies72h: cohort.evidence.matureCount,
    p90Views72h: cohort.evidence.p90Views,
    totalEngagement72h: mature.reduce((sum, reply) => sum + (reply.likes || 0) + (reply.replies || 0) + reply.targetReplies, 0),
    deboostDaysInWindow: deboostDays.deboostDays,
  };

  const feed = windowAttempts.filter((attempt) => MAIN_FEED.has(attempt.pipeline));
  const feedMetrics = feed.flatMap((attempt) => {
    const post = metricsById.get(attempt.outputTweetId);
    return post && post.captured_at >= attempt.createdAt ? [post] : [];
  });
  const mainFeed = {
    originals: feed.filter((attempt) => attempt.pipeline === 'original').length,
    quotes: feed.filter((attempt) => attempt.pipeline === 'quote').length,
    threads: feed.filter((attempt) => attempt.pipeline === 'thread').length,
    total: feed.length,
    profileVisits: observedTotal(feedMetrics, 'profile_visits'),
    newFollows: observedTotal(feedMetrics, 'new_follows'),
  };
  const topExchanges = replies.filter((reply) => inWindow(reply.createdAt)).map((reply) => {
    const snapshot = metricsById.get(reply.outputTweetId);
    const post = snapshot?.captured_at >= reply.createdAt ? snapshot : null;
    const responses = targetReplies.get(reply.outputTweetId) ?? 0;
    return {
      tweetId: reply.outputTweetId, targetUsername: reply.targetUsername || null, pipeline: reply.pipeline,
      views: post?.views ?? null, likes: post?.likes ?? null,
      replies: responses ? Math.max(post?.replies ?? 0, responses) : post?.replies ?? null,
      excerpt: String(reply.approvedContent || post?.text || '').replace(/\s+/g, ' ').trim().slice(0, 160),
    };
  }).filter((post) => post.replies > 0 || post.likes > 0 || post.views > 0)
    .sort((a, b) => b.replies - a.replies || b.likes - a.likes || b.views - a.views).slice(0, 3);

  const learning = analyzeGrowthPerformance({ metrics, attempts: windowAttempts, relationshipEvents: events,
    followerHistory: history, policy: { learning: { ...DEFAULT_GROWTH_POLICY.learning, lookbackDays: windowDays } }, now });
  return {
    windowDays, generatedAt: now, windowStartAt,
    followers: followerSummary(history, inWindow, windowStartAt, now),
    mutuals: mutualSummary(profiles, events, inWindow, now),
    authorReplyBackRate, breakoutHitRate, deboost, mainFeed, topExchanges,
    watchlist: watchlistSummary(store.getXSignalWatchlist({ includeTimestamps: true }).targets, inWindow, now),
    learningDigest: learning.smallAccount.digest.slice(0, 4),
    watchSignals: watchSignals(cleanMetrics.map((post) => post.views), breakoutHitRate.rawRate,
      authorReplyBackRate.rawRate, mainFeed.total * 7 / windowDays),
  };
}
