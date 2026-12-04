import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { activityWindow } from '../growth_activity_policy.js';
import { DEFAULT_GROWTH_POLICY } from '../growth_product_policy.js';

const scratch = mkdtempSync(path.join(tmpdir(), 'xgrowth-policy-velocity-'));
const previousCwd = process.cwd();
process.chdir(scratch);
after(() => {
  process.chdir(previousCwd);
  rmSync(scratch, { recursive: true, force: true });
});
process.env.X_GROWTH_REPLY_WRITER_MODE = 'operator';
const store = await import('../store.js');
const { beginGrowthRun, finishGrowthRun } = await import('../growth_run.js');
const { confirmPublicationAttemptPublished } = await import('../publication_reconciliation.js');

before(() => {
  store.configureGrowthOperatorDelegation({ mode: 'live' }, { actor: 'human' });
  store.startGrowthOperatorDelegation({ actor: 'human' });
  store.saveAutonomousReplyGrantState({ state: 'running', mode: 'live', revision: 1, liveBudget: 25 });
});

const ist = (date, time) => Date.parse(`2026-12-${date}T${time}:00+05:30`);

function startRun(now) {
  return beginGrowthRun({
    now, adapterType: 'test', sessionId: 'policy-velocity-guard',
    ceilings: { maxPublicMutations: 25 },
  }).run;
}

function claimReply(run, now, targetTweetId) {
  return store.claimActPublication({
    action: 'reply', text: `Retries need a time budget (fixture ${targetTweetId}).`,
    targetTweetId, now, runId: run.runId, claimHolder: run.sessionId,
  }).attempt;
}

function confirmReply(attempt, now) {
  const outputTweetId = `7${attempt.targetTweetId}`;
  return confirmPublicationAttemptPublished(attempt.attemptId, {
    now, outputTweetId, evidence: { verifiedBy: 'test', outputTweetId },
  });
}

test('default growth policy uses IST rest hours and small-account daily limits', () => {
  const { activity, lanes } = DEFAULT_GROWTH_POLICY;
  assert.equal(activity.timeZone, 'Asia/Kolkata');
  assert.equal(activity.sleepStart, '01:00');
  assert.equal(activity.sleepEnd, '08:30');
  assert.equal(lanes.reply.dailyLimit, 15);
  assert.equal(lanes.quote.dailyLimit, 2);
  assert.equal(lanes.original.dailyLimit, 2);
});

test('activityWindow applies the default sleep window in IST', () => {
  for (const [time, rest] of [
    ['00:59', false], ['01:00', true], ['02:00', true], ['08:00', true],
    ['08:30', false], ['09:00', false], ['23:30', false],
  ]) {
    const window = activityWindow({ now: ist('04', time), policy: DEFAULT_GROWTH_POLICY });
    assert.equal(window.localTime, time);
    assert.equal(window.rest, rest, time);
  }
});

test('the autonomous reply claim counts the prior 24 hours and blocks the next reply at the daily limit', () => {
  const earlier = ist('02', '11:59');
  const earlierRun = startRun(earlier);
  const oldAttempt = claimReply(earlierRun, earlier, '650000');
  store.markPublicationAttemptSendStarted(oldAttempt.attemptId, { now: earlier });
  assert.equal(confirmReply(oldAttempt, earlier).state, 'confirmed_published');
  finishGrowthRun(earlierRun.runId, { now: earlier });

  const now = ist('03', '12:00');
  const run = startRun(now);
  for (let i = 1; i <= 15; i += 1) {
    const attempt = claimReply(run, now, String(650000 + i));
    assert.equal(attempt.state, 'claimed');
    store.markPublicationAttemptSendStarted(attempt.attemptId, { now });
    assert.equal(confirmReply(attempt, now).state, 'confirmed_published');
  }
  assert.throws(() => claimReply(run, now, '650016'), /Configured reply daily maximum reached \(15\)/);
  assert.equal(store.getPublicationAttemptCounts({ runId: run.runId }).confirmed_published, 15);
  assert.equal(store.getBlockingActAttemptForTarget('650016'), null);
  finishGrowthRun(run.runId, { now });
});

test('the autonomous reply claim blocks during IST rest and allows reconciliation and waking claims', () => {
  const beforeRest = ist('06', '00:59');
  const beforeRestRun = startRun(beforeRest);
  const attempt = claimReply(beforeRestRun, beforeRest, '650020');
  store.markPublicationAttemptSendStarted(attempt.attemptId, { now: beforeRest });
  finishGrowthRun(beforeRestRun.runId, { now: beforeRest });

  const rest = ist('06', '08:00');
  const restRun = startRun(rest);
  assert.throws(() => claimReply(restRun, rest, '650021'), /Autonomous reply blocked by activity policy: rest_hours_no_verified_breakout \(08:00 Asia\/Kolkata; rest 01:00–08:30\)/);
  assert.equal(store.getBlockingActAttemptForTarget('650021'), null);
  assert.equal(confirmReply(attempt, rest).state, 'confirmed_published');
  finishGrowthRun(restRun.runId, { now: rest });

  const awake = ist('06', '08:30');
  const awakeRun = startRun(awake);
  assert.equal(claimReply(awakeRun, awake, '650021').state, 'claimed');
  finishGrowthRun(awakeRun.runId, { now: awake });
});
