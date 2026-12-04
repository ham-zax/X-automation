// Reply history and bridge tests use a disposable SQLite database.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = await mkdtemp(path.join(tmpdir(), 'growth-dynamic-expression-'));
const previousCwd = process.cwd();
process.chdir(directory);
after(async () => {
  process.chdir(previousCwd);
  await rm(directory, { recursive: true, force: true });
});

const url = (name) => pathToFileURL(path.join(root, name)).href;
const store = await import(url('store.js'));
const expression = await import(url('dynamic_expression.js'));

test('cadence entropy blocks even a single recent question, varies praise openers and avoids compression riddles', () => {
  const singleQuestion = expression.computeCadenceEntropy(['What stack is that?', 'Nice write-up.', 'Clean setup.']);
  assert.equal(singleQuestion.questionStreak, 1);
  assert.ok(singleQuestion.constraints.some((item) => item.includes('do NOT end with a question mark')));
  const questions = expression.computeCadenceEntropy(['What stack is that?', 'How did you measure it?', 'Nice write-up.']);
  assert.equal(questions.questionStreak, 2);
  assert.ok(questions.constraints.some((item) => item.includes('do NOT end with a question mark')));
  const praise = expression.computeCadenceEntropy(['Congrats on the launch!', 'Nice one.', 'Love the canvas.']);
  assert.equal(praise.praiseOpenerCount, 3);
  assert.ok(praise.constraints.some((item) => item.includes("zero 'Congrats/Nice' opener")));
  const long = expression.computeCadenceEntropy(['x'.repeat(210), 'y'.repeat(195), 'z'.repeat(190)]);
  assert.ok(long.constraints.some((item) => item.includes('under 140 characters')));
  assert.ok(long.constraints.some((item) => item.includes('never compressed into a metaphor or riddle')));
  const short = expression.computeCadenceEntropy(['ok', 'nice', 'yep']);
  assert.ok(short.constraints.some((item) => item.includes('1-2 plain, clear sentences')));
  const empty = expression.computeCadenceEntropy([]);
  assert.equal(empty.avgChars, 0);
  assert.ok(empty.cadenceConstraint.includes('plain, natural developer English'));
});

test('cadence uses up to six newest usable texts across legacy and enriched entries', () => {
  const history = ['a short reply.', { text: 'another small reply.' }, null, ' ',
    { text: 'a third lowercase reply.' }, 'One older question?', { text: 'Another older question?' },
    'A sixth reply.', 'Outside the window?'];
  const cadence = expression.computeCadenceEntropy(history);
  assert.equal(cadence.questionStreak, 0);
  assert.equal(cadence.totalQuestions, 2);
  assert.ok(cadence.constraints.some(item => item.includes('normal sentence capitalization')));
  assert.ok(cadence.constraints.some(item => item.includes('do NOT end with a question mark')));
  assert.equal(expression.computeCadenceEntropy(null).avgChars, 0);
});

test('history merges confirmed attempts, action rows and draft snapshots newest first', () => {
  const history = expression.readRecentReplyHistory({
    listPublicationAttempts: ({ state }) => {
      assert.equal(state, 'confirmed_published');
      return [
        { pipeline: 'reply', state, approvedContent: 'Attempt only.', createdAt: 60,
          sourceIdentity: { editorial: { behavior: { affectStrategy: 'match' } } } },
        { pipeline: 'quote', state, approvedContent: 'A quote.', createdAt: 80 },
        { pipeline: 'reply', state: 'investigating', approvedContent: 'Unconfirmed.', createdAt: 90 },
        { pipeline: 'reply', state, approvedContent: 'Snapshot.', createdAt: 40,
          draft_json: JSON.stringify({ editor: { behavior: { affectStrategy: 'reward' } } }) },
        { pipeline: 'reply', state, approvedContent: 'Old draft was different.', candidateKey: 'edited', createdAt: 35 },
      ];
    },
    listRecentPublishedReplies: () => [
      { text: ' Snapshot. ', createdAt: 50 },
      { text: 'Action only.', createdAt: 30, affectStrategy: 'contrast' },
      { text: ' ', createdAt: 100 },
    ],
    listRecentPublishedContent: ({ kind }) => {
      assert.equal(kind, 'reply');
      return [{ text: 'Draft only.', updatedAt: 20, draft_json: 'invalid JSON' }];
    },
    getDraftByCandidate: () => ({ body: 'Changed later.', editor: { behavior: { affectStrategy: 'match' } } }),
  });
  assert.deepEqual(history, [
    { text: 'Attempt only.', affectStrategy: 'match' },
    { text: 'Snapshot.', affectStrategy: 'reward' },
    { text: 'Old draft was different.' },
    { text: 'Action only.', affectStrategy: 'contrast' },
    { text: 'Draft only.' },
  ]);
});

test('published draft and act history keep affect while excluding approved drafts', () => {
  const now = Date.now();
  const published = [
    { id: '7060', text: 'What stack is that?', status: 'published', affectStrategy: 'understate' },
    { id: '7061', text: 'How did you measure it?', status: 'draft', affectStrategy: 'reward' },
    { id: '7062', text: 'Still waiting for publication.', status: 'draft', affectStrategy: 'match' },
  ];
  for (const { id, text, status, affectStrategy } of published) {
    const key = `https://x.com/builder/status/${id}`;
    store.upsertCandidates([{ key, url: key, source: 'x', title: '@builder', text: 'A source post.' }]);
    const queue = store.ensureQueueItem(key, { pipeline: 'reply', lane: 'engagement', status: 'drafting' });
    store.saveDraft({ candidateKey: key, body: text, editor: { pipeline: 'reply', behavior: { affectStrategy } }, status });
    if (id === '7061') {
      store.saveQueueItem({ ...queue, status: 'published', publishedAt: now + 10_000, outputTweetId: '706199', approvedText: text });
      store.recordCandidateAction({ candidateKey: key, action: 'reply', outputTweetId: '706199', commentary: text, createdAt: now + 10_000 });
    } else if (id === '7062') {
      store.saveQueueItem({ ...queue, status: 'approved', approvedText: text });
    }
  }
  const history = expression.readRecentReplyHistory(store);
  assert.deepEqual(history, [
    { text: 'How did you measure it?', affectStrategy: 'reward' },
    { text: 'What stack is that?', affectStrategy: 'understate' },
  ]);
  assert.deepEqual(expression.readRecentReplyHistory(store, 1), history.slice(0, 1));
  assert.equal(expression.computeCadenceEntropy(history).questionStreak, 2);
});

test('history tolerates missing or unavailable sources', () => {
  assert.deepEqual(expression.readRecentReplyHistory({}), []);
  assert.deepEqual(expression.readRecentReplyHistory(store, 0), []);
  assert.deepEqual(expression.readRecentReplyHistory({
    listPublicationAttempts() { throw new Error('No attempt history'); },
    listRecentPublishedReplies() { throw new Error('No action history'); },
    listRecentPublishedContent: () => [{ body: 'Recovered from the draft.', updatedAt: 1 }],
  }), [{ text: 'Recovered from the draft.' }]);
});

test('the retired summary and bridge leave historical app state untouched', () => {
  const stateKey = expression.DYNAMIC_EXPRESSION_STATE_KEY;
  const previous = 'legacy state is not read or rewritten';
  store.setAppState(stateKey, previous);
  const history = expression.readRecentReplyHistory(store);
  const expected = { retired: true, stateKey: 'dynamic_expression_state_v1',
    recentReplyCount: 2, cadence: expression.computeCadenceEntropy(history) };
  assert.deepEqual(expression.getDynamicExpressionSummary(store), expected);
  const inputPath = path.join(directory, 'bridge-input.json');
  const outputPath = path.join(directory, 'bridge-output.json');
  writeFileSync(inputPath, '{}');
  const input = openSync(inputPath, 'r');
  const output = openSync(outputPath, 'w');
  try {
    execFileSync(process.execPath, [path.join(root, 'agent_bridge.js'), 'dynamic-expression'], {
      cwd: directory, stdio: [input, output, 'inherit'],
    });
  } finally {
    closeSync(input);
    closeSync(output);
  }
  const parsed = JSON.parse(readFileSync(outputPath, 'utf8'));
  assert.deepEqual(parsed, expected);
  assert.equal(store.getAppState(stateKey), previous);
  assert.deepEqual(expression.getDynamicExpressionSummary({
    getAppState() { assert.fail('Read the retired bandit state.'); },
    setAppState() { assert.fail('Wrote the retired bandit state.'); },
  }), { ...expected, recentReplyCount: 0, cadence: expression.computeCadenceEntropy([]) });
});
