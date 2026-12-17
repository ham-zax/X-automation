import { consumeMainFeedContentGate } from './x_browser_publish.js';

const CREATE_POST_URL = 'https://api.x.com/2/tweets';
const MY_USER_URL = 'https://api.x.com/2/users/me';
const STATUS_ID = /\/status\/(\d+)/;
const X_ID = /^[1-9]\d{0,24}$/;
const X_USERNAME = /^[a-z0-9_]{1,15}$/i;
const DEFINITIVE_REJECTION_STATUS = new Set([400, 401, 403, 404, 422, 429]);
const notSentEvidence = new WeakMap();

export function getXApiNotSentProof(error) {
  return notSentEvidence.get(error) || null;
}

function configuredIdentity(account, accountId) {
  return {
    username: String(account || '').trim().replace(/^@/, '').toLowerCase(),
    id: String(accountId || '').trim(),
  };
}

function mutationError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function accessToken(credentials = {}) {
  return String(credentials.accessToken || '').trim();
}

function postUrl(account, tweetId) {
  return `https://x.com/${account}/status/${tweetId}`;
}

function sourceTweetId(item) {
  for (const value of [item?.sourceTweetId, item?.sourceUrl, item?.candidate?.url, item?.candidate?.key]) {
    const raw = String(value || '').trim();
    if (/^\d+$/.test(raw)) return raw;
    const match = raw.match(STATUS_ID);
    if (match) return match[1];
  }
  return '';
}

function hasLocalMedia(item) {
  return Boolean(item?.media?.required === true || item?.media?.attachment?.localPath);
}

export function getXApiPipelineCapability(pipeline, {
  accessToken: suppliedAccessToken = process.env.X_API_ACCESS_TOKEN,
  account = process.env.X_ACCOUNT,
  accountId = process.env.X_ACCOUNT_ID,
  enterpriseQuote = String(process.env.X_API_ENTERPRISE_QUOTE || 'false').toLowerCase() === 'true',
} = {}) {
  if (!String(suppliedAccessToken || '').trim()) {
    return { supported: false, code: 'missing_access_token', reason: 'X API user access token is not configured.' };
  }
  const expected = configuredIdentity(account, accountId);
  if (!X_USERNAME.test(expected.username) || !X_ID.test(expected.id)) {
    return { supported: false, code: 'missing_account_identity', reason: 'Configure both X_ACCOUNT and a valid numeric X_ACCOUNT_ID before enabling API publishing.' };
  }
  const selected = String(pipeline || '');
  if (!['original', 'thread', 'quote'].includes(selected)) {
    return { supported: false, code: 'unsupported_pipeline', reason: `X API main-feed transport does not support ${selected || 'missing'} pipeline.` };
  }
  if (selected === 'quote' && !enterpriseQuote) {
    return { supported: false, code: 'quote_requires_enterprise', reason: 'X API quote-posting requires Enterprise access.' };
  }
  return { supported: true, code: 'x_api_v2', reason: 'Configured X API route is capable of this pipeline, subject to account verification before send.' };
}

export function getXApiMainFeedCapability(item, options = {}) {
  const pipeline = String(item?.pipeline || '');
  const pipelineCapability = getXApiPipelineCapability(pipeline, options);
  if (!pipelineCapability.supported) return pipelineCapability;
  if (hasLocalMedia(item)) {
    return { supported: false, code: 'media_upload_unavailable', reason: 'Local media upload is not implemented for the X API transport.' };
  }
  if (pipeline === 'quote' && !sourceTweetId(item)) {
    return { supported: false, code: 'missing_quote_source', reason: 'Quote publication requires a source tweet ID.' };
  }
  if (pipeline === 'thread' && !(Array.isArray(item?.threadParts) && item.threadParts.length > 0
    && item.threadParts.every(part => typeof part === 'string' && part.trim()))) {
    return { supported: false, code: 'missing_thread_parts', reason: 'Thread publication requires approved thread parts.' };
  }
  return pipelineCapability;
}

async function verifyXApiAccount(expected, { token, fetchImpl, signal }) {
  let response;
  let identity;
  try {
    response = await fetchImpl(MY_USER_URL, {
      method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${token}` }, signal,
    });
    if (response.ok) identity = (await response.json())?.data;
  } catch {
    throw mutationError('X_API_ACCOUNT_UNVERIFIED', 'X API authenticated account could not be verified. No publication request was sent.');
  }
  if (!response.ok || typeof identity?.id !== 'string' || typeof identity?.username !== 'string') {
    throw mutationError('X_API_ACCOUNT_UNVERIFIED', 'X API did not return an authenticated account identity. No publication request was sent.');
  }
  const username = identity.username.toLowerCase();
  if (identity.id !== expected.id || username !== expected.username) {
    throw mutationError('X_API_ACCOUNT_MISMATCH', 'X API token does not match the configured account ID and username. No publication request was sent.');
  }
  return { id: identity.id, username };
}

async function createPost(payload, { token, fetchImpl, signal }) {
  let response;
  try {
    response = await fetchImpl(CREATE_POST_URL, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    throw mutationError(
      'TRANSPORT_RESULT_UNKNOWN',
      'X API request ended without a definitive response.',
      { cause: error },
    );
  }

  let raw;
  try {
    raw = await response.text();
  } catch (error) {
    throw mutationError('TRANSPORT_RESULT_UNKNOWN', 'X API create-post response was incomplete.', { cause: error });
  }
  let parsed = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const status = response.status;
    const apiProblem = typeof parsed?.type === 'string' && Boolean(parsed.type.trim())
      || Array.isArray(parsed?.errors) && parsed.errors.length > 0;
    if (!DEFINITIVE_REJECTION_STATUS.has(status) || !apiProblem || parsed?.data?.id != null) {
      throw mutationError(
        'TRANSPORT_RESULT_UNKNOWN',
        `X API create-post returned an ambiguous HTTP ${status} response.`,
        { status },
      );
    }
    const error = mutationError('X_API_HTTP_ERROR', `X API create-post explicitly rejected the request (HTTP ${status}).`, { status });
    notSentEvidence.set(error, Object.freeze({ kind: 'transport_rejected', detail: error.message }));
    throw error;
  }

  const tweetId = parsed?.data?.id;
  if (typeof tweetId !== 'string' || !X_ID.test(tweetId)) {
    throw mutationError('TRANSPORT_RESULT_NO_TWEET_ID', 'X API create-post returned success without a valid tweet ID.');
  }
  return { tweetId, text: String(parsed?.data?.text || payload.text || '') };
}

export async function publishMainFeedApi(item, credentials = {}, {
  account = process.env.X_ACCOUNT,
  accountId = process.env.X_ACCOUNT_ID,
  contentGate = null,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
  beforeDispatch,
} = {}) {
  const token = accessToken(credentials);
  if (!token) throw mutationError('X_API_AUTH_MISSING', 'X API publication requires a user access token.');
  if (typeof fetchImpl !== 'function') throw mutationError('X_API_FETCH_UNAVAILABLE', 'X API publication requires fetch support.');

  const capability = getXApiMainFeedCapability(item, { accessToken: token, account, accountId });
  if (!capability.supported) throw mutationError(`X_API_${capability.code.toUpperCase()}`, capability.reason);
  if (typeof beforeDispatch !== 'function') throw mutationError('X_API_CLAIM_REQUIRED', 'X API publication requires a recorded send authorization.');
  consumeMainFeedContentGate(contentGate, item);
  const pipeline = String(item.pipeline);
  const signal = AbortSignal.timeout(Math.max(1_000, Number(timeoutMs || 30_000)));
  const identity = await verifyXApiAccount(configuredIdentity(account, accountId), { token, fetchImpl, signal });
  signal.throwIfAborted();
  if (beforeDispatch(identity) !== true) {
    throw mutationError('X_API_CLAIM_REQUIRED', 'X API publication did not receive a recorded send authorization.');
  }
  if (pipeline === 'original') {
    const created = await createPost({ text: String(item.body || item.text || '').trim() }, { token, fetchImpl, signal });
    return {
      pipeline,
      tweetId: created.tweetId,
      url: postUrl(identity.username, created.tweetId),
      result: { transport: 'x_api_v2', accountId: identity.id, tweetId: created.tweetId },
    };
  }

  if (pipeline === 'quote') {
    const created = await createPost({
      text: String(item.body || item.text || '').trim(),
      quote_tweet_id: sourceTweetId(item),
    }, { token, fetchImpl, signal });
    return {
      pipeline,
      tweetId: created.tweetId,
      url: postUrl(identity.username, created.tweetId),
      quotedTweetId: sourceTweetId(item),
      result: { transport: 'x_api_v2', accountId: identity.id, tweetId: created.tweetId, quotedTweetId: sourceTweetId(item) },
    };
  }

  const parts = item.threadParts.map((part) => String(part || '').trim()).filter(Boolean);
  const ids = [];
  let previousTweetId = null;
  for (let index = 0; index < parts.length; index += 1) {
    const payload = previousTweetId
      ? { text: parts[index], reply: { in_reply_to_tweet_id: previousTweetId } }
      : { text: parts[index] };
    try {
      const created = await createPost(payload, { token, fetchImpl, signal });
      ids.push(created.tweetId);
      previousTweetId = created.tweetId;
    } catch (error) {
      if (!ids.length) throw error;
      throw mutationError(
        'TRANSPORT_PARTIAL_PUBLICATION',
        `X API thread publication stopped after ${ids.length}/${parts.length} part(s): ${error.message}`,
        {
          tweetId: ids[0],
          url: postUrl(identity.username, ids[0]),
          threadTweetIds: ids,
          causeCode: error.code || null,
        },
      );
    }
  }

  return {
    pipeline,
    tweetId: ids[0],
    url: postUrl(identity.username, ids[0]),
    threadTweetIds: ids,
    result: { transport: 'x_api_v2', accountId: identity.id, tweetId: ids[0], threadTweetIds: ids },
  };
}
