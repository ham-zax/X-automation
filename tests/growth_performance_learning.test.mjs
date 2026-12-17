import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { analyzeGrowthPerformance, detectDeboostDays } from '../growth_performance_learning.js';
import { DEFAULT_GROWTH_POLICY as policy } from '../growth_product_policy.js';
import { refreshRecentPostMetrics } from '../ops/refresh_post_metrics.mjs';
import { runLiveSessionPreflight } from '../ops/live_session_preflight.mjs';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 9, 21, 12);
const previousCwd = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'xgrowth-performance-learning-'));
process.chdir(scratch);
const store = await import('../store.js');
const db = new DatabaseSync(store.DB_FILE);
after(async () => {
  db.close();
  process.chdir(previousCwd);
  await rm(scratch, { recursive: true, force: true });
});

test('regime-clean learning finds sparse reply-backs and breakouts with a zero engagement median', () => {
  const metrics = [];
  const attempts = [];
  const add = (id, pipeline, createdAt, { views = 1, likes = 0, ...fields } = {}) => {
    metrics.push({ tweet_id: id, published_at: createdAt, captured_at: NOW, views, likes, replies: 0,
      reposts: 0, text: 'A practical observation.', ...fields });
    attempts.push({ outputTweetId: id, createdAt, pipeline, state: 'confirmed_published', targetTweetId: `source-${id}`,
      candidateKey: `key-${id}`, targetUsername: `author-${id}`, approvedContent: 'A practical observation.',
      sourceIdentity: { editorial: { behavior: { socialMode: 'explainer', affectStrategy: 'neutral' } } } });
  };
  for (const day of [9, 10, 11]) {
    for (let index = 0; index < 20; index++) {
      add(`burst-${day}-${index}`, 'reply', Date.UTC(2026, 9, day, 10), { views: 1 + index % 2 });
    }
  }
  const cleanAt = Date.UTC(2026, 9, 12, 12);
  for (let index = 0; index < 8; index++) add(`clean-${index}`, 'reply', cleanAt, {
    views: index === 1 ? 10 : 1, likes: index === 0 ? 1 : 0,
  });
  add('original', 'original', cleanAt, { views: 18, profile_visits: 4, new_follows: 1 });
  add('quote', 'quote', cleanAt, { views: 1, profile_visits: 2, new_follows: 0 });
  add('thread', 'thread', cleanAt, { views: 1 });
  const days = ['2026-10-09', '2026-10-10', '2026-10-11'];
  const detection = detectDeboostDays(metrics.map((post, index) => ({ ...post, pipeline: attempts[index].pipeline })));
  assert.deepEqual(detection.deboostDays, days);
  assert.deepEqual(detection.deboostDaySet, new Set(days));

  const observedAt = cleanAt + HOUR;
  const relationshipEvents = [
    { eventType: 'target_reply', sourceTweetId: 'source-clean-0', occurredAt: observedAt },
    { eventType: 'target_reply', candidateKey: 'key-clean-1', occurredAt: observedAt },
    { eventType: 'target_reply', username: '@AUTHOR-CLEAN-2', occurredAt: observedAt },
    { eventType: 'target_reply', sourceTweetId: 'source-clean-0', occurredAt: observedAt + 1 },
    { eventType: 'target_reply', ourTweetId: 'clean-3', occurredAt: cleanAt + 73 * HOUR },
    { eventType: 'target_reply', ourTweetId: 'burst-9-0', occurredAt: Date.UTC(2026, 9, 9, 11) },
  ];
  const report = analyzeGrowthPerformance({ metrics, attempts, relationshipEvents, policy, now: NOW,
    followerHistory: [{ followers: 77, observedAt }, { followers: 70, observedAt: cleanAt }] });
  assert.deepEqual(report.regime, { excludedDeboostPosts: 60, deboostDays: days });
  assert.equal(report.measuredPosts, 11);
  assert.equal(report.verifiedStyleGroups, 1);
  assert.equal(report.groups.find((group) => group.dimension === 'style').medianEngagementRate, 0);
  assert.ok(report.topPosts.every((post) => !post.tweetId.startsWith('burst-')));
  const { windowDays, authorReplyBackRate, breakoutHitRate, mainFeedYield, digest } = report.smallAccount;
  assert.equal(windowDays, 14);
  assert.equal(authorReplyBackRate.replies, 8);
  assert.equal(authorReplyBackRate.responses, 3);
  assert.equal(authorReplyBackRate.rate, 3 / 8);
  assert.equal(authorReplyBackRate.smoothedRate, 4 / 12);
  assert.equal(authorReplyBackRate.bySocialMode.explainer.responses, 3);
  assert.equal(authorReplyBackRate.byAffectStrategy.neutral.responses, 3);
  assert.equal(authorReplyBackRate.byStyle.builder_notes_and_opinions.responses, 3);
  assert.equal(breakoutHitRate.measured, 11);
  assert.equal(breakoutHitRate.hits, 3);
  assert.equal(breakoutHitRate.rate, 3 / 11);
  assert.equal(breakoutHitRate.smoothedRate, 4 / 15);
  assert.equal(breakoutHitRate.byPipeline.reply.hits, 2);
  assert.equal(breakoutHitRate.byStyle.builder_notes_and_opinions.measured, 11);
  assert.deepEqual(mainFeedYield, { originals: 1, quotes: 1, threads: 1, profileVisits: 6, newFollows: 1, followerDelta: 7 });
  assert.ok(digest.length >= 1 && digest.length <= 4 && digest.every((line) => line.trim()));
  assert.match(digest.join(' '), /Excluded 3 low-reach days/);
});

test('the small-account window falls back to policy lookback when recent data is empty', () => {
  const report = analyzeGrowthPerformance({ policy, now: NOW, metrics: [
    { tweet_id: 'older', captured_at: NOW - 19 * DAY, published_at: NOW - 20 * DAY, views: 2, likes: 0, replies: 0 },
  ] });
  assert.equal(report.smallAccount.windowDays, policy.learning.lookbackDays);
  assert.equal(report.smallAccount.breakoutHitRate.measured, 1);
  assert.equal(report.smallAccount.mainFeedYield.followerDelta, null);
  assert.match(report.smallAccount.digest.join(' '), /No originals or quotes/);
});

test('performance snapshots sort undated recent analytics above older dated profile rows', () => {
  store.recordPerformanceSnapshot({ posts: [{ id: 'legacy-profile', timestamp: NOW - DAY, views: 3 }],
    capturedAt: NOW - HOUR });
  store.recordPerformanceSnapshot({ posts: [{ id: 'undated-analytics', views: 2 }],
    capturedAt: NOW, metricSource: 'account_analytics' });
  const { posts } = store.getPerformanceSnapshot(1);
  assert.equal(posts[0].tweet_id, 'undated-analytics');
  assert.equal(posts[0].published_at, null);
});

function seedAttempt(outputTweetId, createdAt, { pipeline = 'original', state = 'confirmed_published' } = {}) {
  const key = `owned-${outputTweetId}`;
  store.upsertCandidates([{ key, source: 'owner', text: 'A build note.' }]);
  const item = store.ensureQueueItem(key, { lane: 'main', pipeline });
  db.prepare(`INSERT INTO publication_attempts(
    attempt_id, queue_item_id, candidate_key, lane, pipeline, action_type, action_fingerprint,
    state, claimed_at, output_tweet_id, created_at, updated_at
  ) VALUES (?, ?, ?, 'main', ?, 'direct', ?, ?, ?, ?, ?, ?)`).run(
    `${key}-${state}`, item.id, key, pipeline, key, state, createdAt, outputTweetId, createdAt, createdAt);
  return item;
}

test('snapshot backfills attempts and Snowflakes, then closes each due window once', () => {
  const publishedAt = NOW - 2 * DAY;
  const snowflake = (at) => String((BigInt(at) - 1288834974657n) << 22n);
  const id = snowflake(publishedAt - HOUR);
  const queueItem = seedAttempt(id, publishedAt);
  seedAttempt(id, publishedAt + HOUR, { state: 'confirmed_not_sent' });
  store.saveQueueItem({ ...queueItem, status: 'published', outputTweetId: id, publishedAt });
  const snowflakeOnly = snowflake(NOW - 2 * HOUR);
  const future = snowflake(NOW + 60_001);
  const legacy = seedAttempt('900000', publishedAt, { pipeline: 'reply' });
  store.saveQueueItem({ ...legacy, status: 'published', outputTweetId: '900000', lane: 'engagement' });
  const post = { id, views: 42, likes: 2, replies: 1, reposts: 3, profileVisits: 4, newFollows: 1 };
  store.recordPerformanceSnapshot({ posts: [post, { id: snowflakeOnly }, { id: future }, { id: '900000', views: 9, likes: 0, replies: 0, reposts: 0 }],
    capturedAt: NOW, metricSource: 'account_analytics' });
  const ledger = new Map(store.getPerformanceSnapshot().posts.map((row) => [row.tweet_id, row]));
  assert.equal(ledger.get(id).published_at, publishedAt);
  assert.equal(ledger.get(snowflakeOnly).published_at, NOW - 2 * HOUR);
  assert.equal(ledger.get(future).published_at, null);
  const windows = store.getPublicationMeasurements(queueItem.id);
  assert.deepEqual(windows.map((row) => row.windowMinutes), [15, 60, 360, 1440]);
  assert.ok(windows.every((row) => row.views === 42 && row.reposts === 3 && row.followerDelta === null));
  assert.deepEqual(store.getPublicationMeasurements(legacy.id).map((row) => row.windowMinutes), [15, 60, 360, 1440]);
  store.recordPerformanceSnapshot({ posts: [{ id, views: 80, likes: 2, replies: 1, reposts: 3 }],
    capturedAt: NOW + HOUR, metricSource: 'x_read_post_refresh' });
  assert.deepEqual(store.getPublicationMeasurements(queueItem.id).map((row) => row.views), [42, 42, 42, 42]);
  const result = store.refreshGrowthPerformanceAnalysis({ now: NOW + HOUR });
  assert.equal(result.smallAccount.mainFeedYield.profileVisits, 4);
  assert.equal(result.smallAccount.mainFeedYield.newFollows, 1);
});

test('post refresh selects unmeasured confirmed IDs before the oldest measurement', () => {
  const now = NOW + 100 * DAY;
  seedAttempt('100001', now - 3 * HOUR);
  seedAttempt('100002', now - 4 * HOUR);
  seedAttempt('100003', now - 5 * HOUR);
  seedAttempt('100004', now - HOUR);
  seedAttempt('100005', now - 15 * DAY);
  seedAttempt('100006', now - 3 * HOUR, { state: 'confirmed_not_sent' });
  seedAttempt('non-numeric', now - 3 * HOUR);
  store.recordPerformanceSnapshot({ posts: [{ id: '100002' }], capturedAt: now - 2 * HOUR });
  store.recordPerformanceSnapshot({ posts: [{ id: '100003' }], capturedAt: now - 3 * HOUR });
  const candidates = store.listPostMetricRefreshCandidates({ since: now - 14 * DAY, until: now - 2 * HOUR, limit: 2 });
  assert.deepEqual(candidates.map((attempt) => attempt.outputTweetId), ['100001', '100003']);
});

test('HTTP refresh records exact counts and continues after errors and missing metrics', async () => {
  const storeWrites = [];
  const requested = [];
  const report = await refreshRecentPostMetrics({
    now: NOW, limit: 5,
    store: {
      listPostMetricRefreshCandidates(options) {
        assert.deepEqual(options, { since: NOW - 14 * DAY, until: NOW - 2 * HOUR, limit: 5 });
        return ['100001', '100002', '100003', '100004', '100005'].map((outputTweetId) => ({ outputTweetId }));
      },
      recordPerformanceSnapshot(snapshot) { storeWrites.push(snapshot); },
    },
    xRead({ kind, id }) {
      assert.equal(kind, 'post');
      requested.push(id);
      if (id === '100002') return { ok: false, reason: 'Rate limited' };
      if (id === '100003') throw new Error('HTTP timeout');
      return { ok: true, posts: [{ id, text: 'Observed', views: id === '100004' ? null : 0,
        likes: 2, replies: 1, reposts: 0 }] };
    },
  });
  assert.deepEqual(requested, ['100001', '100002', '100003', '100004', '100005']);
  assert.deepEqual(report, { checked: 5, recorded: 2, skipped: 3, capturedAt: NOW,
    errors: [{ id: '100002', error: 'Rate limited' }, { id: '100003', error: 'HTTP timeout' }] });
  assert.deepEqual(storeWrites, [{ capturedAt: NOW, metricSource: 'x_read_post_refresh',
    posts: ['100001', '100005'].map((id) => ({ id, text: 'Observed', views: 0, likes: 2, replies: 1, retweets: 0 })) }]);
});

test('preflight starts the optional HTTP refresh every six hours without waiting for it', async (t) => {
  const key = 'post_metrics_xread_last_at';
  const state = new Map();
  const calls = [];
  const fail = t.mock.method(console, 'error', () => {});
  const deps = {
    store: {
      getAppState: (name, fallback) => state.get(name) ?? fallback,
      setAppState: (name, value) => state.set(name, value),
      runStoreTransaction: (operation) => operation(),
    },
    getOperatorLeaseStatus: () => ({ active: false }),
    getPublicationReconciliationReadiness: () => ({ activeCount: 0 }),
    listSocialAttempts: () => [],
    listGrowthRuns: () => [],
    getGrowthOperatorDelegation: () => ({ state: 'running', mode: 'live' }),
    getAccountHealthSummary: () => ({ health: { state: 'constrained' } }),
    refreshPostMetrics: ({ now }) => new Promise((resolve, reject) => calls.push({ now, resolve, reject })),
  };
  const initial = await runLiveSessionPreflight({ deps, now: NOW });
  assert.equal(initial.reason, 'account_health_constrained');
  assert.equal(state.get(key), NOW);
  assert.equal(calls.length, 1);
  calls[0].reject(new Error('HTTP 429'));
  await new Promise((resolve) => setImmediate(resolve));
  await runLiveSessionPreflight({ deps, now: NOW + 6 * HOUR - 1 });
  assert.equal(calls.length, 1);
  assert.match(fail.mock.calls[0].arguments[0], /HTTP 429/);
  await runLiveSessionPreflight({ deps, now: NOW + 6 * HOUR });
  assert.equal(state.get(key), NOW + 6 * HOUR);
  assert.equal(calls.length, 2);
  calls[1].resolve();
});
