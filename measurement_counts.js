// A missing or malformed count is not an observed zero.
export function observedCount(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function measurementPostCounts(post) {
  return {
    views: observedCount(post?.views),
    likes: observedCount(post?.likes),
    reposts: observedCount(post?.retweets ?? post?.reposts),
    replies: observedCount(post?.replies),
    bookmarks: observedCount(post?.bookmarks ?? post?.bookmarkCount),
  };
}

export function hasRequiredPostCounts({ views, likes, reposts, replies }) {
  return [views, likes, reposts, replies].every((count) => count !== null);
}
