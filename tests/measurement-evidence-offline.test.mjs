import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { observedCount } from '../measurement_counts.js';

const cwd = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'measurement-evidence-'));
const originalFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error('Network disabled in this offline fixture'); };
process.chdir(scratch);
after(async () => {
  globalThis.fetch = originalFetch;
  process.chdir(cwd);
  await rm(scratch, { recursive: true, force: true });
});
const store = await import('../store.js');
const { captureDuePublicationMeasurements } = await import('../automation.js');

test('only observed nonnegative integer counts are accepted, including zero', () => {
  for (const invalid of [undefined, null, '', ' ', '-', NaN, Infinity, true, {}, [], -1, 0.5]) {
    assert.equal(observedCount(invalid), null);
  }
  assert.equal(observedCount(0), 0);
  assert.equal(observedCount(' 0 '), 0);
  assert.equal(observedCount('42'), 42);
});

test('due measurements do not close on missing counts and keep the first complete capture context', async () => {
  const capturedAt = Date.now();
  const publishedAt = capturedAt - 30 * 60_000;
  const key = 'measurement-offline-fixture';
  const id = '12345';
  store.upsertCandidates([{ key, source: 'fixture', title: 'Fixture', url: 'https://example.invalid/article' }]);
  const item = store.ensureQueueItem(key, { lane: 'main', pipeline: 'original' });
  store.saveQueueItem({ ...item, status: 'published', outputTweetId: id, publishedAt });
  const due = () => store.listDueMeasurementWindows(capturedAt).filter((window) => window.queueItemId === item.id);
  assert.deepEqual(due().map((window) => window.windowMinutes), [15]);

  const post = { id, timestamp: publishedAt, views: 0, likes: 0, reposts: 0, replies: 0 };
  const profile = { followersCount: 0 };
  store.recordPerformanceSnapshot({ profile, posts: [{ ...post, likes: null }], capturedAt });
  assert.equal(due().length, 1);
  const partial = await captureDuePublicationMeasurements({
    now: capturedAt, performanceSource: async () => ({ profile, posts: [{ ...post, replies: '' }], capturedAt }),
  });
  assert.equal(partial.skipped[0]?.reason, 'post_counts_unavailable');
  assert.equal(store.getPublicationMeasurements(item.id).length, 0);

  const finalAt = capturedAt;
  const result = await captureDuePublicationMeasurements({
    now: finalAt,
    performanceSource: async () => ({ profile, posts: [post], capturedAt: finalAt }),
    attributionContext: { overlappingMainFeedPublications: 2 },
  });
  assert.equal(result.captured.length, 1);
  const [measurement] = store.getPublicationMeasurements(item.id);
  assert.equal(measurement.views, 0);
  assert.equal(measurement.followerDelta, null);
  assert.equal(measurement.metadata.attributionInput.overlappingMainFeedPublications, 2);
  assert.ok(measurement.metadata.health);
  assert.equal(due().length, 0);
});
