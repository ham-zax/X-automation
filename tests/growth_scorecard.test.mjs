import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DomainValidationError } from '../errors.js';
import { buildGrowthScorecard, getGrowthScorecard } from '../growth_scorecard.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.now();
const previousCwd = process.cwd();
const scratch = mkdtempSync(path.join(tmpdir(), 'xgrowth-scorecard-'));
process.chdir(scratch);

const store = await import('../store.js');
const { getXSignalWatchlist, updateXSignalWatchlist } = await import('../x_discovery.js');
const db = new DatabaseSync(store.DB_FILE);
after(() => {
  db.close();
  process.chdir(previousCwd);
  rmSync(scratch, { recursive: true, force: true });
});

function readDatabase() {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
  return tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}" ORDER BY rowid`).all()]);
}

const watchlistStateKey = 'x_signal_watchlist_v1';

function publication(id, pipeline, at, { handle = 'builder', state = 'confirmed_published' } = {}) {
  const key = `owned-${id}`;
  const url = `https://x.com/${handle}/status/${id}`;
  store.upsertCandidates([{ key, source: 'owner', text: 'Candidate text.' }]);
  const item = store.ensureQueueItem(key, { lane: pipeline === 'reply' ? 'engagement' : 'main', pipeline });
  db.prepare(`INSERT INTO publication_attempts(
    attempt_id, queue_item_id, candidate_key, lane, pipeline, action_type, action_fingerprint,
    approved_content, target_url, target_tweet_id, state, claimed_at, output_tweet_id, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    key, item.id, key, item.lane, pipeline, pipeline, key, `A practical note ${id}.`, url, `parent-${id}`, state, at, id, at, at);
}

function relationshipEvent(handle, eventType, occurredAt, extras = {}) {
  store.recordRelationshipEvent({ username: handle, eventType, occurredAt, ...extras });
}

test('empty SQLite store produces truthful counters and no writes', async () => {
  const before = readDatabase();
  const report = await getGrowthScorecard({ now: NOW });
  assert.equal(report.windowDays, 14);
  assert.equal(report.generatedAt, NOW);
  assert.equal(report.windowStartAt, NOW - 14 * DAY);
  assert.deepEqual(report.followers, { current: null, baseline: null, netDelta: null, observationsInWindow: 0 });
  assert.deepEqual(report.mutuals, { total: 0, newInWindow: 0 });
  assert.deepEqual(report.authorReplyBackRate, { replies: 0, replyBacks: 0, rawRate: null, smoothedRate: null });
  assert.deepEqual(report.breakoutHitRate, { measured: 0, breakouts: 0, rawRate: null, smoothedRate: null });
  assert.deepEqual(report.deboost, { active: false, state: 'clear', cooldownUntil: null, probeMode: false,
    matureReplies72h: 0, p90Views72h: null, totalEngagement72h: 0, deboostDaysInWindow: [] });
  assert.deepEqual(report.mainFeed, { originals: 0, quotes: 0, threads: 0, total: 0, profileVisits: null, newFollows: null });
  assert.deepEqual(report.topExchanges, []);
  assert.deepEqual(report.watchlist, { activeCount: 0, maxActive: 60, addedInWindow: 0, refreshedInWindow: 0, staleCount: 0 });
  assert.equal(report.watchSignals.status, 'insufficient_data');
  assert.deepEqual(readDatabase(), before);
});

test('invalid inputs throw before any store reads', () => {
  for (const windowDays of [0, -5, 91, 'abc', 1.5]) {
    assert.throws(() => buildGrowthScorecard({}, { windowDays, now: NOW }), DomainValidationError);
  }
  for (const now of [NaN, Infinity, -Infinity, 'abc', null]) {
    assert.throws(() => buildGrowthScorecard({}, { now }), DomainValidationError);
  }
});

test('the first follower observation does not fabricate a zero delta', async () => {
  store.recordPerformanceSnapshot({ profile: { followersCount: 60 }, capturedAt: NOW - 15 * DAY });
  const { followers } = await getGrowthScorecard({ now: NOW - 14 * DAY });
  assert.deepEqual(followers, { current: 60, baseline: null, netDelta: null, observationsInWindow: 1 });
});

test('14-day review measures growth, confirmed exchanges, deboost and target progress', async () => {
  const cleanAt = NOW - 2 * DAY;
  const burstAt = Date.parse(new Date(NOW - 8 * DAY).toISOString().slice(0, 10)) + 12 * HOUR;
  const burstDay = new Date(burstAt).toISOString().slice(0, 10);
  const posts = [];
  const add = (id, pipeline, timestamp, { handle, state, ...metrics } = {}) => {
    publication(id, pipeline, timestamp, { handle, state });
    posts.push({ id, timestamp, ...metrics });
  };
  for (let index = 0; index < 15; index++) add(`burst-${index}`, 'reply', burstAt, { views: 2 });
  store.recordPerformanceSnapshot({ posts: [...posts], capturedAt: burstAt + 13 * HOUR });
  add('reply-a', 'reply', cleanAt, { handle: 'alpha', views: 18, likes: 1, replies: 1 });
  add('reply-b', 'reply', cleanAt, { handle: 'beta', views: 20, likes: 2 });
  add('reply-c', 'reply', cleanAt, { handle: 'gamma', views: 25, likes: 1, replies: 1 });
  add('reply-d', 'reply', NOW - 5 * DAY, { handle: 'delta', views: 5 });
  add('original', 'original', cleanAt, { views: 30, profileVisits: 4, newFollows: 1 });
  add('quote', 'quote', cleanAt, { views: 15, profileVisits: 2, newFollows: 0 });
  add('thread', 'thread', cleanAt, { views: 5, profileVisits: 0 });
  publication('unconfirmed', 'original', cleanAt, { state: 'investigating' });
  add('old', 'original', NOW - 20 * DAY, { views: 900, profileVisits: 100 });
  store.recordPerformanceSnapshot({ posts, capturedAt: NOW - HOUR });
  store.recordPerformanceSnapshot({ profile: { followersCount: 66 }, capturedAt: NOW - 9 * DAY });
  store.recordGrowthFollowerObservation({ followers: 72, observedAt: NOW });
  store.recordPerformanceSnapshot({ profile: { followersCount: 91 }, capturedAt: NOW + HOUR });

  relationshipEvent('alpha', 'target_reply', cleanAt + HOUR, { ourTweetId: 'reply-a' });
  relationshipEvent('alpha', 'target_reply', cleanAt + 2 * HOUR, { ourTweetId: 'reply-a' });
  relationshipEvent('beta', 'target_reply', cleanAt + HOUR, { sourceTweetId: 'parent-reply-b' });
  relationshipEvent('gamma', 'target_reply', cleanAt + HOUR, { ourTweetId: 'reply-c', metadata: { invalidated: true } });
  relationshipEvent('builder', 'target_reply', burstAt + 14 * HOUR, { ourTweetId: 'burst-0' });
  relationshipEvent('alpha', 'mutual_reached', cleanAt);
  relationshipEvent('alpha', 'mutual_reached', cleanAt + HOUR);
  relationshipEvent('beta', 'we_followed', NOW - 20 * DAY);
  relationshipEvent('beta', 'target_follow', cleanAt);
  relationshipEvent('gamma', 'mutual_reached', NOW - 21 * DAY);
  relationshipEvent('gamma', 'mutual_reached', cleanAt);
  store.upsertRelationshipProfile({ username: 'undated', mutual: true, firstSeenAt: NOW - 20 * DAY });

  store.setAppState(watchlistStateKey, JSON.stringify({ revision: 1, updatedAt: NOW, targets: [
    { username: 'alpha', addedAt: NOW - DAY, refreshedAt: NOW - HOUR },
    { username: 'beta', addedAt: NOW - 23 * DAY, updatedAt: NOW - 15 * DAY },
    { username: 'gamma', addedAt: NOW - 25 * DAY, refreshedAt: NOW - 2 * DAY },
    { username: 'disabled', enabled: false, addedAt: NOW - 18 * DAY },
    { username: 'undated' },
  ] }));

  const before = readDatabase();
  const burstReviewAt = burstAt + 13 * HOUR;
  const burstReport = await getGrowthScorecard({ windowDays: 1, now: burstReviewAt });
  assert.deepEqual(burstReport.deboost, { active: true, state: 'deboost_suspected', cooldownUntil: burstReviewAt + 3 * DAY,
    probeMode: false, matureReplies72h: 15, p90Views72h: 2, totalEngagement72h: 0, deboostDaysInWindow: [burstDay] });
  const report = await getGrowthScorecard({ now: NOW });
  assert.deepEqual(report.followers, { current: 72, baseline: 60, netDelta: 12, observationsInWindow: 2 });
  assert.deepEqual(report.mutuals, { total: 4, newInWindow: 2 });
  assert.deepEqual(report.authorReplyBackRate, { replies: 4, replyBacks: 2, rawRate: 2 / 4, smoothedRate: 3 / 8 });
  assert.deepEqual(report.breakoutHitRate, { measured: 7, breakouts: 5, rawRate: 5 / 7, smoothedRate: 6 / 11 });
  assert.deepEqual(report.deboost, { active: false, state: 'clear', cooldownUntil: null, probeMode: false,
    matureReplies72h: 3, p90Views72h: 25, totalEngagement72h: 9, deboostDaysInWindow: [burstDay] });
  assert.deepEqual(report.mainFeed, { originals: 1, quotes: 1, threads: 1, total: 3, profileVisits: 6, newFollows: 1 });
  assert.deepEqual(report.topExchanges, [
    { tweetId: 'reply-a', targetUsername: 'alpha', pipeline: 'reply', views: 18, likes: 1, replies: 2, excerpt: 'A practical note reply-a.' },
    { tweetId: 'reply-b', targetUsername: 'beta', pipeline: 'reply', views: 20, likes: 2, replies: 1, excerpt: 'A practical note reply-b.' },
    { tweetId: 'reply-c', targetUsername: 'gamma', pipeline: 'reply', views: 25, likes: 1, replies: 1, excerpt: 'A practical note reply-c.' },
  ]);
  assert.deepEqual(report.watchlist, { activeCount: 4, maxActive: 60, addedInWindow: 1, refreshedInWindow: 2, staleCount: 1 });
  assert.ok(report.learningDigest.length <= 4 && report.learningDigest.every((entry) => typeof entry === 'string'));
  assert.match(report.learningDigest.join(' '), /Excluded 1 low-reach days/);
  assert.deepEqual(report.watchSignals, { medianViewsTarget: 15, breakoutHitRateTarget: 0.4,
    authorReplyBackRateTarget: 0.3, mainFeedWeeklyTarget: 6, medianViews: 18,
    breakoutHitRate: 5 / 7, authorReplyBackRate: 2 / 4, mainFeedWeekly: 1.5, status: 'in_progress' });
  const longReport = await getGrowthScorecard({ windowDays: 90, now: NOW });
  assert.equal(longReport.mainFeed.total, 4);
  assert.equal(longReport.breakoutHitRate.measured, 8);
  assert.deepEqual(readDatabase(), before);
});

test('watchlist updates retain supplied dates and timestamp new targets and refreshes', () => {
  const first = updateXSignalWatchlist({ targets: [
    { username: '@Beta', addedAt: NOW },
    { username: 'bookmarked', updatedAt: NOW - HOUR },
    { username: 'undated' },
  ] }, { includeTimestamps: true });
  assert.deepEqual(first.targets, [
    { username: 'beta', enabled: true, note: '', addedAt: NOW - 23 * DAY, updatedAt: NOW - 15 * DAY, refreshedAt: first.updatedAt },
    { username: 'bookmarked', enabled: true, note: '', addedAt: first.updatedAt, updatedAt: NOW - HOUR },
    { username: 'undated', enabled: true, note: '', refreshedAt: first.updatedAt },
  ]);
  const second = updateXSignalWatchlist({ targets: [{ username: 'bookmarked' }] }, { includeTimestamps: true });
  assert.deepEqual(second.targets, [
    { username: 'bookmarked', enabled: true, note: '', addedAt: first.updatedAt, updatedAt: NOW - HOUR, refreshedAt: second.updatedAt },
  ]);
  assert.deepEqual(getXSignalWatchlist({ includeTimestamps: true }), second);
  assert.deepEqual(getXSignalWatchlist().targets, [{ username: 'bookmarked', enabled: true, note: '' }]);
});

test('growth-scorecard CLI reads the full review window without writing to SQLite', () => {
  const at = NOW - DAY;
  const entry = fileURLToPath(new URL('../agent_bridge.js', import.meta.url));
  const [input, output, errors] = ['bridge-input', 'bridge-output', 'bridge-errors'].map((name) => path.join(scratch, name));
  writeFileSync(input, JSON.stringify({ windowDays: 10, now: NOW }));
  updateXSignalWatchlist({ targets: [{ username: 'cli_target', addedAt: at, refreshedAt: at }] });
  // These missing markers and newer audience data would trigger writes through legacy paths.
  db.exec("DELETE FROM app_state WHERE key IN ('legacy_migrated', 'niche_profile_revision:v1')");
  db.prepare("UPDATE relationship_profiles SET last_scored_at = ? WHERE username = 'undated'").run(at);
  db.prepare(`INSERT INTO audience_profiles(username, follows_you, first_seen_at, last_seen_at)
    VALUES ('undated', 1, ?, ?)`).run(at, at);
  db.prepare(`WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 501)
    INSERT INTO publication_attempts(
      attempt_id, queue_item_id, candidate_key, lane, pipeline, action_type, action_fingerprint,
      state, claimed_at, output_tweet_id, created_at, updated_at
    )
    SELECT 'filler-' || n, queue_item_id, candidate_key, lane, 'repost', 'repost', 'filler-' || n,
      state, ?, 'filler-' || n, ?, ?
    FROM numbers CROSS JOIN publication_attempts WHERE attempt_id = 'owned-original'`).run(at, at, at);
  const before = readDatabase();
  const stdio = [openSync(input, 'r'), openSync(output, 'w'), openSync(errors, 'w')];
  // A concurrent writer lock also detects startup paths that only attempt a write.
  db.exec('BEGIN IMMEDIATE');
  try {
    const child = spawnSync(process.execPath, [entry, 'growth-scorecard'], { cwd: scratch, stdio, timeout: 10_000 });
    assert.ifError(child.error);
    assert.equal(child.status, 0, readFileSync(errors, 'utf8'));
    const report = JSON.parse(readFileSync(output, 'utf8'));
    assert.equal(report.windowDays, 10);
    assert.equal(report.generatedAt, NOW);
    assert.equal(report.mainFeed.total, 3);
    assert.equal(report.mutuals.total, 4);
    assert.deepEqual(report.watchlist, { activeCount: 1, maxActive: 60, addedInWindow: 1, refreshedInWindow: 1, staleCount: 0 });
  } finally {
    db.exec('ROLLBACK');
    stdio.forEach((descriptor) => closeSync(descriptor));
  }
  assert.deepEqual(readDatabase(), before);
});
