import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GROWTH_POLICY } from '../growth_product_policy.js';
import { buildScoutCards, readScoutInput } from '../scout.js';

const NOW = Date.parse('2026-10-08T12:00:00Z');
const MIN = 60_000;

function cand(id, overrides = {}) {
  const url = `https://x.com/author${id}/status/${id}`;
  return {
    key: url,
    source: 'x',
    url,
    text: `post ${id}`,
    publishedAt: NOW - 60 * MIN,
    nicheScore: 60,
    viralTier: 'trending',
    viewsPerHour: 5000,
    engagementsPerHour: 200,
    hasAction: false,
    dispositionActive: false,
    blockingAttempt: false,
    ...overrides,
  };
}

function attempt(pipeline, minutesAgo, extra = {}) {
  return { pipeline, createdAt: NOW - minutesAgo * MIN, candidateKey: null, targetUrl: null, ...extra };
}

function replies(count) {
  return Array.from({ length: count }, (_, i) => attempt('reply', 30 + i, {
    candidateKey: `https://x.com/someone${i}/status/${i}`,
  }));
}

function build(overrides = {}) {
  return buildScoutCards({
    now: NOW,
    limit: 10,
    ownHandle: 'ham_zax',
    candidates: [],
    inspirationCandidates: [],
    attempts: [],
    ...overrides,
  });
}

function replyCards(result) {
  return result.cards.filter((card) => card.tier === 'T1');
}

function originalCard(result) {
  return result.cards.find((card) => card.tier === 'T2');
}

test('excludes own, acted, blocked and disposed candidates, not stale or below a score floor', () => {
  const result = build({
    attempts: replies(16),
    candidates: [
      cand(1, { url: 'https://x.com/ham_zax/status/1', key: 'https://x.com/ham_zax/status/1' }),
      cand(2, { publishedAt: NOW - 361 * MIN }),
      cand(3, { hasAction: true }),
      cand(4, { dispositionActive: true }),
      cand(5, { blockingAttempt: true }),
      cand(6, { nicheScore: 39 }),
      cand(7, { viewsPerHour: 1999 }),
      cand(8, { nicheScore: 40, viewsPerHour: 2000 }),
      cand(9),
    ],
  });
  assert.deepEqual(new Set(replyCards(result).map(card => card.author)),
    new Set(['author2', 'author6', 'author7', 'author8', 'author9']));
});

test('ranks higher velocity first when other factors match', () => {
  const result = build({
    attempts: replies(16),
    candidates: [
      cand(11, { viewsPerHour: 3000 }),
      cand(10, { viewsPerHour: 20000 }),
    ],
  });

  assert.deepEqual(replyCards(result).map((card) => card.author), ['author10', 'author11']);
});

test('reply counts are descriptive and do not change discovery eligibility', () => {
  const candidate = cand(20, { viewsPerHour: 600, nicheScore: 30 });
  for (const count of [3, 16, 20]) {
    const result = build({ attempts: replies(count), candidates: [candidate] });
    assert.equal(result.pace.repliesLast24h, count);
    assert.equal(result.pace.policy, 'opportunity_led_with_rest_and_breakout_override');
    assert.equal(Object.hasOwn(result.pace, 'behind'), false);
    assert.equal(Object.hasOwn(result.pace, 'relaxed'), false);
    assert.deepEqual(replyCards(result).map(card => card.author), ['author20']);
  }
});

test('original card is present when the last original was 120 min ago', () => {
  const result = build({ attempts: [attempt('original', 120)] });

  assert.ok(originalCard(result));
  assert.equal(result.pace.nextOriginalAt, null);
});

test('Original editorial review is not suppressed by fixed intervals or a daily count', () => {
  for (const attempts of [
    [attempt('original', 60)],
    [attempt('original', 60), attempt('original', 120), attempt('original', 180), attempt('original', 240)],
    [attempt('repost', 10)],
  ]) {
    const result = build({ attempts });
    assert.ok(originalCard(result), 'editorial review remains possible');
    assert.equal(originalCard(result).reason.requiresEditorialReview, true);
    assert.equal(result.pace.nextOriginalAt, null);
  }
});

test('source cards expose Reply and Quote choices without an automatic Quote quota', () => {
  const result = build({
    attempts: replies(16),
    candidates: [
      cand(30, { viralTier: 'breakout', viewsPerHour: 9000 }),
      cand(31, { viralTier: 'breakout', viewsPerHour: 8000 }),
      cand(32, { viralTier: 'breakout', viewsPerHour: 7000 }),
    ],
  });
  const cards = replyCards(result);
  assert.equal(cards.length, 3);
  assert.equal(cards[0].author, 'author30');
  for (const card of cards) {
    assert.equal(card.action, 'reply');
    assert.deepEqual(card.eligibleActions, ['reply', 'quote']);
  }
});

test('a prior reply to an author does not unilaterally disqualify a new distinct source', () => {
  const result = build({
    attempts: [...replies(16), attempt('reply', 40, { candidateKey: 'https://x.com/author30/status/9' })],
    candidates: [
      cand(30, { viralTier: 'breakout', viewsPerHour: 9000 }),
      cand(31, { viralTier: 'breakout', viewsPerHour: 8000 }),
    ],
  });
  assert.deepEqual(replyCards(result).map(card => card.author), ['author30', 'author31']);
});

test('recent Quote does not disqualify another distinct source from Reply or Quote', () => {
  const result = build({
    attempts: [...replies(16), attempt('quote', 10)],
    candidates: [cand(40, { viralTier: 'breakout', viewsPerHour: 9000 })],
  });

  const card = replyCards(result)[0];
  assert.equal(card.author, 'author40');
  assert.equal(card.action, 'reply');
  assert.deepEqual(card.eligibleActions, ['reply', 'quote']);
});

test('a fresh uncrowded builder post outranks a crowded mega-thread and names its surface strategy', () => {
  const result = build({
    attempts: replies(16),
    candidates: [
      cand(50, { observedMetrics: { replies: 4 }, viewsPerHour: 2500 }),
      cand(51, { observedMetrics: { replies: 300 }, viewsPerHour: 8000 }),
    ],
  });

  const cards = replyCards(result);
  assert.deepEqual(cards.map((card) => card.author), ['author50', 'author51']);
  assert.equal(cards[0].surfaceStrategy, 'early_root_reply');
  assert.equal(cards[1].surfaceStrategy, 'quote_or_peer_subreply');
});

function conversation(id, overrides = {}) {
  return {
    candidateKey: `https://x.com/peer${id}/status/${id}`,
    targetUsername: `peer${id}`,
    targetTweetId: String(id),
    engagementKind: 'peer_subreply',
    priority: 70 - id,
    sourceUrl: `https://x.com/peer${id}/status/${id}`,
    sourceText: `thread ${id}`,
    ...overrides,
  };
}

test('T0 mentions card surfaces ongoing conversations as bounded context', () => {
  const conversations = Array.from({ length: 7 }, (_, i) => conversation(i));
  const result = build({ activeConversations: conversations });
  const t0 = result.cards.find((card) => card.tier === 'T0');

  assert.equal(t0.activeConversationCount, 7);
  assert.equal(t0.activeConversations.length, 5);
  assert.deepEqual(t0.activeConversations.map((item) => item.targetUsername),
    ['peer0', 'peer1', 'peer2', 'peer3', 'peer4']);
});

test('rest hours keep the conversation count while withholding the list and the rest reason', () => {
  const result = build({
    env: { X_GROWTH_SLEEP_START: '00:00', X_GROWTH_SLEEP_END: '23:59' },
    activeConversations: [conversation(1), conversation(2)],
  });
  const t0 = result.cards.find((card) => card.tier === 'T0');

  assert.equal(result.pace.activity.rest, true);
  assert.equal(t0.activeConversationCount, 2);
  assert.deepEqual(t0.activeConversations, []);
  assert.match(t0.reason, /^Rest hours/);
});

test('T1 cards carry relationship context for the source author', () => {
  const result = build({
    attempts: [attempt('reply', 90, { candidateKey: 'https://x.com/author60/status/1' })],
    candidates: [cand(60), cand(61)],
    authorContext: {
      author60: {
        relationshipStage: 'responsive',
        saturationPressure: 12,
        saturationBand: 'low',
        lastTargetResponseAt: NOW - 30 * MIN,
        lastOurInteractionAt: NOW - 120 * MIN,
      },
    },
  });
  const cards = replyCards(result);
  const tracked = cards.find((card) => card.author === 'author60');
  const untracked = cards.find((card) => card.author === 'author61');

  assert.deepEqual(tracked.relationshipContext, {
    relationshipStage: 'responsive',
    authorFollowers: null,
    authorTier: 'unknown',
    inWatchlist: false,
    saturationPressure: 12,
    saturationBand: 'low',
    repliesLast24hToAuthor: 1,
    lastInteractionAt: NOW - 90 * MIN,
  });
  assert.deepEqual(untracked.relationshipContext, {
    relationshipStage: 'untracked',
    authorFollowers: null,
    authorTier: 'unknown',
    inWatchlist: false,
    saturationPressure: null,
    saturationBand: null,
    repliesLast24hToAuthor: 0,
    lastInteractionAt: null,
  });
});

test('a responsive relationship breaks a tie above an untracked peer', () => {
  const result = build({
    candidates: [cand(70), cand(71)],
    authorContext: {
      author71: { relationshipStage: 'mutual', saturationPressure: 10, saturationBand: 'low' },
    },
  });

  assert.deepEqual(replyCards(result).map((card) => card.author), ['author71', 'author70']);
});

test('high one-way saturation ranks below an unsaturated peer without disqualifying the card', () => {
  const result = build({
    candidates: [cand(80), cand(81)],
    authorContext: {
      author80: { relationshipStage: 'interacted', saturationPressure: 72, saturationBand: 'meaningful' },
      author81: { relationshipStage: 'untracked', saturationPressure: 8, saturationBand: 'low' },
    },
  });
  const cards = replyCards(result);

  assert.deepEqual(cards.map((card) => card.author), ['author81', 'author80']);
  assert.equal(cards[1].action, 'reply');
  assert.deepEqual(cards[1].eligibleActions, ['reply', 'quote']);
  assert.equal(cards[1].relationshipContext.saturationPressure, 72);
});

test('T1 cards classify source authors from candidate metrics or the tracked follower count', () => {
  const cards = replyCards(build({
    candidates: [
      cand(90, { observedMetrics: { authorFollowers: 800 } }),
      cand(91),
      cand(92, { observedMetrics: { authorFollowers: 200_000 } }),
      cand(93),
    ],
    authorContext: { author90: { followerCount: 9000 }, author91: { followerCount: 8000 } },
  }));
  const byAuthor = new Map(cards.map((card) => [card.author, card]));
  for (const [author, authorFollowers, authorTier] of [
    ['author90', 800, 'tier_a_peer'], ['author91', 8000, 'tier_b_connector'],
    ['author92', 200_000, 'tier_c_large'], ['author93', null, 'unknown'],
  ]) {
    const card = byAuthor.get(author);
    assert.equal(card.authorTier, authorTier);
    assert.equal(card.relationshipContext.authorTier, authorTier);
    assert.equal(card.relationshipContext.authorFollowers, authorFollowers);
  }
});

test('small-account ranking favors a responsive watchlist peer over a cold crowded thread', () => {
  const input = {
    candidates: [
      cand(94, { viewsPerHour: 800, observedMetrics: { authorFollowers: 800, replies: 14 } }),
      cand(95, { viewsPerHour: 100_000, observedMetrics: { authorFollowers: 200_000, replies: 80 } }),
    ],
    watchlistHandles: ['author94'],
    authorContext: { author94: { relationshipStage: 'responsive' } },
  };
  const small = replyCards(build({ ...input, audience: { observedFollowers: 72 } }));
  const established = replyCards(build({ ...input, audience: { observedFollowers: 1_000 } }));
  assert.deepEqual(small.map((card) => card.author), ['author94', 'author95']);
  assert.deepEqual(established.map((card) => card.author), ['author95', 'author94']);
  assert.equal(small[0].relationshipContext.inWatchlist, true);
  assert.equal(Math.round((small[0].score - established[1].score) * 10), 21);
  assert.equal(Math.round((small[1].score - established[0].score) * 10), -8);
});

test('three one-way replies in 14 days lower rank while a reply back cancels the cooldown', () => {
  const candidates = [cand(96), cand(97)];
  const withCounts = (theirReplies14d) => replyCards(build({
    candidates,
    authorContext: { author96: { ourReplies14d: 3, theirReplies14d } },
  }));
  const oneWay = withCounts(0);
  const reciprocal = withCounts(1);
  assert.deepEqual(oneWay.map((card) => card.author), ['author97', 'author96']);
  assert.deepEqual(reciprocal.map((card) => card.author), ['author96', 'author97']);
  assert.equal(oneWay[1].score, reciprocal[0].score - 1.5);
});

test('main-feed cue reports long gaps and clears when a Quote or Original is recent', () => {
  const cue = (attempts) => build({ attempts }).pace.mainFeedCue;
  const empty = cue([]);
  assert.equal(empty.needed, true);
  assert.equal(empty.hoursSinceMainFeed, null);
  assert.match(empty.reason, /Craft Quote or Proof Original/);
  assert.equal(cue([attempt('original', 36 * 60)]).needed, true);
  assert.equal(cue([attempt('quote', 36 * 60 - 1)]).needed, false);
  assert.deepEqual(cue([attempt('quote', 37 * 60)]), { ...empty, hoursSinceMainFeed: 37 });
  for (const pipeline of ['original', 'quote']) {
    assert.deepEqual(cue([attempt(pipeline, 60)]), { needed: false, hoursSinceMainFeed: 1, reason: null });
  }
});

test('pace includes the small-account learning digest alongside recommendations', () => {
  const digest = ['Authors answered 2 of 8 replies in 14 days.'];
  const recommendations = [{ topic: 'builder tools' }];
  const { pace } = build({ analysis: { revision: 3, generatedAt: NOW, recommendations, smallAccount: { digest } } });
  assert.deepEqual(pace.learning, { revision: 3, generatedAt: NOW, recommendations, digest });
});

function scoutStoreStub({ candidates = [], engagementItems = [], profiles = {}, events = {} } = {}) {
  const calls = { listEngagementItems: [], getRelationshipProfile: [], listRelationshipEvents: [] };
  const store = {
    getGrowthProductPolicy: () => DEFAULT_GROWTH_POLICY,
    getGrowthProductPolicyView: () => ({ audience: { selectivity: 100 } }),
    getGrowthPerformanceAnalysis: () => null,
    getDiscoverSnapshot: () => ({ fetchedAt: NOW - 5 * MIN }),
    listCandidates: ({ source }) => (source === 'x' ? candidates : []),
    listCandidateActions: () => [],
    getCandidateDisposition: () => null,
    getBlockingActAttemptForTarget: () => null,
    getSourceMomentum: () => ({ current: null }),
    listPublicationAttempts: () => [],
    listEngagementItems: (options) => {
      calls.listEngagementItems.push(options);
      return engagementItems;
    },
    getRelationshipProfile: (username) => {
      calls.getRelationshipProfile.push(username);
      return profiles[username] || null;
    },
    listRelationshipEvents: (username, options) => {
      calls.listRelationshipEvents.push({ username, options });
      return events[username] || [];
    },
  };
  return { store, calls };
}

test('readScoutInput counts reply events inside the inclusive 14-day window', () => {
  const cutoff = NOW - 14 * 24 * 60 * MIN;
  const event = (eventType, occurredAt) => ({ eventType, occurredAt });
  const { store } = scoutStoreStub({
    candidates: [cand(98)],
    events: { author98: [
      event('our_reply', cutoff - 1), event('our_reply', cutoff), event('our_reply', NOW),
      event('target_reply', NOW), event('target_reply', NOW + 1), event('our_quote', NOW),
    ] },
  });
  const input = readScoutInput(store, { now: NOW });
  assert.deepEqual(input.watchlistHandles, []);
  assert.equal(input.authorContext.author98.ourReplies14d, 2);
  assert.equal(input.authorContext.author98.theirReplies14d, 1);
});

test('readScoutInput gathers ongoing conversations and author context without mutating store state', () => {
  const own = String(process.env.X_ACCOUNT || 'ham_zax').replace(/^@/, '').toLowerCase();
  const row = (handle, id) => ({
    key: `https://x.com/${handle}/status/${id}`,
    source: 'x',
    url: `https://x.com/${handle}/status/${id}`,
    text: `post ${id}`,
    timestamp: NOW - 30 * MIN,
    niche: { score: 70 },
    metrics: { views: 1000, likes: 10 },
    viral: { tier: 'trending', viewsPerHour: 4000, engagementsPerHour: 100 },
  });
  const candidates = [row('AuthorA', 1), row('authorb', 2), row('authorc', 3), row(own, 4)];
  candidates[2].metrics.authorFollowers = 100;
  const engagementItems = [
    conversation(1),
    conversation(2, { engagementKind: 'initial_reply' }),
    conversation(3, { engagementKind: 'follow_up', source: { url: 'https://x.com/peer3/status/3', text: 'x'.repeat(600) } }),
  ];
  const profiles = {
    authora: {
      username: 'authora',
      relationshipStage: 'responsive',
      scoreExplanation: { reach: { followerCount: 800 } },
      lastTargetResponseAt: NOW - 20 * MIN,
      lastOurInteractionAt: NOW - 200 * MIN,
    },
  };
  const events = { authorc: [{ eventType: 'our_reply', occurredAt: NOW - 2 * 24 * 60 * MIN }] };
  const { store, calls } = scoutStoreStub({ candidates, engagementItems, profiles, events });
  store.getXSignalWatchlist = () => ({ targets: [
    { username: 'AuthorA', enabled: true }, { username: 'authorb', enabled: false },
  ] });
  const before = JSON.stringify({ candidates, engagementItems, profiles, events });

  const input = readScoutInput(store, { now: NOW });

  assert.equal(JSON.stringify({ candidates, engagementItems, profiles, events }), before, 'store data is untouched');
  assert.deepEqual(calls.listEngagementItems, [{ includeExpired: false, limit: 20 }]);
  assert.deepEqual(input.activeConversations.map((item) => item.engagementKind), ['peer_subreply', 'follow_up']);
  assert.equal(input.activeConversations[0].targetUsername, 'peer1');
  assert.equal(input.activeConversations[1].sourceUrl, 'https://x.com/peer3/status/3');
  assert.equal(input.activeConversations[1].sourceText.length, 400);
  assert.notEqual(input.activeConversations[0], engagementItems[0], 'conversations are plain copies');

  assert.deepEqual(Object.keys(input.authorContext), ['authora', 'authorb', 'authorc']);
  assert.deepEqual(input.watchlistHandles, ['authora']);
  assert.deepEqual(calls.getRelationshipProfile, ['authora', 'authorb', 'authorc']);
  assert.deepEqual(calls.listRelationshipEvents.map((call) => call.username), ['authora', 'authorb', 'authorc']);
  assert.deepEqual(calls.listRelationshipEvents[0].options, { limit: 200 });

  assert.equal(input.authorContext.authora.relationshipStage, 'responsive');
  assert.equal(input.authorContext.authora.followerCount, 800);
  assert.equal(input.authorContext.authora.inWatchlist, true);
  assert.equal(input.authorContext.authora.saturationPressure, 0);
  assert.equal(input.authorContext.authora.saturationBand, 'low');
  assert.equal(input.authorContext.authora.lastTargetResponseAt, NOW - 20 * MIN);
  assert.equal(input.authorContext.authora.lastOurInteractionAt, NOW - 200 * MIN);

  assert.deepEqual(input.authorContext.authorb, {
    relationshipStage: 'untracked',
    followerCount: null,
    inWatchlist: false,
    ourReplies14d: 0,
    theirReplies14d: 0,
    saturationPressure: null,
    saturationBand: null,
    lastTargetResponseAt: null,
    lastOurInteractionAt: null,
  });

  assert.equal(input.authorContext.authorc.relationshipStage, 'untracked');
  assert.equal(input.authorContext.authorc.followerCount, 100);
  assert.equal(input.authorContext.authorc.ourReplies14d, 1);
  assert.equal(input.authorContext.authorc.theirReplies14d, 0);
  assert.equal(input.authorContext.authorc.saturationPressure, 22);
  assert.equal(input.authorContext.authorc.saturationBand, 'low');
  assert.equal(input.authorContext.authorc.lastOurInteractionAt, NOW - 2 * 24 * 60 * MIN);

  const cards = buildScoutCards({ ...input, limit: 10 }).cards.filter((card) => card.tier === 'T1');
  assert.deepEqual(cards.map((card) => card.author), ['AuthorA', 'authorb', 'authorc']);
  assert.equal(cards[0].relationshipContext.relationshipStage, 'responsive');
});
