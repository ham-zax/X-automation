import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function refreshRecentPostMetrics({
  store, xRead, now = Date.now(), limit = 25,
  minAgeMs = 2 * 3_600_000, maxAgeMs = 14 * 86_400_000,
} = {}) {
  const candidates = store.listPostMetricRefreshCandidates({ since: now - maxAgeMs, until: now - minAgeMs, limit });
  const posts = [];
  const errors = [];
  for (const { outputTweetId: id } of candidates) {
    try {
      const read = await xRead({ kind: 'post', id });
      if (read?.ok !== true) {
        errors.push({ id, error: String(read?.reason || read?.error || 'Post read failed.') });
        continue;
      }
      const post = read.posts?.find((item) => String(item.id) === id);
      if (!post || ![post.views, post.likes, post.replies, post.reposts]
        .every((count) => Number.isFinite(count) && count >= 0)) continue;
      const publishedAt = Date.parse(post.at);
      posts.push({
        id, text: post.text, views: post.views, likes: post.likes, replies: post.replies, retweets: post.reposts,
        ...(Number.isFinite(publishedAt) ? { timestamp: publishedAt } : {}),
      });
    } catch (error) {
      errors.push({ id, error: String(error?.message || error) });
    }
  }
  if (posts.length) store.recordPerformanceSnapshot({ posts, capturedAt: now, metricSource: 'x_read_post_refresh' });
  return { checked: candidates.length, recorded: posts.length, skipped: candidates.length - posts.length, errors, capturedAt: now };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [store, { xRead }] = await Promise.all([import('../store.js'), import('../x_reads.js')]);
  const summary = await refreshRecentPostMetrics({ store, xRead });
  console.log(JSON.stringify(summary));
}
