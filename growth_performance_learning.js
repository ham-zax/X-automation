// Evidence-bound performance learning for the *owner's published* posts.
// All metrics are actual observed snapshots; no inferred impression counts.

export function classifyContentStyle(text = '') {
  const s = String(text).toLowerCase();
  if (/```|`[^`]{3,}`|\b(?:npm|pip install|git (?:clone|push)|curl |function |const |import |def |python|typescript|javascript|snippet|repo)\b/.test(s)) return 'code_and_builds';
  if (/\b(?:released|launched|shipping|announced|new model|benchmark|breakthrough|just dropped|new release)\b/.test(s)) return 'launch_and_breaking';
  if (/\b(?:tool|library|github|open.source|framework|plugin|extension|workflow)\b/.test(s)) return 'tools_and_discoveries';
  if (/\?$/.test(s.trim()) || /\bwhat do you think\b/.test(s)) return 'conversation_questions';
  return 'builder_notes_and_opinions';
}

const median = (numbers) => {
  const sorted = numbers.filter(Number.isFinite).sort((a,b)=>a-b);
  if (!sorted.length) return null;
  const m=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[m] : (sorted[m-1]+sorted[m])/2;
};
const round = (n) => Math.round(n*100)/100;
const DAY_MS = 86_400_000;
const RESPONSE_WINDOW_MS = 3 * DAY_MS;
const isObserved = (value) => value != null && value !== '' && Number.isFinite(Number(value));
const sum = (items, field) => items.reduce((total, item) => total + Number(item[field] || 0), 0);

function utcDay(timestamp) {
  if (!isObserved(timestamp) || Number(timestamp) <= 0) return null;
  const date = new Date(Number(timestamp));
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function detectDeboostDays(posts = []) {
  const byDay = new Map();
  for (const post of posts) {
    // Unknown legacy posts can still supply evidence from their publication time.
    if (post.pipeline && !['reply', 'unknown'].includes(post.pipeline)) continue;
    const day = utcDay(post.publishedAt ?? post.published_at);
    const views = post.impressions ?? post.views;
    if (!day || !isObserved(views)) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ views: Number(views), likes: post.likes, replies: post.replies });
  }
  const deboostDays = [];
  for (const [day, posts] of byDay) {
    if (posts.length < 15) continue;
    const views = posts.map((post) => post.views).sort((a, b) => a - b);
    const p90 = views[Math.min(views.length - 1, Math.floor(0.9 * views.length))];
    if (p90 <= 3 && sum(posts, 'likes') === 0 && sum(posts, 'replies') === 0) deboostDays.push(day);
  }
  deboostDays.sort();
  return { deboostDays, deboostDaySet: new Set(deboostDays) };
}

function rate(items, isSuccess, trials, successes) {
  const count = items.filter(isSuccess).length;
  return {
    [trials]: items.length, [successes]: count,
    rate: items.length ? count / items.length : null,
    smoothedRate: (count + 1) / (items.length + 4),
  };
}

function rateBy(items, labelFor, summarize) {
  const groups = new Map();
  for (const item of items) {
    for (const label of new Set([labelFor(item)].flat().filter(Boolean))) {
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(item);
    }
  }
  return Object.fromEntries([...groups.keys()].sort().map((label) => [label, summarize(groups.get(label))]));
}

const isBreakout = (post) => post.impressions >= 10 || post.likes + post.replies >= 1;
const breakoutRate = (posts) => rate(posts, isBreakout, 'measured', 'hits');
const username = (value) => String(value || '').trim().replace(/^@/, '').toLowerCase();
const sameId = (left, right) => Boolean(left && right && String(left) === String(right));

function replyBackMatches(replies, events) {
  const responded = new Set();
  for (const event of events) {
    if (event.eventType !== 'target_reply' || event.metadata?.invalidated === true) continue;
    const eventAuthor = username(event.username ?? event.targetUsername);
    const parentId = event.ourTweetId || event.metadata?.parentOurTweetId;
    let best;
    let bestStrength = 0;
    for (const reply of replies) {
      const delay = Number(event.occurredAt) - reply.createdAt;
      if (!Number.isFinite(delay) || delay < 0 || delay > RESPONSE_WINDOW_MS) continue;
      if (eventAuthor && reply.author && eventAuthor !== reply.author) continue;
      let strength = 0;
      if (parentId) {
        if (sameId(parentId, reply.outputTweetId)) strength = 3;
      } else if (sameId(event.sourceTweetId, reply.sourceTweetId) || sameId(event.candidateKey, reply.candidateKey)) {
        strength = 2;
      } else if (eventAuthor && eventAuthor === reply.author) {
        strength = 1;
      }
      if (strength > bestStrength) {
        best = reply;
        bestStrength = strength;
      }
    }
    if (best) responded.add(best);
  }
  return responded;
}

function smallAccountAnalysis({ cleanPosts, attempts, relationshipEvents, followerHistory, lookbackDays, now, deboostDays }) {
  const timestamp = (post) => post.publishedAt || post.capturedAt;
  const inWindow = (at, days) => isObserved(at) && at >= now - days * DAY_MS && at <= now;
  const recentDays = Math.min(14, lookbackDays);
  const recent = cleanPosts.some((post) => inWindow(timestamp(post), recentDays))
    || attempts.some((attempt) => inWindow(attempt.createdAt, recentDays))
    || followerHistory.some((entry) => inWindow(entry.observedAt, recentDays));
  const windowDays = recent ? recentDays : lookbackDays;
  const posts = cleanPosts.filter((post) => inWindow(timestamp(post), windowDays));
  const windowAttempts = attempts.filter((attempt) => inWindow(attempt.createdAt, windowDays));
  const replies = windowAttempts.filter((attempt) => attempt.pipeline === 'reply').map((attempt) => {
    const identity = attempt.sourceIdentity || {};
    const editorial = identity.editorial || {};
    return {
      ...attempt, editorial, behavior: editorial.behavior || {},
      author: username(attempt.targetUsername || identity.targetUsername
        || /x\.com\/([^/]+)\/status\//i.exec(attempt.targetUrl || identity.sourceUrl || attempt.candidateKey || '')?.[1]),
      sourceTweetId: attempt.sourceTweetId || attempt.targetTweetId || identity.sourceTweetId,
    };
  }).sort((a, b) => b.createdAt - a.createdAt);
  const responded = replyBackMatches(replies, relationshipEvents.filter((event) => event.occurredAt <= now));
  const replyRate = (items) => rate(items, (reply) => responded.has(reply), 'replies', 'responses');
  const authorReplyBackRate = {
    ...replyRate(replies),
    bySocialMode: rateBy(replies, (reply) => reply.behavior.socialMode, replyRate),
    byAffectStrategy: rateBy(replies, (reply) => reply.behavior.affectStrategy, replyRate),
    byStyle: rateBy(replies, (reply) => reply.behavior.style || classifyContentStyle(reply.approvedContent), replyRate),
    byTopic: rateBy(replies, (reply) => reply.editorial.topicTags || reply.editorial.topic || reply.topic, replyRate),
    bySurfaceStrategy: rateBy(replies, (reply) => reply.editorial.surfaceStrategy || reply.behavior.surfaceStrategy, replyRate),
    byAuthorFollowerBucket: rateBy(replies, (reply) => reply.editorial.authorFollowerBucket || reply.authorFollowerBucket, replyRate),
  };
  const breakoutHitRate = {
    ...breakoutRate(posts),
    byPipeline: rateBy(posts, (post) => post.pipeline, breakoutRate),
    byStyle: rateBy(posts, (post) => post.style, breakoutRate),
  };
  const mainFeed = new Map([...windowAttempts, ...posts].filter((post) => ['original', 'quote', 'thread'].includes(post.pipeline))
    .map((post) => [String(post.outputTweetId || post.tweetId), post]));
  const feed = [...mainFeed.values()];
  const counts = (pipeline) => feed.filter((post) => post.pipeline === pipeline).length;
  const observedTotal = (field) => feed.some((post) => isObserved(post[field])) ? sum(feed, field) : null;
  const followers = followerHistory.filter((entry) => inWindow(entry.observedAt, windowDays) && isObserved(entry.followers))
    .sort((a, b) => a.observedAt - b.observedAt);
  const mainFeedYield = {
    originals: counts('original'), quotes: counts('quote'), threads: counts('thread'),
    profileVisits: observedTotal('profileVisits'), newFollows: observedTotal('newFollows'),
    followerDelta: followers.length >= 2 ? Number(followers.at(-1).followers) - Number(followers[0].followers) : null,
  };
  const digest = [];
  const replyWinner = Object.entries(authorReplyBackRate.bySocialMode).filter(([, result]) => result.replies >= 8 && result.responses > 0)
    .sort((a, b) => b[1].smoothedRate - a[1].smoothedRate)[0];
  if (replyWinner) {
    const [mode, result] = replyWinner;
    digest.push(`Test more ${mode.replaceAll('_', ' ')} replies after ${result.responses} reply-backs from ${result.replies} sends.`);
  } else if (replies.length) {
    digest.push(`Authors answered ${authorReplyBackRate.responses} of ${replies.length} replies in ${windowDays} days.`);
  }
  if (posts.length) digest.push(`${breakoutHitRate.hits} of ${posts.length} measured posts reached 10 views or earned engagement.`);
  if (mainFeedYield.originals + mainFeedYield.quotes === 0) {
    digest.push(`No originals or quotes in ${windowDays} days. Test a reviewed main-feed post.`);
  } else if (mainFeedYield.profileVisits != null || mainFeedYield.newFollows != null) {
    const observed = [];
    if (mainFeedYield.profileVisits != null) observed.push(`${mainFeedYield.profileVisits} profile visits`);
    if (mainFeedYield.newFollows != null) observed.push(`${mainFeedYield.newFollows} new follows`);
    digest.push(`Measured main-feed posts recorded ${observed.join(' and ')}.`);
  }
  if (deboostDays.length) digest.push(`Excluded ${deboostDays.length} low-reach days from learning.`);
  if (!digest.length) digest.push(`Collect post metrics for the last ${windowDays} days to measure breakout reach.`);
  return { windowDays, authorReplyBackRate, breakoutHitRate, mainFeedYield, digest };
}

export function analyzeGrowthPerformance({ metrics = [], attempts = [], relationshipEvents = [], followerHistory = [], policy, now = Date.now() } = {}) {
  const cutoff = now - policy.learning.lookbackDays * DAY_MS;
  const byTweet = new Map(attempts.filter(a=>a.state==='confirmed_published' && a.outputTweetId)
    .map(a=>[String(a.outputTweetId),a]));
  const current = new Map();
  for (const p of metrics) {
    const tweetId=String(p.tweet_id || p.id || '');
    const capturedAt = Number(p.captured_at);
    if (!tweetId || !isObserved(p.captured_at) || capturedAt < cutoff || capturedAt > now) continue;
    if (![p.views, p.likes, p.replies].every(isObserved)) continue;
    const old=current.get(tweetId);
    if (!old || Number(old.captured_at)<Number(p.captured_at)) current.set(tweetId,p);
  }
  const posts=[...current.entries()].map(([tweetId,p])=>{
    const a=byTweet.get(tweetId);
    const kind=a?.sourceIdentity?.editorial?.behavior?.style || classifyContentStyle(p.text || a?.approvedContent || '');
    const impressions=Number(p.views), likes=Number(p.likes), replies=Number(p.replies), reposts=Number(p.reposts||0);
    const engagement=likes+2*replies+3*reposts;
    return { tweetId, source: p.metric_source || 'observed', capturedAt:Number(p.captured_at),
      publishedAt:Number(p.published_at||a?.createdAt||0), pipeline:a?.pipeline||p.pipeline||'unknown', style:kind,
      impressions,likes,replies,reposts,engagement,
      engagementRate:impressions>0 ? round(100*engagement/impressions):null,
      profileVisits:p.profile_visits==null?null:Number(p.profile_visits),
      newFollows:p.new_follows==null?null:Number(p.new_follows),
      outputUrl:a?.outputUrl || null };
  });
  const { deboostDays, deboostDaySet } = detectDeboostDays(posts);
  const cleanPosts = posts.filter((post) => !deboostDaySet.has(utcDay(post.publishedAt)));
  const publishedByTweet = new Map(posts.map((post) => [post.tweetId, post.publishedAt]));
  const cleanAttempts = [...byTweet.values()].filter((attempt) =>
    !deboostDaySet.has(utcDay(publishedByTweet.get(String(attempt.outputTweetId)) || attempt.createdAt)));
  const smallAccount = smallAccountAnalysis({ cleanPosts, attempts: cleanAttempts, relationshipEvents,
    followerHistory, lookbackDays: policy.learning.lookbackDays, now, deboostDays });
  const groups=[];
  for (const dim of ['style','pipeline']) {
    const keys=[...new Set(cleanPosts.map(p=>p[dim]))].sort();
    for (const key of keys) {
      const items=cleanPosts.filter(p=>p[dim]===key);
      groups.push({dimension:dim,label:key,sample:items.length,
        medianImpressions:median(items.map(p=>p.impressions)),
        medianLikes:median(items.map(p=>p.likes)),
        medianReplies:median(items.map(p=>p.replies)),
        medianEngagementRate:median(items.map(p=>p.engagementRate)),
        verified:items.length>=policy.learning.minimumSample,
        breakout:breakoutRate(items)});
    }
  }
  const verified=groups.filter(g=>g.dimension==='style' && g.verified && g.breakout.hits>0)
    .sort((a,b)=>b.breakout.smoothedRate-a.breakout.smoothedRate);
  const recommendations=[];
  const latestCapturedAt=posts.length?Math.max(...posts.map(p=>p.capturedAt)):null;
  const analyticsAgeDays=latestCapturedAt==null?null:round((now-latestCapturedAt)/86_400_000);
  if (analyticsAgeDays==null || analyticsAgeDays>7) {
    recommendations.push(`Post analytics are ${analyticsAgeDays==null?'unavailable':`${analyticsAgeDays} days old`}; collect recent owned-post impressions and engagement before changing publishing strategy.`);
  }
  if (verified.length>=2 && analyticsAgeDays!=null && analyticsAgeDays<=7) {
    recommendations.push(`The strongest observed style was ${verified[0].label}, with ${verified[0].breakout.hits} breakout posts from ${verified[0].sample} measured posts. Test distinct, source-grounded examples in this style.`);
  } else {
    recommendations.push('Collect more comparable posts to identify a winning style from breakout rates.');
  }
  if (cleanPosts.some(p=>p.newFollows!=null)) recommendations.push('Follower-conversion fields are available; prioritize qualifying follows and meaningful conversations over impressions alone.');
  else recommendations.push('Post-level new-follower attribution is not available in the current snapshots. Do not claim that impressions or likes translated into follower growth.');
  const best=cleanPosts.filter(p=>p.impressions>0).sort((a,b)=>b.engagement-a.engagement).slice(0,12);
  return {generatedAt:now,lookbackDays:policy.learning.lookbackDays,minimumSample:policy.learning.minimumSample,
    measuredPosts:cleanPosts.length,verifiedStyleGroups:verified.length,groups,topPosts:best,
    recommendations,analyticsFreshness:latestCapturedAt,analyticsAgeDays,
    provenance:'stored_post_metrics_only',
    regime: { excludedDeboostPosts: posts.length - cleanPosts.length, deboostDays },
    smallAccount,
    caution:'Style classification is heuristic; small samples and unknown follower attribution do not justify automatic volume increases.'};
}
