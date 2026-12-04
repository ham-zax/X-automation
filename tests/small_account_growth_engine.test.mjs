import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyAuthorTier, scoreRelationshipTarget } from '../relationship.js';
import { createXReader } from '../x_reads.js';

const originalCwd = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'small-account-growth-'));
const viralDir = path.join(scratch, '.viral-style-research');
const priorViralDir = process.env.VIRAL_STYLE_DIR;
process.chdir(scratch);
process.env.VIRAL_STYLE_DIR = viralDir;
after(async () => {
  if (priorViralDir == null) delete process.env.VIRAL_STYLE_DIR;
  else process.env.VIRAL_STYLE_DIR = priorViralDir;
  process.chdir(originalCwd);
  await rm(scratch, { recursive: true, force: true });
});

const store = await import('../store.js');
const { getWritingStrategyPreview } = await import('../writing_strategy.js');

test('author tiers classify follower boundaries and unknown counts', () => {
  for (const [count, tier] of [
    [null, 'unknown'], [undefined, 'unknown'], [Infinity, 'unknown'], [NaN, 'unknown'], [-1, 'unknown'],
    [0, 'tier_micro'], [149, 'tier_micro'], [150, 'tier_a_peer'], ['800', 'tier_a_peer'],
    [2999, 'tier_a_peer'], [3000, 'tier_b_connector'], [24_999, 'tier_b_connector'], [25_000, 'tier_c_large'],
  ]) {
    assert.equal(classifyAuthorTier(count), tier, String(count));
  }
});

test('relationship reach prioritizes peers below 1,000 owner followers and preserves legacy buckets', () => {
  const score = (followerCount, ownerFollowers, relationshipStage) =>
    scoreRelationshipTarget({ username: 'builder', followerCount, relationshipStage }, { ownerFollowers });
  for (const [followerCount, value, bucket, tier] of [
    [149, 0, '<150', 'tier_micro'], [800, 3, '150-3k', 'tier_a_peer'],
    [8000, 2, '3k-25k', 'tier_b_connector'], [25_000, 0, '25k-100k', 'tier_c_large'],
    [200_000, -1, '100k+', 'tier_c_large'],
  ]) {
    const result = score(followerCount, 72);
    assert.equal(result.components.reachModifier, value);
    assert.deepEqual(result.explanation.reach, { value, followerCount, bucket, tier });
  }
  for (const stage of ['responsive', 'recurring', 'connected', 'mutual']) {
    assert.equal(score(200_000, 72, stage).components.reachModifier, 0);
  }
  for (const ownerFollowers of [undefined, 1000, 5000]) {
    for (const [followerCount, value, bucket] of [
      [800, -2, '<1k'], [1000, -1, '1k-5k'], [8000, 0, '5k-20k'],
      [20_000, 1, '20k-100k'], [200_000, 3, '100k-500k'], [500_000, 5, '500k+'],
    ]) {
      assert.deepEqual(score(followerCount, ownerFollowers).explanation.reach, { value, followerCount, bucket });
    }
  }
});

test('X reader keeps optional follower and bookmark counts and omits invalid or absent counts', async () => {
  const tweets = [
    { authorFollowers: 800, followersCount: 900, bookmarkCount: 0, bookmarks: 3 },
    { followersCount: 8000, bookmarks: 5 },
    { user: { followersCount: 200_000 } },
    { author: { followersCount: 0 }, bookmarkCount: 2 },
    {},
    { authorFollowers: Infinity, bookmarks: -1 },
    { authorFollowers: -1, bookmarkCount: 1.5 },
  ];
  const reader = await createXReader({ scraper: {
    async *searchTweets() {
      for (const [index, counts] of tweets.entries()) {
        yield { id: String(10000 + index), username: 'builder', text: 'Post', ...counts };
      }
    },
  } });
  const posts = await reader.search('builder', 'Top', 10);
  const [direct, legacy, user, author, ...omitted] = posts;
  assert.equal(direct.authorFollowers, 800);
  assert.equal(direct.bookmarks, 0);
  assert.equal(legacy.authorFollowers, 8000);
  assert.equal(legacy.bookmarks, 5);
  assert.equal(user.authorFollowers, 200_000);
  assert.equal(Object.hasOwn(user, 'bookmarks'), false);
  assert.equal(author.authorFollowers, 0);
  assert.equal(author.bookmarks, 2);
  assert.equal(omitted.length, 3);
  for (const post of omitted) {
    assert.equal(Object.hasOwn(post, 'authorFollowers'), false);
    assert.equal(Object.hasOwn(post, 'bookmarks'), false);
  }
});

test('strategy preview excludes larger viral cohorts and offers proof formats below 1,000 followers', async () => {
  const now = Date.now();
  const posts = [];
  const snapshots = [];
  const intents = [];
  const cohorts = [
    [800, 'build_in_public'], [40_000, 'create_urgency'], [200_000, 'provoke_opinion'], [600_000, 'share_news_update'],
  ];
  for (const [authorFollowers, primaryIntent] of cohorts) {
    for (let index = 0; index < 5; index++) {
      const id = String(20000 + posts.length);
      posts.push({ id, username: `builder${id}`, text: 'Tested a small API change.', createdAt: now - 2 * 86_400_000 });
      snapshots.push({ tweetId: id, observedAt: now - 60_000, postAgeMinutes: 2879, authorFollowers, views: 1000 });
      intents.push({ tweetId: id, classifiedAt: now - 60_000, primaryIntent, confidence: 0.9 });
    }
  }
  await mkdir(viralDir);
  for (const [name, rows] of [['posts', posts], ['snapshots', snapshots], ['intent_ai', intents]]) {
    await writeFile(path.join(viralDir, `${name}.jsonl`), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  }

  const key = 'https://x.com/builder/status/12345';
  store.upsertCandidates([{ key, url: key, source: 'x', title: '@builder', timestamp: now,
    text: 'Debugging TypeScript React API errors in developer tools. Trace an agent retry through the SQLite transaction to catch state corruption.',
    metrics: { views: 20000, likes: 300, retweets: 30, replies: 10 } }]);
  const queueItem = store.ensureQueueItem(key, { pipeline: 'quote', status: 'drafting' });
  assert.equal(queueItem.pipeline, 'quote');
  const intentOptions = (preview) => preview.shortlist.options.map((option) => option.intent).filter(Boolean).sort();
  const unknown = await getWritingStrategyPreview(queueItem.id);
  assert.deepEqual(intentOptions(unknown), ['build_in_public']);

  store.recordGrowthFollowerObservation({ followers: 72, observedAt: now });
  const small = await getWritingStrategyPreview(queueItem.id);
  assert.deepEqual(intentOptions(small), ['build_in_public']);
  assert.deepEqual(small.smallAccountGuidance, {
    active: true,
    recommendedFormats: ['demo_or_artifact_teardown', 'before_after_ui_or_systems_tradeoff', 'debugging_postmortem_or_micro_note'],
    linkPlacementRule: 'Never place external URLs in tweet 1; put any reference link in a self-reply.',
    reason: 'Owner follower count is below 1,000; mega-account viral hooks are suppressed in favor of builder proof formats.',
  });

  store.recordGrowthFollowerObservation({ followers: 1000, observedAt: Date.now() });
  const established = await getWritingStrategyPreview(queueItem.id);
  assert.deepEqual(intentOptions(established), cohorts.map(([, intent]) => intent).sort());
  assert.equal(Object.hasOwn(established, 'smallAccountGuidance'), false);
});

function bridge(command, payload = {}) {
  const entry = fileURLToPath(new URL('../agent_bridge.js', import.meta.url));
  const [input, output, errors] = ['bridge-input', 'bridge-output', 'bridge-errors']
    .map((name) => path.join(scratch, name));
  writeFileSync(input, JSON.stringify(payload));
  // Use regular files because the sandbox can block Node's subprocess pipes.
  const stdio = [openSync(input, 'r'), openSync(output, 'w'), openSync(errors, 'w')];
  try {
    const result = spawnSync(process.execPath, [entry, command], { stdio, timeout: 10_000 });
    assert.ifError(result.error);
    return { status: result.status, stdout: readFileSync(output, 'utf8'), stderr: readFileSync(errors, 'utf8') };
  } finally {
    stdio.forEach((descriptor) => closeSync(descriptor));
  }
}

test('quote-prepare is registered and fails closed before routing without a key or active lease', () => {
  const help = bridge('help');
  assert.equal(help.status, 1);
  assert.match(JSON.parse(help.stderr).error, /\|quote-prepare\|/);

  const missingKey = bridge('quote-prepare', { runId: 'run', sessionId: 'session' });
  assert.equal(missingKey.status, 1);
  assert.match(JSON.parse(missingKey.stderr).error, /requires "key"/);

  const key = 'https://x.com/builder/status/23456';
  store.upsertCandidates([{ key, url: key, source: 'x', text: 'A new TypeScript tool.' }]);
  for (const [payload, error] of [
    [{ key }, /requires runId and an active Growth Run lease/],
    [{ key, runId: 'run' }, /requires sessionId/],
    [{ key, runId: 'run', sessionId: 'session' }, /does not own the active operator lease/],
  ]) {
    const denied = bridge('quote-prepare', payload);
    assert.equal(denied.status, 1);
    assert.match(JSON.parse(denied.stderr).error, error);
    assert.equal(denied.stdout, '');
    assert.equal(store.getQueueItemByCandidate(key), null);
    assert.equal(store.getDraftByCandidate(key), null);
  }
});
