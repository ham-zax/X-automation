import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test, { after } from 'node:test';

const scratch = await mkdtemp(path.join(tmpdir(), 'xgrowth-publication-safety-'));
const cwd = process.cwd();
process.chdir(scratch);
after(async () => { process.chdir(cwd); await rm(scratch, { recursive: true, force: true }); });

// The API entry points below run without a listener. Never permit a real HTTP request.
globalThis.fetch = async () => { throw new Error('Offline fixture: outbound requests are disabled.'); };
const owner = { username: 'offline_owner', id: '1000001' };
const credentials = { accessToken: 'offline-fixture-token' };
Object.assign(process.env, {
  AUTO_POST: 'true',
  X_ACCOUNT: owner.username,
  X_ACCOUNT_ID: owner.id,
  X_API_ACCESS_TOKEN: credentials.accessToken,
  X_GROWTH_REPLY_WRITER_MODE: 'operator',
  WEB_AUTH_USER: 'owner',
  WEB_AUTH_PASSWORD: 'offline-fixture-password',
});

const store = await import('../store.js');
const pipeline = await import('../pipeline.js');
const web = await import('../web_api.js');
const automation = await import('../automation.js');
const reconciliation = await import('../publication_reconciliation.js');
const { authorizeMainFeedContent } = await import('../x_browser_publish.js');
const { getXApiNotSentProof, publishMainFeedApi } = await import('../x_api_publish.js');

const sourceText = 'Qwen inference deployment latency reliability tradeoff for developers';
const behavior = {
  decision: 'ACT', primaryPurpose: 'technical_value', socialMode: 'explainer', informationDepth: 'compact_reason',
  affectStrategy: 'neutral', affectProvenance: 'none', reasonToExist: 'Name the audited revision boundary that changes the decision.',
};
const originalText = 'The install receipt should pin the audited revision, so the agent cannot execute a newer build.';
const replyText = 'The install receipt should pin the audited revision before the agent runs it.';

function addSource(id) {
  const key = `https://x.com/builder/status/${id}`;
  store.upsertCandidates([{
    key, source: 'x', author: 'builder', username: 'builder', title: '@builder',
    text: sourceText, url: key, timestamp: Date.now(),
    metrics: { views: 12000, likes: 180, retweets: 24, replies: 9 },
  }]);
  return key;
}

function reviewDraft(id, route, body) {
  const key = addSource(id);
  if (pipeline.inspectGrowthOpportunity(key).recommendation?.pipeline === 'ignore') {
    pipeline.setRoutingDecision(key, { decision: 'use_anyway', reason: 'Disposable approval fixture', actor: 'human' });
  }
  pipeline.routeCandidate(key, route, { actor: 'human', routeContext: { behavior, reasonToExist: behavior.reasonToExist } });
  const draft = store.getDraftByCandidate(key);
  store.saveDraft({ ...draft, body, status: 'draft' });
  if (route !== 'reply') {
    store.recordWritingStrategySelection({
      queueItemId: store.getQueueItemByCandidate(key).id, draftId: draft.id, mode: 'off', selectionSource: 'manual', selectedBy: 'human',
    });
  }
  pipeline.requestQueueReview(key);
  return { key, draftId: draft.id };
}

async function api(route, payload) {
  const request = Readable.from(payload === undefined ? [] : [JSON.stringify(payload)]);
  request.method = payload === undefined ? 'GET' : 'POST';
  request.headers = {
    'content-type': 'application/json',
    authorization: `Basic ${Buffer.from('owner:offline-fixture-password').toString('base64')}`,
  };
  let status;
  let body;
  await web.handleApi(request, {
    setHeader() {},
    writeHead(value) { status = value; },
    end(value) { body = JSON.parse(value); },
  }, new URL(route, 'http://localhost'));
  return { status, ...body };
}

test('approval exposes actual background configuration during review and declines stale or missing versions', async () => {
  const { key, draftId } = reviewDraft(700041, 'original', originalText);
  const first = (await api(`/api/drafts/${draftId}`)).data;
  assert.equal(first.flags.canApprove, true);
  assert.equal(first.schedule, null);
  assert.equal(first.backgroundPublication, 'configured');
  assert.match(first.reviewRevision, /^[0-9a-f]{64}$/);
  const draft = store.getDraft(draftId);
  store.saveDraft({ ...draft, body: `${originalText} Check the receipt before the next run.` });
  pipeline.requestQueueReview(key);
  const latest = (await api(`/api/drafts/${draftId}`)).data;
  assert.notEqual(latest.reviewRevision, first.reviewRevision);
  assert.equal(latest.flags.canApprove, true);
  for (const payload of [{ key }, { key, reviewRevision: first.reviewRevision }]) {
    const denied = await api('/api/queue/approve', payload);
    assert.equal(denied.status, 409, denied.message);
    assert.equal(denied.code, 'APPROVAL_CONFLICT');
    assert.equal(store.getQueueItemByCandidate(key).status, 'needs_review');
  }
  const approved = await api('/api/queue/approve', { key, reviewRevision: latest.reviewRevision });
  assert.equal(approved.status, 200, approved.message);
  const row = store.getQueueItemByCandidate(key);
  assert.equal(row.approvalSnapshot.material.content.body, latest.draft.body);
  store.saveQueueItem({ ...row, scheduledAt: Date.now() - 60_000, scheduleSource: 'human' });
});

test('human reply approval binds the exact target as well as the reviewed text', async () => {
  const { key } = reviewDraft(700042, 'reply', replyText);
  const conversation = `/api/conversations/${encodeURIComponent(key)}`;
  const page = await api(conversation);
  assert.equal(page.data.flags.canApproveReply, true);
  const denied = await api(`${conversation}/approve`, {});
  assert.equal(denied.status, 409);
  const approved = await api(`${conversation}/approve`, { reviewRevision: page.data.editor.reviewRevision });
  assert.equal(approved.status, 200, approved.message);
  const row = store.getQueueItemByCandidate(key);
  assert.equal(row.approvalSnapshot.material.content.targetTweetId, '700042');
  assert.equal(row.approvalSnapshot.material.content.body, replyText);
  store.saveQueueItem({ ...row, targetTweetId: '700043' });
  assert.equal(store.claimApprovedEngagementReplyForPublication(row.id), null);
});

test('delegated reply budget is shared at claim and a stopped or revised grant cannot start a reserved send', () => {
  const a = addSource(800041);
  const b = addSource(800042);
  const engagementItem = store.ensureEngagementItem({
    candidateKey: b, targetTweetId: '800042', targetUsername: 'builder', status: 'drafting',
  });
  const decision = store.recordAutonomousReplyDecision({
    queueItemId: engagementItem.id, candidateKey: b, targetTweetId: '800042', targetUsername: 'builder',
    sourceClass: 'normal', mode: 'live', grantRevision: 11, decision: 'eligible_live', exactReply: replyText,
  });
  const grant = { state: 'running', mode: 'live', revision: 11, liveBudget: 1, budgetUsed: 0 };
  store.saveAutonomousReplyGrantState(grant);
  const { attempt } = store.claimActPublication({
    action: 'reply', candidateKey: a, targetUrl: a, targetTweetId: '800041', text: replyText,
  });
  assert.equal(store.getAutonomousReplyGrantState().budgetUsed, 1);
  assert.equal(attempt.authoritySnapshot.replyBudgetReserved, true);
  assert.throws(() => store.claimAutonomousReplyDecision(decision.id, { grantRevision: 11 }), /live budget/);
  assert.equal(store.getAutonomousReplyDecision(decision.id).decision, 'eligible_live');
  store.saveAutonomousReplyGrantState({ ...grant, state: 'paused', revision: 12, budgetUsed: 1 });
  assert.throws(() => store.markPublicationAttemptSendStarted(attempt.attemptId), /grant is not current/);
  assert.equal(store.getPublicationAttempt(attempt.attemptId).state, 'claimed');
  assert.equal(store.getAutonomousReplyGrantState().budgetUsed, 1);
});

function apiResponse(body, status = 200) { return Response.json(body, { status }); }

test('official API mutation first verifies the same OAuth token and records typed proof only for an explicit rejection', async () => {
  const row = store.getQueueItemByCandidate('https://x.com/builder/status/700041');
  const calls = [];
  let accountID = '1000002';
  const apiFetch = async (url, request) => {
    calls.push(request.method);
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, `Bearer ${credentials.accessToken}`);
    if (request.method === 'GET') {
      assert.equal(url, 'https://api.x.com/2/users/me');
      assert.equal(store.getQueueItem(row.id).status, 'approved');
      return apiResponse({ data: { ...owner, id: accountID } });
    }
    assert.equal(url, 'https://api.x.com/2/tweets');
    assert.equal(store.getLatestPublicationAttemptForQueueItem(row.id).state, 'send_started');
    assert.equal(store.getLatestPublicationAttemptForQueueItem(row.id).preSendEvidence.accountId, owner.id);
    return apiResponse({ type: 'about:blank', title: 'Forbidden' }, 403);
  };
  const denied = await automation.processMainFeedQueue({ apiFetch });
  assert.equal(denied.action, 'transport-blocked', JSON.stringify(denied).slice(0, 1500));
  assert.deepEqual(calls, ['GET']);
  assert.equal(store.getLatestPublicationAttemptForQueueItem(row.id), null);
  accountID = owner.id;
  const rejected = await automation.processMainFeedQueue({ apiFetch });
  assert.deepEqual(calls, ['GET', 'GET', 'POST']);
  assert.equal(rejected.action, 'not-sent', rejected.error);
  assert.equal(rejected.attempt.state, 'confirmed_not_sent');
  assert.equal(rejected.attempt.reconciliationEvidence.notSentProof.kind, 'transport_rejected');
  assert.equal(rejected.queueItem.status, 'approved');
});

test('ambiguous official responses are non-retryable and appear in the Posts unresolved section', async () => {
  const result = await automation.processMainFeedQueue({
    apiFetch: async (_, request) => request.method === 'GET'
      ? apiResponse({ data: owner })
      : apiResponse({ type: 'about:blank', title: 'Upstream timeout' }, 504),
  });
  assert.equal(result.action, 'posted-recording-incomplete', result.error);
  assert.equal(result.attempt.state, 'closed_unresolved');
  assert.equal(result.attempt.reconciliationEvidence.outcomeKnown, false);
  assert.equal(store.getDuplicateFencedPublicationAttempt(result.attempt.actionFingerprint)?.attemptId, result.attempt.attemptId);
  assert.throws(() => reconciliation.confirmPublicationAttemptNotSent(result.attempt.attemptId, {
    reason: 'Incomplete response cannot establish nonpublication.', evidence: { sendBoundaryCrossed: false },
  }), /notSentProof/);
  const queue = await api('/api/create');
  assert.equal(queue.status, 200, queue.message);
  assert.equal(queue.data.sections.find(section => section.id === 'unresolved').items[0].id, result.queueItem.id);
  const retry = await automation.processMainFeedQueue({ apiFetch: async () => { throw new Error('Must not contact transport.'); } });
  assert.equal(retry.action, 'no-main-feed');
});

test('a rejection after the first thread part carries partial evidence, never not-sent proof', async () => {
  const key = addSource(810001);
  const threadParts = ['First part with the reviewed revision.', 'Second part, explicitly a separate approved unit.'];
  const q = store.ensureQueueItem(key, { lane: 'main', pipeline: 'thread', status: 'drafting' });
  const draft = store.saveDraft({
    candidateKey: key, body: threadParts[0], threadParts, status: 'ready',
    editor: { pipeline: 'thread' }, gates: { passed: true, checks: { understandable: true } },
  });
  store.saveQueueItem({ id: q.id, status: 'approved', humanApprovedAt: Date.now(), draftId: draft.id });
  store.captureQueueApproval(key);
  const item = store.getMainFeedScheduleItem(key);
  let dispatches = 0;
  let part = 0;
  await assert.rejects(publishMainFeedApi(item, credentials, {
    contentGate: authorizeMainFeedContent(item),
    beforeDispatch: () => { dispatches++; return true; },
    fetchImpl: async (_, request) => {
      if (request.method === 'GET') return apiResponse({ data: owner });
      part++;
      return part === 1
        ? apiResponse({ data: { id: '3000001' } }, 201)
        : apiResponse({ type: 'about:blank', title: 'Forbidden' }, 403);
    },
  }), (error) => {
    assert.equal(error.code, 'TRANSPORT_PARTIAL_PUBLICATION');
    assert.deepEqual(error.threadTweetIds, ['3000001']);
    assert.equal(getXApiNotSentProof(error), null);
    return true;
  });
  assert.equal(dispatches, 1);
  assert.equal(part, 2);
});

test('recovery projects a confirmed repost as a repost without transport or a separate output post', async () => {
  const key = addSource(820001);
  const queueItem = store.ensureQueueItem(key, { lane: 'main', pipeline: 'repost', status: 'drafting' });
  store.saveQueueItem({ id: queueItem.id, status: 'approved', humanApprovedAt: Date.now() });
  store.captureQueueApproval(key);
  const { attempt } = store.claimQueueItemForPublication(queueItem.id, { transport: 'manual', claimHolder: 'offline-fixture' });
  store.markPublicationAttemptSendStarted(attempt.attemptId);
  reconciliation.confirmPublicationAttemptPublished(attempt.attemptId, {
    evidence: { recorded: true, fixture: 'locally recorded completed repost' },
  });

  const result = await automation.reconcilePendingBrowserPublications({
    authToken: null,
    finder: async () => { throw new Error('Replaying a confirmed action cannot use a live transport.'); },
  });
  assert.equal(result.repaired.find(entry => entry.attemptId === attempt.attemptId)?.action, 'repost');
  assert.equal(store.getQueueItem(queueItem.id).status, 'published');
  assert.deepEqual(store.listCandidateActions(key).map(action => action.action), ['repost']);
});

test('Posts remains available with a historical published thread that has no draft', async () => {
  const key = addSource(830001);
  const queueItem = store.ensureQueueItem(key, { lane: 'main', pipeline: 'thread' });
  store.saveQueueItem({ id: queueItem.id, status: 'published', publishedAt: Date.now(), outputTweetId: '830002' });
  assert.equal(store.getDraftByCandidate(key), null);

  const existing = store.listPublishedMainFeedContent().find(item => item.candidateKey === key);
  assert.equal(existing.outputTweetId, '830002');
  assert.equal(existing.text, '');
  assert.deepEqual(existing.threadParts, []);
  assert.deepEqual(existing.semanticAnchors, []);

  const response = await api('/api/create');
  assert.equal(response.status, 200, response.message);
  assert.ok(response.data.sections.find(section => section.id === 'published')?.items.some(item => item.id === queueItem.id));
});
