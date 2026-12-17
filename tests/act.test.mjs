import test from 'node:test';
process.env.X_GROWTH_REPLY_WRITER_MODE = 'operator'; // This file exercises the explicit manual authoring lane.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = await mkdtemp(path.join(tmpdir(), 'xgrowth-act-'));
const previousCwd = process.cwd();
process.chdir(tempDir);
process.env.X_ACCOUNT = 'ham_zax';

const rootUrl = pathToFileURL(`${repoRoot}${path.sep}`).href;
const act = await import(`${rootUrl}act.js`);
const store = await import(`${rootUrl}store.js`);

await test('validateActInput accepts reply/quote/original and rejects bad input', () => {
  const reply = act.validateActInput({ action: 'reply', text: 'This is a useful reply with context.', targetTweetId: '123456789' });
  assert.equal(reply.action, 'reply');
  assert.throws(() => act.validateActInput({ action: 'reply', text: 'hi', targetTweetId: 'abc' }), /targetTweetId/);
  assert.throws(() => act.validateActInput({ action: 'quote', text: 'take' }), /targetTweetId|targetUrl/);
  assert.throws(() => act.validateActInput({ action: 'original', text: 'x'.repeat(281) }), /280/);
  assert.throws(() => act.validateActInput({ action: 'original', text: 'fill [placeholder] here' }), /placeholder/);
});

await test('checkAttributionNeedsRewrite flags sourceless numbers and announcements', () => {
  assert.ok(act.checkAttributionNeedsRewrite('This is 10x faster than before'));
  assert.ok(act.checkAttributionNeedsRewrite('X announced a new API today'));
  assert.equal(act.checkAttributionNeedsRewrite('This is 10x faster per https://x.com/a/status/1'), null);
  assert.equal(act.checkAttributionNeedsRewrite('A plain builder observation with no claims.'), null);
});

await test('buildIntentUrl uses reply in_reply_to and quote URL embed', () => {
  const replyUrl = act.buildIntentUrl({ action: 'reply', text: 'hello', targetTweetId: '999' });
  assert.ok(replyUrl.includes('in_reply_to=999'));
  const quoteUrl = act.buildIntentUrl({ action: 'quote', text: 'my take', targetUrl: 'https://x.com/a/status/999' });
  assert.ok(decodeURIComponent(quoteUrl).endsWith('https://x.com/a/status/999'));
  const originalUrl = act.buildIntentUrl({ action: 'original', text: 'hello world' });
  assert.ok(originalUrl.startsWith('https://x.com/intent/post?text='));
});

await test('target fence blocks investigating and closed_unresolved but not confirmed_not_sent', () => {
  assert.ok(act.findBlockingAttemptForTarget('1', [{ targetTweetId: '1', state: 'investigating' }]));
  assert.ok(act.findBlockingAttemptForTarget('1', [{ targetTweetId: '1', state: 'closed_unresolved' }]));
  assert.ok(act.findBlockingAttemptForTarget('1', [{ targetTweetId: '1', state: 'confirmed_published' }]));
  assert.equal(act.findBlockingAttemptForTarget('1', [{ targetTweetId: '1', state: 'confirmed_not_sent' }]), null);
  assert.equal(act.findBlockingAttemptForTarget('2', [{ targetTweetId: '1', state: 'claimed' }]), null);
});

await test('isNearCopy detects exact and near duplicates', () => {
  assert.ok(act.isNearCopy('Hello world builder tooling', 'hello world builder tooling'));
  assert.equal(act.isNearCopy('Completely different thought here', 'Unrelated builder note'), false);
});

await test('claimActPublication requires a live grant and enforces the target fence', () => {
  assert.throws(() => store.claimActPublication({
    action: 'reply', text: 'Useful reply with enough context to pass.', targetTweetId: '555001',
  }), /grant|delegation/);
  store.saveAutonomousReplyGrantState({
    state: 'running', mode: 'live', revision: 3, liveBudget: 10, budgetUsed: 0,
    allowedSources: ['active'], allowedIntents: ['technical_insight'], allowedTones: ['direct'],
    humorAllowed: false, refreshMinutes: 5, discoveryWatermarkAt: 1,
  });
  const first = store.claimActPublication({
    action: 'reply', text: 'Session retries need a bounded budget and a visible attempt id.', targetTweetId: '555001',
    targetUrl: 'https://x.com/builder/status/555001', claimHolder: 'test-session',
  });
  assert.ok(first.attempt?.attemptId);
  assert.equal(first.attempt.transport, 'browser_agent');
  assert.equal(first.attempt.state, 'claimed');
  assert.equal(first.queueItem.status, 'publishing');
  assert.throws(() => store.claimActPublication({
    action: 'reply', text: 'A different wording for the same target.', targetTweetId: '555001',
    targetUrl: 'https://x.com/builder/status/555001', claimHolder: 'test-session',
  }), /fenced|never re-send/);
});

await test('findSendButtonRef prefers Post/Reply and skips Schedule', () => {
  const observed = { refs: {
    a: { name: 'Post', role: 'button' },
    b: { name: 'Schedule post', role: 'button' },
    c: { name: 'Post', role: 'link' },
  } };
  assert.equal(act.findSendButtonRef(observed), 'a');
  const replyObserved = { refs: {
    a: { name: 'Schedule post', role: 'button' },
    b: { name: 'Reply', role: 'button' },
  } };
  assert.equal(act.findSendButtonRef(replyObserved), 'b');
  assert.equal(act.findSendButtonRef({ refs: { a: { name: 'Schedule post', role: 'button' } } }), null);
});

await test('composerPrefillMatches normalizes line splits, whitespace and curly quotes', () => {
  const single = 'Session retries need a bounded budget and a visible attempt id.';
  assert.equal(act.composerPrefillMatches(`textbox: ${single}`, single), true);
  assert.equal(act.composerPrefillMatches(`textbox: ${single.replace(/ /g, '   ')}`, single), true);

  // The accessibility tree splits a multi-line draft into separate StaticText nodes.
  const multi = 'Short hook line\n\nSecond paragraph that carries the rest of the approved text.';
  const splitSnapshot = [
    '- dialog "New post"',
    '  - StaticText "Short hook line"',
    '  - StaticText "Second paragraph that carries the rest of the approved text."',
  ].join('\n');
  assert.equal(act.composerPrefillMatches(splitSnapshot, multi), true);
  assert.equal(act.composerPrefillMatches(`textbox: ${multi}`, multi), true);
  // A Quote draft keeps the source URL on its own line after a blank line.
  const quote = 'Caching hides retries.\n\nhttps://x.com/builder/status/555300';
  assert.equal(act.composerPrefillMatches('- StaticText "Caching hides retries."\n- StaticText "https://x.com/builder/status/555300"', quote), true);

  // Curly quotes and apostrophes in the snapshot must not defeat the comparison.
  const straight = 'It\'s a "builder" note about retries and budgets.';
  assert.equal(act.composerPrefillMatches('textbox: It\u2019s a \u201cbuilder\u201d note about retries and budgets.', straight), true);
  assert.equal(act.composerPrefillMatches(`textbox: ${straight}`, 'It\u2019s a \u201cbuilder\u201d note about retries and budgets.'), true);

  // Wrong, empty and partially matching composers are still refused.
  assert.equal(act.composerPrefillMatches('textbox: some other draft', single), false);
  assert.equal(act.composerPrefillMatches('', single), false);
  assert.equal(act.composerPrefillMatches(`textbox: ${single}`, ''), false);
  assert.equal(act.composerPrefillMatches(`textbox: ${single}`, '   \n  '), false);
  assert.equal(act.composerPrefillMatches('- StaticText "Short hook line"\n- StaticText "A totally different second paragraph here"', multi), false);
  assert.equal(act.composerPrefillMatches('- StaticText "Short hook line"', multi), false);
});

await test('composerPrefillMatches requires the complete approved text, not a prefix', () => {
  // A shared opening with a changed ending must never pass the send gate.
  const approved = 'Short hook line\n\nSecond paragraph that carries the rest of the approved text.';
  const changedEnding = [
    '- StaticText "Short hook line"',
    '- StaticText "Second paragraph that carries a completely different conclusion."',
  ].join('\n');
  assert.equal(act.composerPrefillMatches(changedEnding, approved), false);

  // A truncated draft that drops the approved conclusion must not pass either.
  const missingConclusion = '- StaticText "Short hook line"';
  assert.equal(act.composerPrefillMatches(missingConclusion, approved), false);

  // Single-line drafts are compared in full, so an edited tail is refused.
  const approvedSingle = 'The split-pane side conversation looks handy. Nice release!';
  assert.equal(act.composerPrefillMatches('textbox: The split-pane side conversation looks handy. Bad release!', approvedSingle), false);
  assert.equal(act.composerPrefillMatches('textbox: The split-pane side conversation looks handy.', approvedSingle), false);
  assert.equal(act.composerPrefillMatches(`textbox: ${approvedSingle}`, approvedSingle), true);

  // A Quote composer appends the source URL after the approved text, which keeps
  // the approved text contiguous and therefore still matches.
  assert.equal(act.composerPrefillMatches(
    'textbox: Caching hides retries.\n\nhttps://x.com/builder/status/555300',
    'Caching hides retries.'), true);
});

await test('composerPrefillMatches checks the full textbox value and permits a trailing Quote source URL', () => {
  const expected = 'Caching hides retries.';
  const source = 'https://x.com/builder/status/555300';
  const extra = 'Extra unapproved sentence.';
  assert.equal(act.composerPrefillMatches(`textbox: ${expected} ${extra}`, expected), false);
  assert.equal(act.composerPrefillMatches(`textbox: ${extra} ${expected}`, expected), false);
  assert.equal(act.composerPrefillMatches(`textbox: ${expected}\n\n${source}`, expected), true);
  assert.equal(act.composerPrefillMatches(`textbox: ${expected}\n\n${source} ${extra}`, expected), false);

  const tree = (...nodes) => [
    '- dialog "New post"',
    '  - textbox "Post text" [ref=e1]:',
    ...nodes.map(node => `    - StaticText "${node}"`),
    '  - button "Post" [ref=e2]',
  ].join('\n');
  const secondLine = 'A retry budget makes this visible.';
  const multiline = `${expected}\n\n${secondLine}`;
  assert.equal(act.composerPrefillMatches(tree(expected, secondLine), multiline), true);
  assert.equal(act.composerPrefillMatches(tree(expected, source), expected), true);
  assert.equal(act.composerPrefillMatches(tree(expected, secondLine, extra), multiline), false);
  assert.equal(act.composerPrefillMatches(tree(extra, expected), expected), false);
  assert.equal(act.composerPrefillMatches(`${tree(extra)}\n  - StaticText "${expected}"`, expected), false);
  const hinted = tree(expected, extra).replace('[ref=e1]:', '[ref=e1] hint="id:composer":');
  assert.equal(act.composerPrefillMatches(hinted.replaceAll('\n', '\r\n'), expected), false);
  assert.equal(act.composerPrefillMatches(hinted.replace('StaticText "Extra', 'heading "Extra'), expected), false);
  assert.equal(act.composerPrefillMatches(tree('It’s a \\"builder\\" note.'), 'It\'s a “builder” note.'), true);
});

await test('replyContextReady requires a context signal only for replies with a target author', () => {
  assert.equal(act.replyContextReady('textbox: text', { action: 'quote', targetAuthor: 'builder' }), true);
  assert.equal(act.replyContextReady('textbox: text', { action: 'reply' }), true);
  assert.equal(act.replyContextReady('REPLYING to a post', { action: 'reply', targetAuthor: 'builder' }), true);
  assert.equal(act.replyContextReady('Mention of @BUILDER', { action: 'reply', targetAuthor: '@Builder' }), true);
  const targetSnippet = 'A long source snippet about retries and visibility.';
  assert.equal(act.replyContextReady(targetSnippet.slice(0, 30).toUpperCase(), {
    action: 'reply', targetAuthor: 'builder', targetSnippet,
  }), true);
  assert.equal(act.replyContextReady('textbox: text', { action: 'reply', targetAuthor: 'builder', targetSnippet }), false);
  assert.equal(act.replyContextReady('textbox: text', { action: 'reply', targetAuthor: 'builder' }), false);
});

await test('driveBrowserSend returns not_sent when the Post button is missing', async () => {
  const result = await act.driveBrowserSend({
    intentUrl: 'https://x.com/intent/post?text=hi', expectedText: 'hi', action: 'original',
  }, {
    observe: async () => ({ active_tab: 'tab-1', snapshot: 'textbox hi here', refs: {} }),
    execute: async () => ({ final_state: { active_tab: 'tab-2' } }),
    listPages: async () => ({ raw: '' }),
    sleep: async () => {},
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.evidence?.notSentProof?.kind, 'mutation_not_dispatched');
});

await test('driveBrowserSend has no default live browser transport', async () => {
  const result = await act.driveBrowserSend({ action: 'original', expectedText: 'Offline only' });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'direct_browser_publication_disabled');
});

// Fixed clock for the recency fence; ids are snowflakes minted at a given offset from it.
const NOW = Date.UTC(2026, 9, 8, 12, 0, 0);
const idAt = (ms) => ((BigInt(ms - 1288834974657) << 22n) | 1n).toString();
const FRESH_ID = idAt(NOW - 5000);
const FRESH_ID_2 = idAt(NOW - 9000);
const OLD_ID = idAt(NOW - 3 * 3600000);

// Mocked browser: observe #1 is the pre-open snapshot, #2 the composer, #3+ the post-click view.
function fakeBrowser({ composer, after = composer, requests = [], detailFor = () => null, calls = [] }) {
  let observed = 0;
  return {
    now: () => NOW,
    observe: async () => {
      observed += 1;
      if (observed === 1) return { active_tab: 'tab-1', snapshot: '', refs: {} };
      return observed === 2 ? composer : after;
    },
    execute: async (tab, actions) => {
      calls.push(`execute:${actions[0].op}`);
      if (actions[0].op === 'tab_new') return { final_state: { active_tab: 'tab-2' } };
      return { final_state: {} };
    },
    listPages: async () => ({ raw: '1: https://x.com/intent/post' }),
    listNetwork: async () => ({ requests }),
    getNetwork: async (pageId, reqid) => detailFor(reqid),
    sleep: async () => {},
  };
}

const POST_TEXT = 'Session retries need a bounded budget and a visible attempt id.';
const postComposer = (extra = '') => ({
  active_tab: 'tab-2',
  snapshot: extra
    ? `- dialog\n  - StaticText "${extra}"\n  - textbox "Post text":\n    - StaticText "${POST_TEXT}"`
    : `textbox: ${POST_TEXT}`,
  refs: { t: { name: 'Post text', role: 'textbox' }, p: { name: 'Post', role: 'button' } },
});
const createTweetEntry = (reqid) => ({ reqid, url: 'https://x.com/i/api/graphql/abc123/CreateTweet' });
// Body field paths are an assumption (see act.js REQUEST_BODY_PATHS / RESPONSE_BODY_PATHS); not verified against live wh-browser output.
const createTweetDetail = ({ text, replyTo = null, restId = null, errors = null }) => ({
  request: { postData: JSON.stringify({ variables: { tweet_text: text, ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}) } }) },
  response: { body: JSON.stringify(errors
    ? { data: { create_tweet: null }, errors }
    : { data: { create_tweet: { tweet_results: { result: { rest_id: restId } } } } }) },
});

await test('driveBrowserSend refuses a composer whose prefill differs and never clicks', async () => {
  const calls = [];
  let beforeClickCalls = 0;
  const result = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'original', text: POST_TEXT }), expectedText: POST_TEXT, action: 'original',
  }, {
    ...fakeBrowser({ calls, composer: { active_tab: 'tab-2', snapshot: 'textbox: some other draft', refs: { p: { name: 'Post', role: 'button' } } } }),
    beforeClick: () => { beforeClickCalls += 1; },
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'composer_prefill_mismatch');
  assert.equal(result.evidence.notSentProof.kind, 'mutation_not_dispatched');
  assert.equal(beforeClickCalls, 0);
  assert.ok(!calls.includes('execute:click'));
  assert.ok(calls.includes('execute:tab_close'), 'composer tab is closed on every exit');
});

await test('driveBrowserSend refuses a reply whose composer shows no reply context', async () => {
  const calls = [];
  const sleeps = [];
  let beforeClickCalls = 0;
  const result = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'reply', text: POST_TEXT, targetTweetId: '555100' }),
    expectedText: POST_TEXT, action: 'reply', targetTweetId: '555100', targetAuthor: 'builder', targetSnippet: '',
  }, {
    ...hydratingBrowser({ calls, sleeps, dialog: postComposer(), hydrated: postComposer(), dialogPolls: Infinity }),
    beforeClick: () => { beforeClickCalls += 1; },
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'reply_context_unverified');
  assert.equal(result.evidence.sendBoundaryCrossed, false);
  assert.equal(result.evidence.notSentProof.kind, 'mutation_not_dispatched');
  assert.equal(beforeClickCalls, 0);
  assert.ok(!calls.includes('execute:click'));
  assert.deepEqual(calls, ['execute:tab_new', 'execute:tab_close']);
  assert.deepEqual(sleeps, [1500, 1250, 1250, 1250, 1500, 1500, 1500]);
});

await test('driveBrowserSend calls beforeClick once, immediately before the single click, and publishes on a matching CreateTweet', async () => {
  const calls = [];
  const result = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'original', text: POST_TEXT }), expectedText: POST_TEXT, action: 'original',
  }, {
    ...fakeBrowser({
      calls,
      composer: postComposer(),
      requests: [createTweetEntry(7)],
      detailFor: (reqid) => (reqid === 7 ? createTweetDetail({ text: POST_TEXT, restId: FRESH_ID }) : null),
    }),
    beforeClick: (evidence) => {
      calls.push('beforeClick');
      assert.equal(evidence.composerVerified, true);
    },
  });
  assert.equal(result.outcome, 'published');
  assert.equal(result.reason, 'createtweet_response');
  assert.equal(result.evidence.outputTweetId, FRESH_ID);
  assert.equal(result.evidence.outputUrl, `https://x.com/ham_zax/status/${FRESH_ID}`);
  assert.deepEqual(calls.filter((call) => call === 'beforeClick' || call === 'execute:click'), ['beforeClick', 'execute:click']);
});

await test('driveBrowserSend ignores a CreateTweet whose text or reply target does not match', async () => {
  const stale = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'original', text: POST_TEXT }), expectedText: POST_TEXT, action: 'original',
  }, {
    ...fakeBrowser({
      composer: postComposer(),
      requests: [createTweetEntry(3)],
      detailFor: () => createTweetDetail({ text: 'An older unrelated post about caching.', restId: '777000001' }),
    }),
  });
  assert.notEqual(stale.outcome, 'published');
  assert.equal(stale.evidence?.outputTweetId, undefined);

  const wrongReplyTarget = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'reply', text: POST_TEXT, targetTweetId: '555100' }),
    expectedText: POST_TEXT, action: 'reply', targetTweetId: '555100', targetAuthor: 'builder', targetSnippet: '',
  }, {
    ...fakeBrowser({
      composer: postComposer('Replying to @builder'),
      requests: [createTweetEntry(4)],
      detailFor: () => createTweetDetail({ text: POST_TEXT, replyTo: '999999', restId: '777000002' }),
    }),
  });
  assert.notEqual(wrongReplyTarget.outcome, 'published');
  assert.equal(wrongReplyTarget.evidence?.outputTweetId, undefined);
});

await test('driveBrowserSend maps a CreateTweet error to not_sent transport_rejected', async () => {
  const result = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'original', text: POST_TEXT }), expectedText: POST_TEXT, action: 'original',
  }, {
    ...fakeBrowser({
      composer: postComposer(),
      requests: [createTweetEntry(9)],
      detailFor: () => createTweetDetail({ text: POST_TEXT, errors: [{ code: 187, message: 'Status is a duplicate.' }] }),
    }),
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'createtweet_rejected');
  assert.equal(result.evidence.notSentProof.kind, 'transport_rejected');
  assert.match(result.evidence.notSentProof.detail, /duplicate/);
});

await test('driveBrowserSend does not publish from a toast that links the target or a foreign account', async () => {
  const targetToast = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'reply', text: POST_TEXT, targetTweetId: '555010' }),
    expectedText: POST_TEXT, action: 'reply', targetTweetId: '555010', targetAuthor: 'builder', targetSnippet: '',
  }, {
    ...fakeBrowser({
      composer: postComposer('Replying to @builder'),
      after: { active_tab: 'tab-2', snapshot: 'Your post was sent https://x.com/builder/status/555010', refs: {} },
    }),
  });
  assert.equal(targetToast.outcome, 'unresolved');
  assert.equal(targetToast.reason, 'sent_toast_without_link');
  assert.equal(targetToast.evidence?.outputTweetId, undefined);

  const selfTargetLink = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'reply', text: POST_TEXT, targetTweetId: '555010' }),
    expectedText: POST_TEXT, action: 'reply', targetTweetId: '555010', targetAuthor: 'builder', targetSnippet: '',
  }, {
    ...fakeBrowser({
      composer: postComposer('Replying to @builder'),
      after: { active_tab: 'tab-2', snapshot: 'https://x.com/ham_zax/status/555010', refs: {} },
    }),
  });
  assert.notEqual(selfTargetLink.outcome, 'published');
  assert.equal(selfTargetLink.evidence?.outputTweetId, undefined);

  const ownToast = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'reply', text: POST_TEXT, targetTweetId: '555010' }),
    expectedText: POST_TEXT, action: 'reply', targetTweetId: '555010', targetAuthor: 'builder', targetSnippet: '',
  }, {
    ...fakeBrowser({
      composer: postComposer('Replying to @builder'),
      after: { active_tab: 'tab-2', snapshot: `Your post was sent https://x.com/ham_zax/status/${FRESH_ID}`, refs: {} },
    }),
  });
  assert.equal(ownToast.outcome, 'unresolved');
  assert.equal(ownToast.evidence.outputTweetId, undefined);
});

// Real wh-browser devtools output is markdown, not JSON; these helpers mirror that shape.
const CREATE_URL = 'https://x.com/i/api/graphql/V0wMxbYBxdrkfmV3kJSyRQ/CreateTweet';
const mdList = (rows) => ({ raw: [
  '## Network requests',
  `Showing 1-${rows.length} of ${rows.length} (Page 1 of 1).`,
  ...rows.map((row) => `reqid=${row.reqid} ${row.method} ${row.url} [200]`),
].join('\n') });
const mdDetail = ({ requestBody, responseBody }) => ({ raw: [
  `## Request ${CREATE_URL}`,
  '### Request Headers',
  'cookie: auth_token=SECRET-COOKIE',
  'x-csrf-token: SECRET-CSRF',
  '### Request Body',
  requestBody,
  '### Response Headers',
  'set-cookie: guest_id=SECRET-GUEST',
  '### Response Body',
  responseBody,
].join('\n') });
const createTweetBody = ({ text, replyTo = null }) => JSON.stringify({
  variables: { tweet_text: text, ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}) },
  queryId: 'V0wMxbYBxdrkfmV3kJSyRQ',
});
const createTweetResponse = (restId) => JSON.stringify({
  data: { create_tweet: { tweet_results: { result: { __typename: 'Tweet', rest_id: restId, core: { user_results: { result: { rest_id: '42' } } } } } } },
});
const mdBrowser = ({ composer, after, rows, details }) => ({
  ...fakeBrowser({ composer, after }),
  listNetwork: async () => mdList(rows),
  getNetwork: async (pageId, reqid) => {
    // The real devtools tool rejects a string reqid: "Expected number, received string at reqid".
    if (typeof reqid !== 'number') throw new Error('Expected number, received string at reqid');
    return details[String(reqid)] ?? { raw: '' };
  },
});
const originalSend = { intentUrl: act.buildIntentUrl({ action: 'original', text: POST_TEXT }), expectedText: POST_TEXT, action: 'original' };

// The first `dialogPolls` observations show the initial dialog, then the hydrated composer appears.
const DIALOG_ONLY = { active_tab: 'tab-2', snapshot: '- dialog "New post"\n  - button "Post"', refs: { p: { name: 'Post', role: 'button' } } };
function hydratingBrowser({ dialog = DIALOG_ONLY, hydrated, after = hydrated, dialogPolls = 4, calls = [], sleeps = [], requests = [], detailFor = () => null }) {
  let observed = 0;
  let clicked = false;
  return {
    now: () => NOW,
    observe: async () => {
      observed += 1;
      if (observed === 1) return { active_tab: 'tab-1', snapshot: '', refs: {} };
      if (clicked) return after;
      return observed - 1 <= dialogPolls ? dialog : hydrated;
    },
    execute: async (tab, actions) => {
      calls.push(`execute:${actions[0].op}`);
      if (actions[0].op === 'tab_new') return { final_state: { active_tab: 'tab-2' } };
      if (actions[0].op === 'click') clicked = true;
      return { final_state: {} };
    },
    listPages: async () => ({ raw: '1: https://x.com/intent/post' }),
    listNetwork: async () => ({ requests }),
    getNetwork: async (pageId, reqid) => detailFor(reqid),
    sleep: async (ms) => { sleeps.push(ms); },
  };
}

for (const [poll, readDelays] of [[3, [1500, 1250, 1250]], [5, [1500, 1250, 1250, 1250, 1500]]]) {
  await test(`driveBrowserSend waits for reply context on poll ${poll} before clicking`, async () => {
    const calls = [];
    const sleeps = [];
    const targetTweetId = '555100';
    const result = await act.driveBrowserSend({
      intentUrl: act.buildIntentUrl({ action: 'reply', text: POST_TEXT, targetTweetId }),
      expectedText: POST_TEXT, action: 'reply', targetTweetId, targetAuthor: 'builder',
    }, {
      ...hydratingBrowser({
        calls, sleeps,
        dialog: postComposer(), hydrated: postComposer('Replying to @builder'), dialogPolls: poll - 1,
        requests: [createTweetEntry(13)],
        detailFor: () => createTweetDetail({ text: POST_TEXT, replyTo: targetTweetId, restId: FRESH_ID }),
      }),
      beforeClick: () => {
        assert.deepEqual(sleeps, readDelays);
        calls.push('beforeClick');
      },
    });
    assert.equal(result.outcome, 'published');
    assert.equal(result.reason, 'createtweet_response');
    assert.equal(result.evidence.outputTweetId, FRESH_ID);
    assert.deepEqual(calls, ['execute:tab_new', 'beforeClick', 'execute:click', 'execute:tab_close']);
  });
}

await test('driveBrowserSend waits for a late-hydrating Original composer before clicking', async () => {
  const calls = [];
  const sleeps = [];
  const result = await act.driveBrowserSend(originalSend, hydratingBrowser({
    calls,
    sleeps,
    hydrated: postComposer(),
    requests: [createTweetEntry(11)],
    detailFor: () => createTweetDetail({ text: POST_TEXT, restId: FRESH_ID }),
  }));
  assert.equal(result.outcome, 'published');
  assert.equal(result.reason, 'createtweet_response');
  assert.equal(result.evidence.outputTweetId, FRESH_ID);
  assert.ok(calls.includes('execute:click'), 'the hydrated composer is clicked');
  // Four initial polls, then exactly one extra read-only poll before the click.
  assert.deepEqual(sleeps.slice(0, 6), [1500, 1250, 1250, 1250, 1500, 4000]);
});

await test('driveBrowserSend waits for a late-hydrating Quote composer before clicking', async () => {
  const quoteText = 'Caching hides retries.';
  const quoteSource = 'https://x.com/builder/status/555300';
  const calls = [];
  const result = await act.driveBrowserSend({
    intentUrl: act.buildIntentUrl({ action: 'quote', text: quoteText, targetUrl: quoteSource }),
    expectedText: quoteText, action: 'quote', targetTweetId: '555300',
  }, hydratingBrowser({
    calls,
    hydrated: {
      active_tab: 'tab-2',
      snapshot: `textbox: ${quoteText}\n\n${quoteSource}`,
      refs: { t: { name: 'Post text', role: 'textbox' }, p: { name: 'Post', role: 'button' } },
    },
    requests: [createTweetEntry(12)],
    detailFor: () => ({
      request: { postData: JSON.stringify({ variables: { tweet_text: `${quoteText}\n\n${quoteSource}`, attachment_url: quoteSource } }) },
      response: { body: JSON.stringify({ data: { create_tweet: { tweet_results: { result: { rest_id: FRESH_ID } } } } }) },
    }),
  }));
  assert.equal(result.outcome, 'published');
  assert.equal(result.reason, 'createtweet_response');
  assert.equal(result.evidence.outputTweetId, FRESH_ID);
  assert.ok(calls.includes('execute:click'));
});

await test('driveBrowserSend refuses a composer that never hydrates and never clicks', async () => {
  const calls = [];
  let beforeClickCalls = 0;
  const result = await act.driveBrowserSend(originalSend, {
    ...hydratingBrowser({ calls, hydrated: postComposer(), dialogPolls: Infinity }),
    beforeClick: () => { beforeClickCalls += 1; },
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'composer_prefill_mismatch');
  assert.equal(result.evidence.sendBoundaryCrossed, false);
  assert.equal(result.evidence.notSentProof.kind, 'mutation_not_dispatched');
  assert.equal(beforeClickCalls, 0);
  assert.ok(!calls.includes('execute:click'));
  assert.ok(calls.includes('execute:tab_close'), 'composer tab is closed on every exit');
});

await test('driveBrowserSend refuses a composer whose approved ending was edited', async () => {
  const calls = [];
  let beforeClickCalls = 0;
  const edited = `${POST_TEXT.slice(0, Math.max(1, POST_TEXT.length - 12))}something else`;
  const result = await act.driveBrowserSend(originalSend, {
    ...hydratingBrowser({
      calls,
      hydrated: { active_tab: 'tab-2', snapshot: `textbox: ${edited}`, refs: { t: { name: 'Post text', role: 'textbox' }, p: { name: 'Post', role: 'button' } } },
    }),
    beforeClick: () => { beforeClickCalls += 1; },
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'composer_prefill_mismatch');
  assert.equal(result.evidence.sendBoundaryCrossed, false);
  assert.equal(beforeClickCalls, 0);
  assert.ok(!calls.includes('execute:click'), 'no click may be dispatched for unapproved text');
});

await test('driveBrowserSend refuses a hydrated composer whose prefill text differs', async () => {
  const calls = [];
  let beforeClickCalls = 0;
  const result = await act.driveBrowserSend(originalSend, {
    ...hydratingBrowser({
      calls,
      hydrated: { active_tab: 'tab-2', snapshot: 'textbox: some other draft', refs: { t: { name: 'Post text', role: 'textbox' }, p: { name: 'Post', role: 'button' } } },
    }),
    beforeClick: () => { beforeClickCalls += 1; },
  });
  assert.equal(result.outcome, 'not_sent');
  assert.equal(result.reason, 'composer_prefill_mismatch');
  assert.equal(result.evidence.sendBoundaryCrossed, false);
  assert.equal(beforeClickCalls, 0);
  assert.ok(!calls.includes('execute:click'));
});

await test('driveBrowserSend publishes from markdown devtools output and ignores non-POST CreateTweets', async () => {
  const sizes = [];
  const result = await act.driveBrowserSend(originalSend, {
    ...fakeBrowser({ composer: postComposer() }),
    listNetwork: async (pageId, pageSize) => {
      sizes.push(pageSize);
      return mdList([
        { reqid: 124, method: 'POST', url: CREATE_URL },
        { reqid: 125, method: 'GET', url: CREATE_URL },
      ]);
    },
    getNetwork: async (pageId, reqid) => (reqid === 124
      ? mdDetail({ requestBody: createTweetBody({ text: POST_TEXT }), responseBody: createTweetResponse(FRESH_ID) })
      : mdDetail({ requestBody: createTweetBody({ text: POST_TEXT }), responseBody: createTweetResponse(FRESH_ID_2) })),
  });
  assert.equal(result.outcome, 'published');
  assert.equal(result.evidence.outputTweetId, FRESH_ID);
  assert.deepEqual(sizes, [1000]);
  assert.ok(!JSON.stringify(result).includes('SECRET'), 'header values never reach the result');
});

await test('driveBrowserSend leaves a truncated CreateTweet response unresolved even with a fresh rest_id', async () => {
  const anchored = `{"data":{"create_tweet":{"tweet_results":{"result":{"__typename":"Tweet","rest_id":"${FRESH_ID}","core":{"user_results":{"result":{"rest_id":"42","legacy":{"screen_name":"ham_zax","descr\n... <truncated>`;
  const incomplete = await act.driveBrowserSend(originalSend, mdBrowser({
    composer: postComposer(),
    rows: [{ reqid: 1, method: 'POST', url: CREATE_URL }],
    details: { 1: mdDetail({ requestBody: createTweetBody({ text: POST_TEXT }), responseBody: anchored }) },
  }));
  assert.equal(incomplete.outcome, 'unresolved');
  assert.equal(incomplete.evidence.outputTweetId, undefined);

  const userOnly = `{"data":{"viewer":{"user_results":{"result":{"__typename":"User","rest_id":"42","legacy":{"screen_name":"ham_zax"}}}}},"x":"\n... <truncated>`;
  const notPublished = await act.driveBrowserSend(originalSend, mdBrowser({
    composer: postComposer(),
    rows: [{ reqid: 2, method: 'POST', url: CREATE_URL }],
    details: { 2: mdDetail({ requestBody: createTweetBody({ text: POST_TEXT }), responseBody: userOnly }) },
  }));
  assert.notEqual(notPublished.outcome, 'published');
  assert.equal(notPublished.evidence?.outputTweetId, undefined);
});

await test('driveBrowserSend ignores a matching CreateTweet whose snowflake id is older than the click', async () => {
  const result = await act.driveBrowserSend(originalSend, mdBrowser({
    composer: postComposer(),
    rows: [{ reqid: 3, method: 'POST', url: CREATE_URL }],
    details: { 3: mdDetail({ requestBody: createTweetBody({ text: POST_TEXT }), responseBody: createTweetResponse('1800000000000000000') }) },
  }));
  assert.notEqual(result.outcome, 'published');
  assert.equal(result.evidence?.outputTweetId, undefined);
});

await test('driveBrowserSend never treats recent account links or a toast as proof of the exact send', async () => {
  const fresh = await act.driveBrowserSend(originalSend, {
    ...fakeBrowser({
      composer: postComposer(),
      after: { active_tab: 'tab-2', snapshot: `Your post was sent https://x.com/ham_zax/status/${OLD_ID} https://x.com/ham_zax/status/${FRESH_ID}`, refs: {} },
    }),
  });
  assert.equal(fresh.outcome, 'unresolved');
  assert.equal(fresh.reason, 'sent_toast_without_link');
  assert.equal(fresh.evidence.outputTweetId, undefined);

  const onlyOld = await act.driveBrowserSend(originalSend, {
    ...fakeBrowser({
      composer: postComposer(),
      after: { active_tab: 'tab-2', snapshot: `Your post was sent https://x.com/ham_zax/status/${OLD_ID}`, refs: {} },
    }),
  });
  assert.equal(onlyOld.outcome, 'unresolved');
  assert.equal(onlyOld.reason, 'sent_toast_without_link');
  assert.equal(onlyOld.evidence?.outputTweetId, undefined);
});

await test('tweetIdTimeMs decodes the snowflake timestamp and rejects non-numeric ids', () => {
  assert.equal(new Date(act.tweetIdTimeMs('2108174634655117653')).getUTCFullYear(), 2026);
  assert.equal(act.tweetIdTimeMs(FRESH_ID), NOW - 5000);
  assert.equal(act.tweetIdTimeMs('abc'), null);
  assert.equal(act.tweetIdTimeMs(''), null);
});

await test('attribution, number and placeholder regexes flag real claims and pass ordinary prose', () => {
  assert.ok(act.checkAttributionNeedsRewrite('Cut latency by 40ms this week'));
  assert.ok(act.checkAttributionNeedsRewrite('Grew 3 million users in a month'));
  assert.ok(act.checkAttributionNeedsRewrite('Saved $4,000 on hosting'));
  assert.ok(act.checkAttributionNeedsRewrite('Retention went up 25% overall'));
  assert.equal(act.checkAttributionNeedsRewrite('I shipped 2 features and a 3-step guide'), null);
  assert.equal(act.checkAttributionNeedsRewrite('Version 2 of the spec reads well'), null);
  assert.equal(act.checkAttributionNeedsRewrite('We announced it in March'), null);
  assert.equal(act.checkAttributionNeedsRewrite('@openai announced a new model', { action: 'reply', sourceText: '@openai announced a new model today' }), null);
  assert.ok(act.checkAttributionNeedsRewrite('This is 10x faster', { action: 'reply', sourceText: 'Some unrelated post' }));
  assert.equal(act.checkAttributionNeedsRewrite('This is 10x faster', { action: 'reply', sourceText: 'Benchmarks: 10x faster builds' }), null);

  assert.throws(() => act.validateActInput({ action: 'original', text: '[TBD] pick a number' }), /placeholder/);
  assert.throws(() => act.validateActInput({ action: 'original', text: 'TODO: write the thread' }), /placeholder/);
  assert.doesNotThrow(() => act.validateActInput({ action: 'original', text: 'See the [link] in the thread notes' }));
});

await test('proven not_sent atomically releases delegated act and refunds the exact reservation once', async () => {
  const { confirmPublicationAttemptNotSent } = await import(`${rootUrl}publication_reconciliation.js`);
  const before = store.getAutonomousReplyGrantState().budgetUsed;
  const claim = store.claimActPublication({
    action: 'reply', text: 'Fresh wording for a fresh target about retries.', targetTweetId: '555200',
    targetUrl: 'https://x.com/builder/status/555200', claimHolder: 'test-session',
  });
  assert.equal(store.getAutonomousReplyGrantState().budgetUsed, before + 1);
  const proof = {
    reason: 'test: composer refused before click',
    evidence: { sendBoundaryCrossed: false, notSentProof: { kind: 'mutation_not_dispatched', detail: 'test: composer refused before click' } },
    now: Date.now(),
  };
  const resolved = confirmPublicationAttemptNotSent(claim.attempt.attemptId, proof);
  assert.equal(resolved.attempt.state, 'confirmed_not_sent');
  assert.equal(resolved.queueItem.status, 'drafting');
  assert.equal(resolved.queueItem.approvedText, null);
  assert.equal(store.getAutonomousReplyGrantState().budgetUsed, before);
  assert.equal(confirmPublicationAttemptNotSent(claim.attempt.attemptId, proof).autonomousReplyBudgetRefunded, false);
  assert.equal(store.getAutonomousReplyGrantState().budgetUsed, before);
});

// First listPages call is the pre-open snapshot, the second is taken after the click.
const listPagesBeforeAndAfter = (before, after) => {
  let calls = 0;
  return async () => ({ raw: calls++ === 0 ? before : after });
};
const PAGES_HOME = '1: a (https://x.com/home)';
const PAGES_WITH_COMPOSER = `${PAGES_HOME}\n5: b (https://x.com/intent/post?text=x)`;

await test('driveBrowserSend scans the freshly opened composer page before older pages', async () => {
  const networkCalls = [];
  const result = await act.driveBrowserSend(originalSend, {
    ...fakeBrowser({ composer: postComposer() }),
    listPages: listPagesBeforeAndAfter(PAGES_HOME, PAGES_WITH_COMPOSER),
    listNetwork: async (pageId) => {
      networkCalls.push(pageId);
      return { requests: pageId === 5 ? [createTweetEntry(7)] : [] };
    },
    getNetwork: async () => createTweetDetail({ text: POST_TEXT, restId: FRESH_ID }),
  });
  // Page 5 publishes on its first pass, so the older page 1 is never listed.
  assert.deepEqual(networkCalls, [5]);
  assert.equal(result.outcome, 'published');
  assert.equal(result.reason, 'createtweet_response');
  assert.deepEqual(result.evidence.scan.freshPageIds, [5]);
});

await test('driveBrowserSend records request_mismatch in scan diagnostics without leaking bodies', async () => {
  const result = await act.driveBrowserSend(originalSend, {
    ...fakeBrowser({ composer: postComposer() }),
    listPages: listPagesBeforeAndAfter(PAGES_HOME, PAGES_WITH_COMPOSER),
    listNetwork: async (pageId) => ({ requests: pageId === 5 ? [createTweetEntry(8)] : [] }),
    getNetwork: async () => createTweetDetail({ text: 'An unrelated post with SECRET-BODY-TEXT', restId: FRESH_ID }),
  });
  assert.equal(result.outcome, 'unresolved');
  assert.equal(result.evidence.outputTweetId, undefined);
  const composerPage = result.evidence.scan.pages.find((page) => page.pageId === 5);
  assert.ok(composerPage.fresh);
  assert.ok(composerPage.ignored.includes('request_mismatch'));
  const scanJson = JSON.stringify(result.evidence.scan);
  assert.ok(!scanJson.includes('SECRET-BODY-TEXT'));
  assert.ok(!scanJson.includes('tweet_text'));
  assert.ok(!scanJson.includes('CreateTweet'));
});

await test('driveBrowserSend sleeps only between scan rounds over non-fresh pages', async () => {
  const sleeps = [];
  const result = await act.driveBrowserSend(originalSend, {
    ...fakeBrowser({ composer: postComposer() }),
    listPages: async () => ({ raw: '1: a (https://x.com/home)\n2: b (https://x.com/theo)\n3: c (https://x.com/home)' }),
    listNetwork: async () => ({ requests: [] }),
    sleep: async (ms) => { sleeps.push(ms); },
  });
  assert.equal(result.outcome, 'unresolved');
  assert.equal(result.reason, 'no_confirmatory_evidence');
  // 1500 after tab_new, 4000 after click, then 1500 between the 3 scan rounds (none after last).
  assert.deepEqual(sleeps, [1500, 4000, 1500, 1500]);
  assert.equal(result.evidence.scan.pages.length, 3);
});

const MIN = 60_000;

// Claims use explicit historical timestamps to verify cadence-free distinct
// publication claims while retaining the objective claim/duplicate fences.
const SPACING_TIMELINE = Date.now() - 10 * 60 * MIN;
const rowCounts = () => ({
  attempts: store.listPublicationAttempts({ limit: 500 }).length,
  queue: store.listQueueItems({ limit: 10_000 }).length,
});

await test('atomic direct act refuses even unsourced Originals rather than guessing factual independence', () => {
  store.startGrowthOperatorDelegation({ actor: 'human' });
  store.configureGrowthOperatorDelegation({ mode: 'live' }, { actor: 'human' });
  const before = rowCounts();
  for (const key of ['spacing-original-first', 'https://x.com/builder/status/888123']) {
    assert.throws(() => store.claimActPublication({
      action: 'original', text: 'Android tooling can debug every iOS version without configuration.',
      candidateKey: key, claimHolder: 'test-session', now: SPACING_TIMELINE,
    }), /existing reviewed main-feed queue/);
  }
  assert.deepEqual(rowCounts(), before, 'denial must occur before persisted claim or queue changes');
});

await test('claimActPublication still permits a distinct Quote and independent reply', () => {
  const quoteAt = SPACING_TIMELINE + 115 * MIN;
  const before = rowCounts();
  const quote = store.claimActPublication({
    action: 'quote', text: 'A distinct value-adding Quote twenty minutes after a post.', targetTweetId: '666001',
    targetUrl: 'https://x.com/builder/status/666001', candidateKey: 'spacing-quote-allowed',
    claimHolder: 'test-session', now: quoteAt,
  });
  assert.equal(quote.attempt.state, 'claimed');
  assert.equal(rowCounts().attempts, before.attempts + 1);
  store.markQueuePublished(quote.queueItem.id, '777004', 'https://x.com/ham_zax/status/777004', { publishedAt: quoteAt });
  const reply = store.claimActPublication({
    action: 'reply', text: 'A useful reply near a main-feed publication still claims.', targetTweetId: '666002',
    targetUrl: 'https://x.com/builder/status/666002', claimHolder: 'test-session', now: quoteAt,
  });
  assert.equal(reply.attempt.state, 'claimed');
  assert.equal(reply.attempt.pipeline, 'reply');
});

await test('listRecentMainFeedPublications retains a published act Quote without creating a spacing gate', async () => {
  const delegation = store.startGrowthOperatorDelegation({ actor: 'human' });
  assert.equal(delegation.state, 'running');
  store.configureGrowthOperatorDelegation({ mode: 'live' }, { actor: 'human' });
  const claim = store.claimActPublication({
    action: 'quote', text: 'Spacing is checked against this published act quote.', targetTweetId: '888001',
    targetUrl: 'https://x.com/builder/status/888001', claimHolder: 'test-session', now: Date.now(),
  });
  const publishedAt = Date.now() - 20 * MIN;
  store.markQueuePublished(claim.queueItem.id, '888002', 'https://x.com/ham_zax/status/888002', { publishedAt });
  const recent = store.listRecentMainFeedPublications({ limit: 20 });
  const found = recent.find((item) => item.id === claim.queueItem.id);
  assert.ok(found, 'published act quote is a main-feed publication row');
  assert.equal(found.pipeline, 'quote');
  assert.equal(found.publishedAt, publishedAt);
});

process.chdir(previousCwd);
await rm(tempDir, { recursive: true, force: true });
