export const DYNAMIC_EXPRESSION_STATE_KEY = 'dynamic_expression_state_v1';

const PRAISE_OPENER_PATTERN = /^(?:congrats|congratulations|nice|love|great|cool|awesome|amazing)\b/i;

// recentReplies is newest-first across both candidate_actions and published drafts.
export function computeCadenceEntropy(recentReplies = []) {
  const normalized = (Array.isArray(recentReplies) ? recentReplies : [])
    .map((item) => (typeof item === 'string' ? item : item && typeof item === 'object' ? item.text : ''))
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 6);
  const newest = normalized.slice(0, 3);
  const questionStreak = newest.filter((text) => text.includes('?')).length;
  const totalQuestions = normalized.filter((text) => text.includes('?')).length;
  const praiseOpenerCount = newest.filter((text) => PRAISE_OPENER_PATTERN.test(text)).length;
  const lowercaseCount = newest.filter((text) => /^[a-z]/.test(text)).length;
  const avgChars = normalized.length
    ? normalized.reduce((sum, text) => sum + text.length, 0) / normalized.length
    : 0;
  const constraints = [];
  if (questionStreak >= 1 || totalQuestions >= 2) {
    constraints.push('Recent replies already asked questions — do NOT end with a question mark or ask any question this turn; write a warm, plain statement, appreciation, or relatable observation.');
  }
  if (praiseOpenerCount >= 2) {
    constraints.push("Recent replies opened with praise/Congrats — keep warm appreciation, just vary the opening words by starting directly on the concrete detail or problem solved (zero 'Congrats/Nice' opener).");
  }
  if (normalized.length >= 3 && avgChars > 185) {
    constraints.push('Recent replies ran long — keep this one concise (under 140 characters) in plain everyday words, never compressed into a metaphor or riddle.');
  } else if (normalized.length >= 3 && avgChars < 60) {
    constraints.push('Recent replies were ultra-short — spend 1-2 plain, clear sentences so the thought is effortless to read on first glance.');
  }
  if (newest.length === 3 && lowercaseCount === 3) {
    constraints.push('Mix casing naturally — use normal sentence capitalization this turn so lowercase never becomes a robotic tic.');
  }
  return {
    questionStreak,
    totalQuestions,
    praiseOpenerCount,
    avgChars: Math.round(avgChars || 0),
    constraints,
    cadenceConstraint: constraints.join(' ') || 'Write in plain, natural developer English; spend the extra clear words that make the meaning effortless on first read.',
  };
}

function storedAffect(item) {
  const snapshot = item?.draft_json;
  let draft = snapshot;
  if (typeof snapshot === 'string') {
    try { draft = JSON.parse(snapshot); } catch { draft = null; }
  }
  return item?.affectStrategy || item?.behavior?.affectStrategy || item?.editor?.behavior?.affectStrategy
    || item?.sourceIdentity?.editorial?.behavior?.affectStrategy
    || draft?.editor?.behavior?.affectStrategy || draft?.behavior?.affectStrategy || draft?.affectStrategy;
}

export function readRecentReplyHistory(store, limit = 6) {
  if (!Number.isInteger(limit) || limit < 1) return [];
  const merged = [];
  const add = (item, value, at) => {
    const text = String(value || '').trim();
    if (!text) return;
    let affectStrategy = storedAffect(item);
    if (!affectStrategy && item?.candidateKey) {
      const draft = store.getDraftByCandidate?.(item.candidateKey);
      if (String(draft?.body || '').trim() === text) affectStrategy = storedAffect(draft);
    }
    merged.push({ text, at: Number(at || 0), ...(affectStrategy ? { affectStrategy } : {}) });
  };
  try {
    for (const item of store.listPublicationAttempts?.({ state: 'confirmed_published', limit: Math.max(100, limit + 4) }) || []) {
      if (item.state === 'confirmed_published' && (item.pipeline || item.actionType) === 'reply') {
        add(item, item.approvedContent || item.text, item.sendStartedAt || item.createdAt || item.reconciledAt);
      }
    }
  } catch {
    // Older store adapters can still supply action or draft history.
  }
  try {
    for (const item of store.listRecentPublishedReplies?.({ limit: limit + 4 }) || []) {
      add(item, item.text || item.outputText, item.createdAt);
    }
  } catch {
    // Fall back to the publication and draft records when the action read fails.
  }
  try {
    for (const item of store.listRecentPublishedContent?.({ kind: 'reply', limit: limit + 4 }) || []) {
      const queue = item.candidateKey ? store.getQueueItemByCandidate?.(item.candidateKey) : null;
      if (queue?.status === 'approved' && !queue.publishedAt && !queue.outputTweetId
        && store.getDraftByCandidate?.(item.candidateKey)?.status !== 'published') continue;
      add(item, item.text || item.body, item.publishedAt || queue?.publishedAt || item.updatedAt);
    }
  } catch {
    // Optional on store adapters that only have publication or action history.
  }
  const unique = new Map();
  for (const { text, affectStrategy } of merged.sort((left, right) => right.at - left.at)) {
    const existing = unique.get(text);
    if (!existing) unique.set(text, { text, ...(affectStrategy ? { affectStrategy } : {}) });
    else if (!existing.affectStrategy && affectStrategy) existing.affectStrategy = affectStrategy;
  }
  return [...unique.values()].slice(0, limit);
}

// Compatibility for the deprecated dynamic-expression bridge command.
export function getDynamicExpressionSummary(store) {
  const history = readRecentReplyHistory(store);
  return { retired: true, stateKey: DYNAMIC_EXPRESSION_STATE_KEY, recentReplyCount: history.length, cadence: computeCadenceEntropy(history) };
}
