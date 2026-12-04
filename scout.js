// Read-only "what to do next" ranking for the live operator loop:
// scout (ranked cards) -> agent writes text for the top card -> act posts it.
// buildScoutCards is pure: every input arrives as data; it reads no clock and no DB.
// readScoutInput gathers that data from the store and performs no writes.

import { activityWindow, observedBreakout } from './growth_activity_policy.js';
import { classifyContentStyle } from './growth_performance_learning.js';
import { calculateSaturationPressure } from './health.js';
import { classifyAuthorTier } from './relationship.js';
import { extractViralStyleFeatures } from './viral_style.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MENTIONS_URL = 'https://x.com/notifications/mentions';
const MAIN_FEED_PIPELINES = new Set(['original', 'quote', 'repost', 'thread']);
// Continuity is a soft ordering signal: an author who already answers is easier
// to continue with, but no stage grants or denies authority to reply.
const CONTINUITY_STAGES = new Set(['responsive', 'recurring', 'connected', 'mutual']);
// One-way concentration only reorders cards once it is meaningful; below this a
// prior reply to the same author is ordinary conversation, not crowding.
const SATURATION_PENALTY_FLOOR = 50;

// Discovery has bounded page sizes, not publishing quotas or eligibility score cutoffs.
// Relevance, momentum and freshness inform priority; none grants or denies authority.
export const SCOUT_DEFAULTS = Object.freeze({
  limit: 30,
  maxReplyAgeHours: 24,
  maxLimit: 50,
  ownHandle: 'ham_zax',
  candidateReadLimit: 500,
  inspirationLimit: 5,
  inspirationSources: Object.freeze(['hn', 'github']),
  textLimit: 400,
});

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function clampLimit(value) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return SCOUT_DEFAULTS.limit;
  return Math.min(n, SCOUT_DEFAULTS.maxLimit);
}

function latestAt(values) {
  return values.length ? Math.max(...values) : null;
}

// Where a reply can still be seen. A 400-reply mega-thread buries root reply #200
// at one impression, so the crowded case routes to a Quote or a peer subreply
// instead of competing for the same slot as a fresh, wide-open thread.
export function deriveSurfaceStrategy({ observedReplies = null, ageHours = null } = {}) {
  if (observedReplies != null && Number.isFinite(Number(observedReplies))) {
    const r = Math.max(0, Number(observedReplies));
    if (r >= 60) return 'quote_or_peer_subreply';
    if (r <= 18 && (ageHours == null || ageHours <= 3)) return 'early_root_reply';
  }
  return 'direct_or_peer_reply';
}

// A soft ordering signal, not a definition of what is viral or worthwhile.
// Low measured reach does not disqualify an interesting, relevant conversation.
function opportunityScore({ nicheScore, viewsPerHour, engagementsPerHour, ageHours, observedReplies = null }) {
  const relevance = Math.max(0, Math.min(100, nicheScore)) / 12;
  const observedMomentum = Math.log10(1 + Math.max(0, viewsPerHour))
    + 0.6 * Math.log10(1 + Math.max(0, engagementsPerHour));
  // Observed average velocity ages; a popular old post is not necessarily a
  // better conversation than a recent niche-relevant post with modest reach.
  const momentum = observedMomentum / (1 + Math.max(0, ageHours) / 18);
  const freshness = 3 / (1 + Math.max(0, ageHours) / 6);
  let score = relevance + momentum + freshness;
  // Reply-drawer crowding physics. An unobserved reply count leaves the base
  // score untouched, so a sensor without that metric never ranks below a peer.
  if (observedReplies != null && Number.isFinite(Number(observedReplies)) && Number(observedReplies) >= 0) {
    const r = Number(observedReplies);
    // Early uncrowded slot: the root reply is still near the top of the drawer.
    if (r <= 18 && ageHours <= 3) score += 1.35 * (1 - r / 24);
    // Crowded drawer: a late root reply is effectively invisible.
    if (r >= 60) score -= Math.min(2.4, Math.log10(r / 40) * 1.5);
  }
  return round3(score);
}

export function parseStatusUrl(url) {
  const match = String(url || '').match(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([^/?#]+)\/status(?:es)?\/(\d+)/i);
  return match ? { author: match[1], tweetId: match[2] } : { author: '', tweetId: '' };
}

// Applies to every T1 card; returned once per scout read instead of in each card.
export const SCOUT_CARD_GUIDANCE = 'Choose a Reply for direct conversation; a Quote when the source plus a fitting reaction or perspective belongs on the profile; for source-backed Original/Thread inspect and route the exact candidate key through the governed editorial path when its standalone utility merits that work; a Repost via social-discover when unchanged sharing is better. A fitting greeting, congratulations, joke or reaction can be complete. Covered technical points do not rule out a social response. No score/style label authorizes an action.';

export function buildScoutCards(input = {}) {
  const now = Number(input.now);
  if (!Number.isFinite(now)) throw new Error('buildScoutCards requires a numeric now.');
  const limit = clampLimit(input.limit);
  const policy = input.productPolicy || undefined;
  const window = activityWindow({ now, env: input.env || {}, policy });
  const ownHandle = String(input.ownHandle || SCOUT_DEFAULTS.ownHandle).replace(/^@/, '').toLowerCase();
  const attempts = input.attempts || [];
  const candidates = input.candidates || [];
  const inspirationCandidates = input.inspirationCandidates || [];
  // Ongoing conversations and per-author relationship state arrive as plain data
  // from readScoutInput; this function never reads the store or the clock itself.
  const activeConversations = Array.isArray(input.activeConversations) ? input.activeConversations : [];
  const authorContext = input.authorContext && typeof input.authorContext === 'object' ? input.authorContext : {};
  const watchlistSet = new Set(input.watchlistHandles || []);
  const ownerFollowers = input.audience?.observedFollowers ?? null;
  const smallAccount = ownerFollowers == null || ownerFollowers < 1_000;
  // Per-author reply history inside the reporting window. Descriptive context for
  // the card; it never disqualifies a distinct source on its own.
  const replyAttemptsByAuthor = new Map();
  for (const attempt of attempts) {
    if (attempt.pipeline !== 'reply') continue;
    const createdAt = Number(attempt.createdAt);
    if (!Number.isFinite(createdAt) || createdAt < now - DAY_MS) continue;
    const { author: targetAuthor } = parseStatusUrl(attempt.targetUrl || attempt.candidateKey);
    const handle = String(targetAuthor || '').toLowerCase();
    if (!handle) continue;
    const entry = replyAttemptsByAuthor.get(handle) || { count: 0, latestAt: null };
    entry.count += 1;
    entry.latestAt = entry.latestAt == null ? createdAt : Math.max(entry.latestAt, createdAt);
    replyAttemptsByAuthor.set(handle, entry);
  }
  // Reporting windows are descriptive, not targets, caps, or spacing constraints.
  const repliesLast24h = attempts.filter((a) => a.pipeline === 'reply' && a.createdAt >= now - DAY_MS).length;
  const originalsLast24h = attempts.filter((a) => a.pipeline === 'original' && a.createdAt >= now - DAY_MS).length;
  const quotesLast24h = attempts.filter((a) => a.pipeline === 'quote' && a.createdAt >= now - DAY_MS).length;
  const lastMainFeedAt = latestAt(attempts.filter((a) => MAIN_FEED_PIPELINES.has(a.pipeline)).map((a) => a.createdAt));
  const hoursSinceMainFeed = lastMainFeedAt == null ? null : (now - lastMainFeedAt) / 3_600_000;
  const mainFeedNeeded = originalsLast24h + quotesLast24h === 0
    && (hoursSinceMainFeed == null || hoursSinceMainFeed >= 36);
  const pace = {
    repliesLast24h,
    originalsLast24h,
    quotesLast24h,
    lastMainFeedAt,
    mainFeedCue: {
      needed: mainFeedNeeded,
      hoursSinceMainFeed: hoursSinceMainFeed == null ? null : Math.round(hoursSinceMainFeed),
      reason: mainFeedNeeded
        ? 'No Original or Quote in 36h+; prioritize a Craft Quote or Proof Original so profile visitors see builder proof.'
        : null,
    },
    nextOriginalAt: null, // No timing or daily publication quota: retained for older consumers.
    policy: 'opportunity_led_with_rest_and_breakout_override',
    activity: { ...window,
      fullDiscoveryIntervalMinutes: policy?.activity?.discoveryIntervalMinutes ?? 5,
      lastObservationAt: input.lastForYouObservationAt || null,
    },
    audience: input.audience || null,
    lanes: policy?.lanes || null,
    contentInterests: policy?.editorial?.interests || null,
    learning: input.analysis ? { revision: input.analysis.revision, generatedAt: input.analysis.generatedAt,
      recommendations: input.analysis.recommendations || [],
      ...(input.analysis.smallAccount?.digest ? { digest: input.analysis.smallAccount.digest } : {}),
    } : null,
  };

  const replyCards = [];
  for (const candidate of candidates) {
    if (candidate.source !== 'x') continue;
    const eligibleActions = [
      ...(policy?.lanes?.reply?.enabled === false ? [] : ['reply']),
      ...(policy?.lanes?.quote?.enabled === false ? [] : ['quote']),
    ];
    if (!eligibleActions.length) continue;
    const url = candidate.url || candidate.key;
    const { author, tweetId } = parseStatusUrl(url);
    if (!author || !tweetId) continue;
    if (author.toLowerCase() === ownHandle) continue;
    if (candidate.hasAction || candidate.dispositionActive || candidate.blockingAttempt) continue;
    const publishedAt = Number(candidate.publishedAt);
    const ageHours = Number.isFinite(publishedAt) && publishedAt > 0
      ? Math.max(0, (now - publishedAt) / (60 * MINUTE_MS)) : null;
    // A day-old conversation is no longer a live one unless it is independently flagged urgent.
    if (ageHours != null && ageHours > SCOUT_DEFAULTS.maxReplyAgeHours && !candidate.urgent) continue;
    const nicheScore = Number.isFinite(Number(candidate.nicheScore)) ? Number(candidate.nicheScore) : 0;
    const viewsPerHour = Math.max(0, Number(candidate.viewsPerHour) || 0);
    const engagementsPerHour = Math.max(0, Number(candidate.engagementsPerHour) || 0);
    const contentStyle = classifyContentStyle(candidate.text || '');
    const sourceShape = extractViralStyleFeatures({ text: candidate.text || '', mediaType: candidate.mediaType });
    const observed = candidate.observedMetrics || {};
    const views = Number(observed.views);
    const bookmarks = Number(observed.bookmarks);
    // Descriptive only: search and For You sensors expose different metric sets.
    // An unavailable bookmark count must never rank below an otherwise identical source.
    const bookmarksPerThousandViews = observed.views != null && observed.bookmarks != null
      && Number.isFinite(views) && views > 0 && Number.isFinite(bookmarks) && bookmarks >= 0
      ? Math.round((bookmarks / views) * 1_000 * 10) / 10 : null;
    const interestKey = {
      code_and_builds: 'code_demos', launch_and_breaking: 'ai_breakthroughs',
      tools_and_discoveries: 'tool_discoveries',
      conversation_questions: 'builder_lessons',
      builder_notes_and_opinions: 'builder_lessons',
    }[contentStyle];
    const topicWeight = policy?.editorial?.interests?.[interestKey] ?? 50;
    const observedReplies = observed.replies != null ? Number(observed.replies) : null;
    const baseScore = opportunityScore({ nicheScore, viewsPerHour, engagementsPerHour, ageHours: ageHours ?? 72, observedReplies })
      + (topicWeight - 50) / 25;
    const authorKey = author.toLowerCase();
    const info = authorContext[authorKey] || null;
    const authorFollowers = observed.authorFollowers ?? info?.followerCount ?? null;
    const authorTier = classifyAuthorTier(authorFollowers);
    const inWatchlist = Boolean(info?.inWatchlist || watchlistSet.has(authorKey));
    const attemptInfo = replyAttemptsByAuthor.get(authorKey) || null;
    const repliesLast24hToAuthor = attemptInfo ? attemptInfo.count : 0;
    const lastAttemptAtToAuthor = attemptInfo ? attemptInfo.latestAt : null;
    const relationshipStage = info?.relationshipStage || 'untracked';
    const rawSaturation = info?.saturationPressure;
    const saturationPressure = rawSaturation == null || !Number.isFinite(Number(rawSaturation))
      ? null : Number(rawSaturation);
    // Soft ordering only. Continuity with an author who already answers is a
    // modest tie-breaker; measured one-way saturation lowers priority without
    // ever removing the card, so a purposeful reply stays available.
    let score = baseScore;
    if (CONTINUITY_STAGES.has(relationshipStage)) score += 0.6;
    if (saturationPressure != null && saturationPressure >= SATURATION_PENALTY_FLOOR) {
      score -= Math.min(1.8, (saturationPressure - 45) / 30);
    }
    if (smallAccount) {
      if (inWatchlist) score += 1.2;
      if (authorTier === 'tier_a_peer') score += 0.9;
      if (authorTier === 'tier_b_connector') score += 0.6;
      if (authorTier === 'tier_c_large' && !CONTINUITY_STAGES.has(relationshipStage)
        && (observedReplies == null || observedReplies >= 15)) score -= 0.8;
      if ((info?.ourReplies14d || 0) >= 3 && (info?.theirReplies14d || 0) === 0) score -= 1.5;
    }
    score = round3(score);
    replyCards.push({
      tier: 'T1',
      action: eligibleActions.includes('reply') ? 'reply' : 'quote',
      eligibleActions,
      surfaceStrategy: deriveSurfaceStrategy({ observedReplies: observed.replies, ageHours }),
      contentStyle,
      hookLabels: sourceShape.hookLabels,
      styleLabels: sourceShape.styleLabels,
      // A source can inspire standalone research without changing the
      // existing T1 Reply/Quote authority contract.
      independentResearchFormats: policy?.lanes?.original?.enabled === false ? [] : ['original', 'thread'],
      urgent: candidate.urgent || null,
      candidateKey: candidate.key,
      url,
      tweetId,
      author,
      authorTier,
      text: String(candidate.text || '').slice(0, SCOUT_DEFAULTS.textLimit),
      metrics: {
        viewsPerHour: Math.round(viewsPerHour),
        engagementsPerHour: Math.round(engagementsPerHour),
        ageMinutes: ageHours == null ? null : Math.round(ageHours * 60),
        viralTier: candidate.viralTier || null, // Telemetry only, never a category gate.
        nicheScore: candidate.nicheScore ?? null,
        nicheTags: candidate.nicheTags || [],
        observed,
        bookmarksPerThousandViews,
      },
      score,
      relationshipContext: {
        relationshipStage,
        authorFollowers,
        authorTier,
        inWatchlist,
        saturationPressure,
        saturationBand: info?.saturationBand ?? null,
        repliesLast24hToAuthor,
        lastInteractionAt: latestAt([info?.lastOurInteractionAt, lastAttemptAtToAuthor]
          .filter((value) => Number.isFinite(Number(value)) && Number(value) > 0)),
      },
      reason: `Priority ${score}: relevance ${nicheScore}/100, measured momentum ${Math.round(viewsPerHour)} views/h and ${Math.round(engagementsPerHour)} engagements/h, age ${ageHours == null ? 'unknown' : `${Math.round(ageHours)}h`}. ${bookmarksPerThousandViews == null ? 'Bookmark rate unavailable.' : `Observed ${bookmarksPerThousandViews} bookmarks per 1,000 views.`} Source shape: ${sourceShape.hookLabels.join(', ')} / ${sourceShape.styleLabels.join(', ')} (heuristic, not proof).`,
    });
  }
  replyCards.sort((a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent))
    || b.score - a.score || a.candidateKey.localeCompare(b.candidateKey));
  const topReplies = (window.rest ? replyCards.filter((card) => card.urgent) : replyCards).slice(0, limit);
  pace.urgentCandidates = replyCards.filter((card) => card.urgent).length;
  const xDiscoveryInspirations = topReplies
    .filter((card) => card.styleLabels.includes('useful_tech_discovery')
      || card.styleLabels.includes('curated_resource_thread')
      || card.hookLabels.includes('unexpected_capability'))
    .slice(0, SCOUT_DEFAULTS.inspirationLimit)
    .map((card) => ({ candidateKey: card.candidateKey, url: card.url,
      hookLabels: card.hookLabels, styleLabels: card.styleLabels }));

  const cards = [{
    tier: 'T0',
    action: 'check_mentions',
    candidateKey: null,
    url: MENTIONS_URL,
    tweetId: null,
    author: null,
    text: null,
    metrics: null,
    score: null,
    // Ongoing conversations are context for the mentions read, not a queue.
    // During rest hours the count stays visible while the list is withheld.
    activeConversationCount: activeConversations.length,
    activeConversations: window.rest ? [] : activeConversations.slice(0, 5),
    reason: window.rest
      ? `Rest hours (${window.localTime} ${window.timeZone}): read mentions for critical breakthroughs only; do not make routine replies.`
      : `Read mentions with x-read {"kind":"mentions"} (open ${MENTIONS_URL} when it reports ok:false) and reply to worthwhile new replies to our posts.`,
  }];

  // Original work is a separate lane. One editorial idea card per scout read is
  // not a rate limit: a subsequent read can offer another, if grounded and distinct.
  const inspiration = inspirationCandidates
    .filter((item) => SCOUT_DEFAULTS.inspirationSources.includes(item.source)
      && Number.isFinite(Number(item.publishedAt)) && Number(item.publishedAt) <= now)
    .sort((a, b) => Number(b.score) - Number(a.score))
    .slice(0, SCOUT_DEFAULTS.inspirationLimit)
    .map((item) => ({ url: item.url, title: item.title }));
  if (policy?.lanes?.original?.enabled !== false) cards.push({
    tier: 'T2',
    action: 'original',
    candidateKey: null,
    url: null,
    tweetId: null,
    author: null,
    text: null,
    metrics: null,
    score: null,
    reason: {
      summary: window.rest
        ? 'Rest window: no ordinary original. Only a genuinely verified major launch/breakthrough with explicit recent primary-source evidence may interrupt sleep.'
        : 'Consider an Original or Thread when a clear observation, opinion, joke, social moment, owned update or useful technical idea belongs on the profile. First-hand experience and a novel technical insight are not universal requirements. Supply evidence for factual claims that need it. Use a Thread only when sequence helps. Independent review and queue approval still apply. No quota.',
      inspiration,
      xDiscoveryInspirations, // advisory: exact existing candidate keys, not new queue cards
      requiresEditorialReview: true,
      audienceSelectivity: input.audience?.selectivity ?? 100,
      editorialMinimum: policy?.lanes?.original?.editorialMinimum ?? 80,
      contentGuidance: policy?.editorial?.voiceGuidance || null,
      learningRecommendations: input.analysis?.recommendations || [],
      emergencyOnly: window.rest,
      recentMainFeedAt: lastMainFeedAt,
    },
  });

  cards.push(...topReplies);
  return { pace, cards };
}

// Gathers buildScoutCards input from the store. Read-only: no inserts, updates or sends.
export function readScoutInput(store, { now = Date.now() } = {}) {
  const ownHandle = String(process.env.X_ACCOUNT || SCOUT_DEFAULTS.ownHandle).replace(/^@/, '');
  const env = {
    X_GROWTH_OWNER_TIMEZONE: process.env.X_GROWTH_OWNER_TIMEZONE,
    X_GROWTH_SLEEP_START: process.env.X_GROWTH_SLEEP_START,
    X_GROWTH_SLEEP_END: process.env.X_GROWTH_SLEEP_END,
  };
  const productPolicy = store.getGrowthProductPolicy();
  const audience = store.getGrowthProductPolicyView().audience;
  const analysis = store.getGrowthPerformanceAnalysis();
  const lastForYouObservationAt = store.getDiscoverSnapshot('x_for_you').fetchedAt;
  const watchlistTargets = typeof store.getXSignalWatchlist === 'function'
    ? store.getXSignalWatchlist()?.targets || [] : [];
  const watchlistHandles = watchlistTargets.filter((target) => target.enabled !== false)
    .map((target) => String(target.username || '').trim().replace(/^@/, '').toLowerCase()).filter(Boolean);
  const candidates = store.listCandidates({ source: 'x', sort: 'recent', limit: SCOUT_DEFAULTS.candidateReadLimit })
    .map((candidate) => {
      const url = candidate.url || candidate.key;
      const { tweetId } = parseStatusUrl(url);
      return {
        key: candidate.key,
        source: candidate.source,
        url,
        text: candidate.text,
        publishedAt: candidate.timestamp,
        nicheScore: candidate.niche?.score ?? null,
        mediaType: candidate.metrics?.mediaType ?? null,
        nicheTags: candidate.niche?.tags || [],
        viralTier: candidate.viral?.tier ?? null,
        viewsPerHour: candidate.viral?.viewsPerHour ?? (Number(candidate.metrics?.views || 0)
          / Math.max(0.25, (now - Number(candidate.timestamp || now)) / 3_600_000)),
        engagementsPerHour: candidate.viral?.engagementsPerHour ?? (
          (Number(candidate.metrics?.likes || 0) + 2 * Number(candidate.metrics?.reposts || candidate.metrics?.retweets || 0)
            + 1.5 * Number(candidate.metrics?.replies || 0))
          / Math.max(0.25, (now - Number(candidate.timestamp || now)) / 3_600_000)),
        observedMetrics: candidate.metrics || {},
        hasAction: store.listCandidateActions(candidate.key).length > 0,
        dispositionActive: Boolean(store.getCandidateDisposition(candidate.key, { now })?.active),
        blockingAttempt: Boolean(tweetId && store.getBlockingActAttemptForTarget(tweetId)),
        urgent: (() => {
          if (!tweetId) return null;
          const streams = ['x_for_you', 'x_creator_latest'];
          const observations = streams.map((kind) => store.getSourceMomentum(candidate.key, kind))
            .filter((entry) => entry.current).sort((a, b) => b.current.observedAt - a.current.observedAt);
          return observedBreakout({ momentum: observations[0], postCreatedAt: candidate.timestamp, now, policy: productPolicy });
        })(),
      };
    });

  const inspirationCandidates = SCOUT_DEFAULTS.inspirationSources
    .flatMap((source) => store.listCandidates({ source, withinHours: 24, limit: 200 }))
    .map((item) => ({ source: item.source, url: item.url || item.key, title: item.title, score: item.score, publishedAt: item.timestamp }));

  // listPublicationAttempts is newest-first and capped at 500; if the cap could cut off the 24h window, refuse rather than undercount.
  const attemptRows = store.listPublicationAttempts({ states: ['confirmed_published'], limit: 500 });
  const oldest = attemptRows.at(-1);
  if (attemptRows.length === 500 && oldest && oldest.createdAt >= now - DAY_MS) {
    throw new Error('scout: 500 confirmed attempts fall inside 24h; the attempt window is truncated, so pace would be wrong.');
  }
  const attempts = attemptRows.map((a) => ({
    pipeline: a.pipeline,
    createdAt: a.createdAt,
    candidateKey: a.candidateKey,
    targetUrl: a.targetUrl,
  }));

  // Ongoing conversations: engagement items past the first reply are live threads,
  // so they are context for the mentions read rather than new queue work.
  const activeConversations = typeof store.listEngagementItems === 'function'
    ? store.listEngagementItems({ includeExpired: false, limit: 20 })
      .filter((item) => item?.engagementKind && item.engagementKind !== 'initial_reply')
      .map((item) => {
        const sourceCandidate = !item.source && typeof store.getCandidate === 'function'
          ? store.getCandidate(item.candidateKey)
          : null;
        return {
          candidateKey: item.candidateKey,
          targetUsername: item.targetUsername || null,
          targetTweetId: item.targetTweetId || null,
          engagementKind: item.engagementKind,
          priority: item.priority ?? null,
          sourceUrl: item.source?.url || sourceCandidate?.url || item.candidateKey || null,
          sourceText: String(item.source?.text ?? sourceCandidate?.text ?? '').slice(0, SCOUT_DEFAULTS.textLimit),
        };
      })
    : [];

  // Relationship stage and measured one-way saturation per distinct source author.
  // An untracked author is an ordinary discovery state, not a negative signal.
  const ownKey = ownHandle.toLowerCase();
  const observedFollowersByAuthor = new Map();
  for (const candidate of candidates) {
    const author = parseStatusUrl(candidate.url || candidate.key).author.toLowerCase();
    if (author && author !== ownKey && observedFollowersByAuthor.get(author) == null) {
      observedFollowersByAuthor.set(author, candidate.observedMetrics?.authorFollowers ?? null);
    }
  }
  const authorContext = {};
  for (const [author, authorFollowers] of observedFollowersByAuthor) {
    const profile = typeof store.getRelationshipProfile === 'function' ? store.getRelationshipProfile(author) : null;
    const events = typeof store.listRelationshipEvents === 'function'
      ? store.listRelationshipEvents(author, { limit: 200 }) : [];
    const recentEvents = events.filter((event) => event.occurredAt >= now - 14 * DAY_MS && event.occurredAt <= now);
    const sat = (profile || events.length)
      ? calculateSaturationPressure({ ...(profile || {}), username: author }, events, { now })
      : null;
    authorContext[author] = {
      relationshipStage: profile?.relationshipStage || 'untracked',
      followerCount: profile?.followerCount ?? profile?.scoreExplanation?.reach?.followerCount ?? authorFollowers,
      inWatchlist: watchlistHandles.includes(author),
      ourReplies14d: recentEvents.filter((event) => event.eventType === 'our_reply').length,
      theirReplies14d: recentEvents.filter((event) => event.eventType === 'target_reply').length,
      saturationPressure: sat ? sat.pressure : null,
      saturationBand: sat ? sat.band : null,
      lastTargetResponseAt: profile?.lastTargetResponseAt ?? sat?.details?.inputs?.lastTargetResponseAt ?? null,
      lastOurInteractionAt: profile?.lastOurInteractionAt ?? sat?.details?.inputs?.lastOurInteractionAt ?? null,
    };
  }

  return { now, ownHandle, env, candidates, inspirationCandidates, attempts,
    activeConversations, authorContext, watchlistHandles,
    productPolicy, audience, analysis, lastForYouObservationAt };
}
