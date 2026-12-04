import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { evaluateSilentReplyDeboost } from '../health.js';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 9, 12, 12);
const sample = (count, overrides = {}) => Array.from({ length: count }, () => ({
  createdAt: NOW - 24 * HOUR, views: 3, likes: 0, replies: 0, targetReplies: 0, ...overrides,
}));

test('15 mature replies with low p90 and zero engagement trip for 72 hours', () => {
  const result = evaluateSilentReplyDeboost({ replies: sample(15), now: NOW });
  assert.equal(result.active, true);
  assert.equal(result.state, 'deboost_suspected');
  assert.equal(result.triggeredAt, NOW);
  assert.equal(result.cooldownUntil, NOW + 72 * HOUR);
  assert.deepEqual(result.evidence, { matureCount: 15, p90Views: 3, totalLikes: 0, totalReplies: 0, totalTargetReplies: 0 });
});

test('a small, immature, old, higher-reach or engaged sample stays clear', () => {
  const highP90 = sample(15);
  highP90[13].views = highP90[14].views = 4;
  for (const replies of [
    sample(14), sample(15, { createdAt: NOW - 11 * HOUR }),
    sample(15, { createdAt: NOW - 73 * HOUR }), highP90,
    [...sample(14), ...sample(1, { likes: 1 })],
    [...sample(14), ...sample(1, { replies: 1 })],
    [...sample(14), ...sample(1, { targetReplies: 1 })],
    [...sample(14), ...sample(1, { views: null }), ...sample(1, { createdAt: NaN })],
  ]) {
    const result = evaluateSilentReplyDeboost({ replies, now: NOW });
    assert.equal(result.active, false);
    assert.equal(result.state, 'clear');
  }
});

test('cooldown stays active before expiry, then examines mature replies sent after expiry', () => {
  const priorState = evaluateSilentReplyDeboost({ replies: sample(15), now: NOW });
  const expiry = priorState.cooldownUntil;
  assert.deepEqual(evaluateSilentReplyDeboost({ priorState, now: expiry - 1 }), priorState);
  const atExpiry = evaluateSilentReplyDeboost({ priorState, now: expiry });
  assert.equal(atExpiry.active, false);
  assert.equal(atExpiry.state, 'probe');
  assert.equal(atExpiry.probeMode, true);
  const now = expiry + 14 * HOUR;
  const replies = [...sample(2, { createdAt: expiry }), ...sample(1, { createdAt: expiry - 1 }),
    ...sample(1, { createdAt: now - 11 * HOUR })];
  assert.deepEqual(evaluateSilentReplyDeboost({ replies, priorState: atExpiry, now }).evidence, { probeCount: 2, required: 3 });
});

test('three mature probes clear on recovery or trip again if all have at most 3 views', () => {
  const previous = evaluateSilentReplyDeboost({ replies: sample(15), now: NOW });
  const expiry = previous.cooldownUntil;
  const now = expiry + 13 * HOUR;
  const priorState = evaluateSilentReplyDeboost({ priorState: previous, now: expiry });
  for (const observed of [{ views: 6 }, { likes: 1 }, { targetReplies: 1 }]) {
    const replies = [...sample(2, { createdAt: expiry }), ...sample(1, { createdAt: expiry, ...observed })];
    const result = evaluateSilentReplyDeboost({ replies, priorState, now });
    assert.equal(result.state, 'clear');
    assert.equal(result.probeMode, false);
    assert.equal(result.cooldownUntil, null);
  }
  const replies = sample(3, { createdAt: expiry });
  const result = evaluateSilentReplyDeboost({ replies, priorState, now });
  assert.equal(result.active, true);
  assert.equal(result.cooldownUntil, now + 72 * HOUR);
  replies[2].views = 5;
  assert.equal(evaluateSilentReplyDeboost({ replies, priorState, now }).state, 'probe');
});

test('the SQLite breaker blocks a run-bound reply claim and permits Quote and Original claims', async (t) => {
  const previousCwd = process.cwd();
  const scratch = await mkdtemp(path.join(tmpdir(), 'xgrowth-deboost-'));
  process.chdir(scratch);
  t.after(async () => {
    process.chdir(previousCwd);
    await rm(scratch, { recursive: true, force: true });
  });
  const [store, growth, pipeline, drafting, review] = await Promise.all([
    import('../store.js'), import('../growth_run.js'), import('../pipeline.js'),
    import('../drafting.js'), import('../content_review.js'),
  ]);
  process.env.X_GROWTH_REPLY_WRITER_MODE = 'operator';
  const db = new DatabaseSync(store.DB_FILE);
  t.after(() => db.close());
  const now = Date.now();
  const createdAt = now - 18 * HOUR;
  store.saveGrowthProductPolicy({ activity: { sleepStart: '00:00', sleepEnd: '00:00' } });
  store.configureGrowthOperatorDelegation({ mode: 'live' });
  const grant = store.startGrowthOperatorDelegation();
  store.saveAutonomousReplyGrantState({ state: 'running', mode: 'live', revision: 1, liveBudget: 10, budgetUsed: 0 });
  const insertAttempt = db.prepare(`INSERT INTO publication_attempts(
    attempt_id, queue_item_id, candidate_key, lane, pipeline, action_type, action_fingerprint,
    state, claimed_at, output_tweet_id, created_at, updated_at
  ) VALUES (?, ?, ?, 'engagement', 'reply', 'reply', ?, 'confirmed_published', ?, ?, ?, ?)`);
  const posts = [];
  for (let index = 0; index < 15; index++) {
    const id = String(90000 + index);
    const key = `historical-reply-${id}`;
    store.upsertCandidates([{ key, source: 'x', title: '@builder' }]);
    const item = store.ensureQueueItem(key, { lane: 'engagement', pipeline: 'reply' });
    insertAttempt.run(key, item.id, key, key, createdAt, id, createdAt, createdAt);
    posts.push({ id, views: 2, likes: 0, replies: 0, reposts: 0 });
  }
  store.recordPerformanceSnapshot({ posts, capturedAt: now });
  store.recordRelationshipEvent({ username: 'builder', eventType: 'target_reply', ourTweetId: posts[0].id, occurredAt: now - HOUR });
  const engaged = store.getAccountHealthSummary({ now });
  assert.equal(engaged.deboost.state, 'clear');
  db.prepare("DELETE FROM relationship_events WHERE event_type = 'target_reply'").run();

  const tripped = store.getAccountHealthSummary({ now });
  assert.equal(tripped.deboost.state, 'deboost_suspected');
  assert.equal(tripped.health.state, engaged.health.state);
  assert.equal(JSON.parse(store.getAppState('health_reply_deboost_v1')).cooldownUntil, now + 72 * HOUR);

  const { run } = growth.beginGrowthRun({ adapterType: 'test', sessionId: 'deboost-claims',
    capabilities: { reasoning: true, browser_read: true, browser_mutation: true, x_authenticated: true } });
  const options = { runId: run.runId, claimHolder: run.sessionId };
  assert.throws(() => store.claimActPublication({
    ...options, action: 'reply', text: 'Keep state recovery inside the commit boundary.',
    targetTweetId: '91001', targetUrl: 'https://x.com/builder/status/91001',
  }), { name: 'DomainValidationError', message: /Autonomous reply paused by silent deboost circuit breaker until/ });
  const quote = store.claimActPublication({
    ...options, action: 'quote', text: 'The transaction boundary matters when each retry can write to storage.',
    targetTweetId: '91002', targetUrl: 'https://x.com/builder/status/91002',
    editorial: {
      whyNow: 'The discussion gives developers a timely example of state recovery during transient failures.',
      distinctContribution: 'The example compares writes before and after commitment so developers can see which operation a retry might duplicate.',
      intendedAudience: 'Application developers who maintain background queues and retry operations.',
      whyNotReply: 'The example stands on its own for developers who did not see the original discussion.',
      sourceUrls: ['https://x.com/builder/status/91002'],
    },
  });
  assert.equal(quote.attempt.pipeline, 'quote');
  assert.equal(quote.attempt.state, 'claimed');

  const key = 'https://x.com/builder/status/91003';
  store.upsertCandidates([{ key, url: key, source: 'owner', title: '@builder', timestamp: now,
    text: 'Agent API recovery can preserve valid state across retries.' }]);
  const behavior = { decision: 'ACT', primaryPurpose: 'technical_value', socialMode: 'explainer',
    informationDepth: 'compact_reason', affectStrategy: 'neutral', affectProvenance: 'none',
    reasonToExist: 'Explain agent recovery and reliable transactions.' };
  const queue = pipeline.routeCandidate(key, 'original', { actor: 'agent', routeContext: { behavior } });
  const draft = { ...store.getDraftByCandidate(key),
    body: 'Agent recovery needs a clear transaction boundary. Use separate tests for rejected edits and committed work.',
    editor: { pipeline: 'original', behavior, evidenceUsed: [] } };
  const candidate = store.getCandidate(key);
  draft.editor.contentReview = review.bindContentReview({ passed: true, factualClaims: [], ownerClaims: [], voiceIssues: [], issues: [] },
    drafting.draftReviewContext(draft, candidate), { reviewer: 'writer_runtime' });
  store.saveDraft(draft);
  store.recordServerIndependentWriterReview(draft, { candidate });
  store.recordWritingStrategySelection({ queueItemId: queue.id, mode: 'off', selectionSource: 'manual', selectedBy: 'human' });
  pipeline.requestQueueReview(key);
  const approved = pipeline.approveQueueItemAsMissionAgent(key, { grantRevision: grant.revision,
    verificationProvenance: { authorityType: 'mission_agent', sourceReferences: [key], evidenceReferences: [] } });
  const original = store.claimQueueItemForPublication(approved.queueItem.id, options);
  assert.equal(original.attempt.pipeline, 'original');
  assert.equal(original.attempt.state, 'claimed');
});
