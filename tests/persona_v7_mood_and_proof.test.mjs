import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { replyOutput } from './writer_fixture.mjs';

const cwd = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'persona-v7-'));
const previousTimezone = process.env.X_PERSONA_TIMEZONE;
process.chdir(scratch);
process.env.X_PERSONA_TIMEZONE = 'Asia/Kolkata';
after(async () => {
  process.chdir(cwd);
  if (previousTimezone === undefined) delete process.env.X_PERSONA_TIMEZONE;
  else process.env.X_PERSONA_TIMEZONE = previousTimezone;
  await rm(scratch, { recursive: true, force: true });
});

const store = await import('../store.js');
const persona = await import('../persona.js');
const tone = await import('../persona_tone.js');
const { applyWriterOutput, evaluateDraftGates } = await import('../drafting.js');
const { projectReplyPacket, replyOutputSchema, normalizeReplyOutput } = await import('../reply_contract.js');
const { generateActReply } = await import('../act_reply_writer.js');
const { validateStructuredOutput } = await import('../ai_runtime.js');

const candidateKey = 'https://x.com/builder/status/929291';
store.upsertCandidates([{
  key: candidateKey, url: candidateKey, source: 'x', title: '@builder',
  text: 'How do you deploy and recover a local SQLite database on Linux for a backend developer tool?',
}]);
const candidate = store.getCandidate(candidateKey);
const behavior = {
  decision: 'ACT', primaryPurpose: 'technical_value', socialMode: 'builder',
  informationDepth: 'compact_reason', affectStrategy: 'neutral', affectProvenance: 'none',
  reasonToExist: 'Answer a builder asking how to recover a local database.',
};
const stack = { id: 'stack', fact: 'I use SQLite for small job queues.' };
const work = { id: 'work', fact: 'I shipped an open source tool for retrying failed jobs.',
  url: 'https://github.com/example/retry-tool', maxFrequency: '1_in_15_posts' };
const lesson = { id: 'lesson', fact: 'I learned to check recovery before trusting a backup.' };
const vault = { verifiedStack: [stack], verifiedPublicWork: [work], verifiedLessons: [lesson] };

function draft(body, proofVaultIds) {
  return { body, editor: { pipeline: 'reply', behavior, ...(proofVaultIds === undefined ? {} : { proofVaultIds }) } };
}

function assertUngrounded(input, options = {}) {
  const gates = evaluateDraftGates(input, candidate, options);
  assert.equal(gates.passed, false);
  assert.equal(gates.checks.factualProvenance, false);
  assert.ok(gates.failures.some(item => item.code === 'OWNER_EXPERIENCE_UNGROUNDED'), JSON.stringify(gates.failures));
}

test('v7 exposes the owner Proof Vault and preserves legacy provenance', () => {
  const model = persona.getActivePersonaModel();
  assert.equal(model.version, 'hamza-v7-builder-proof');
  assert.equal(model.schemaVersion, 1);
  const sandbox = model.technicalProvenanceSandbox;
  assert.ok(Array.isArray(sandbox.proofVault.verifiedStack) && sandbox.proofVault.verifiedStack.length >= 1);
  assert.ok(Array.isArray(sandbox.proofVault.verifiedPublicWork) && sandbox.proofVault.verifiedPublicWork.length >= 1);
  assert.ok(Array.isArray(sandbox.proofVault.verifiedLessons) && sandbox.proofVault.verifiedLessons.length >= 1);
  for (const entry of sandbox.proofVault.verifiedPublicWork) {
    assert.equal(entry.maxFrequency, '1_in_15_posts');
    assert.equal(entry.visibility, 'public');
    assert.match(entry.url, /^https:\/\//);
  }
  const liveStack = sandbox.proofVault.verifiedStack[0];
  assert.equal(evaluateDraftGates(draft(liveStack.fact, [liveStack.id]), candidate).passed, true);
  for (const key of ['verifiedTools', 'verifiedOwnerExperiences', 'verifiedResults', 'verifiedFailures']) {
    assert.deepEqual(sandbox[key], []);
  }
  assert.match(sandbox.policy, /1_in_15_posts/);
  assert.match(sandbox.policy, /Exclude private and unlisted projects/);
  assert.deepEqual(persona.getPersonaSlice('writer').proofVault, sandbox.proofVault);
  assert.deepEqual(persona.getPersonaSlice('orchestrator').proofVault, sandbox.proofVault);
  assert.deepEqual(persona.getPersonaModelSummary().proofVault, sandbox.proofVault);
});

test('all mood bands respect the reply ceiling and legacy aliases remain available', () => {
  const bands = { sharp_builder: [10, 15], relaxed_peer: [8, 12], curious_tinkerer: [8, 13],
    dry_skeptic: [6, 10], low_energy_minimal: [3, 6], neutral: [8, 12] };
  for (const [mode, band] of Object.entries(bands)) {
    assert.deepEqual(tone.DAILY_TONE_RUBRIC[mode].dailyReplyTargetBand, band);
    assert.ok(band[0] >= 1 && band[0] <= band[1] && band[1] <= 15);
  }
  for (const [legacy, mood] of Object.entries({ focused: 'sharp_builder', energized: 'sharp_builder',
    warm: 'relaxed_peer', cheerful: 'relaxed_peer', playful: 'relaxed_peer',
    curious: 'curious_tinkerer', wry: 'dry_skeptic' })) {
    assert.equal(tone.DAILY_TONE_RUBRIC[legacy], tone.DAILY_TONE_RUBRIC[mood]);
  }
});

test('0.45 is the maximum influence and an agent cannot repeat yesterday’s mood through an alias', () => {
  const yesterday = Date.parse('2026-10-01T04:30:00Z');
  const today = Date.parse('2026-10-02T04:30:00Z');
  const tomorrow = Date.parse('2026-10-03T04:30:00Z');
  const reason = 'A builder asked about recovery.';
  store.configureGrowthOperatorDelegation({ mode: 'dry_run' }, { actor: 'human' });
  store.startGrowthOperatorDelegation({ actor: 'human' });
  const preference = { influence: 0.45, reason, sourceReferences: [candidateKey] };
  const first = tone.setDailyPersonaTone({ ...preference, mode: 'focused' }, { actor: 'human', now: yesterday });
  assert.equal(first.influence, 0.45);
  assert.throws(() => tone.setDailyPersonaTone({ ...preference, mode: 'relaxed_peer', influence: 0.451 }, { now: today }),
    { name: 'DomainValidationError', message: /between 0 and 0\.45/ });
  for (const mode of ['sharp_builder', 'energized']) {
    assert.throws(() => tone.setDailyPersonaTone({ ...preference, mode }, { actor: 'agent', now: today }),
      { name: 'DomainValidationError', message: 'Daily tone cannot repeat the immediately preceding day mood.' });
  }
  const selected = tone.setDailyPersonaTone({ ...preference, mode: 'relaxed_peer' }, { actor: 'agent', now: today });
  assert.deepEqual(selected.rubric.dailyReplyTargetBand, [8, 12]);
  assert.equal(tone.getDailyPersonaTone({ now: today }).influence, 0.45);
  assert.equal(JSON.parse(store.getAppState('persona_daily_tone_prev:v1')).mode, 'focused');
  assert.throws(() => tone.setDailyPersonaTone({ ...preference, mode: 'relaxed_peer' }, { actor: 'agent', now: tomorrow }),
    /cannot repeat the immediately preceding day mood/);
  assert.equal(tone.setDailyPersonaTone({ ...preference, mode: 'relaxed_peer' }, { actor: 'human', now: tomorrow }).source, 'owner_override');
  const stored = JSON.parse(store.getAppState('persona_daily_tone:v1'));
  store.setAppState('persona_daily_tone:v1', JSON.stringify({ ...stored, influence: 0.451 }));
  try {
    assert.throws(() => tone.getDailyPersonaTone({ now: tomorrow }), /Stored daily tone is invalid/);
  } finally {
    store.setAppState('persona_daily_tone:v1', JSON.stringify(stored));
  }
});

test('IST rhythm uses local boundaries and appears for active and inactive tones', () => {
  const cases = [
    ['2026-10-03T02:59:00Z', 8, 'late_quiet'],
    ['2026-10-03T03:00:00Z', 8, 'morning_peak'],
    ['2026-10-03T06:30:00Z', 12, 'midday_build'],
    ['2026-10-03T12:30:00Z', 18, 'evening_peer'],
    ['2026-10-03T17:30:00Z', 23, 'late_quiet'],
    ['2026-10-04T03:00:00Z', 8, 'morning_peak'],
  ];
  for (const [utc, localHour, band] of cases) {
    const now = Date.parse(utc);
    const rhythm = tone.istEnergyRhythm(now, 'Asia/Kolkata');
    assert.equal(rhythm.localHour, localHour);
    assert.equal(rhythm.band, band);
    assert.ok(rhythm.guidance.trim());
    assert.deepEqual(tone.getDailyPersonaTone({ now }).rhythm, rhythm);
  }
  assert.equal(tone.istEnergyRhythm(Date.parse(cases[3][0]), 'UTC').band, 'midday_build');
});

test('draft gates reject absent, malformed, empty and unknown IDs', () => {
  for (const ids of [undefined, null, [], [''], ['  '], [1], 'stack', ['unknown'], ['stack', 'unknown']]) {
    assertUngrounded(draft(stack.fact, ids), { personaProofVault: vault });
  }
  assertUngrounded(draft(stack.fact, ['stack']));
  assertUngrounded(draft("I'm an engineer at Imaginary Inc."), { personaProofVault: vault });
  assertUngrounded(draft('A retry button would help.', ['unknown']), { personaProofVault: vault });
});

for (const item of [stack, work, lesson]) {
  test(`draft gates accept the exact owner-attested fact for ${item.id}`, () => {
    const gates = evaluateDraftGates(draft(item.fact, [item.id]), candidate, { personaProofVault: vault });
    assert.equal(gates.passed, true, JSON.stringify(gates.failures));
    assert.equal(gates.checks.factualProvenance, true);
  });
}

test('draft gates require attested facts and a public URL for public work', () => {
  for (const entry of [
    { ...work, fact: ' ' }, { ...work, id: '' }, { ...work, url: '' },
    { ...work, url: 'ftp://example.com/tool' }, { ...work, url: 'https://localhost/tool' },
    { ...work, url: 'https://10.0.0.3/tool' }, { ...work, url: 'https://[::1]/tool' },
    { ...work, url: 'https://user:token@example.com/tool' },
    { ...work, visibility: 'private' }, { ...work, unlisted: true },
  ]) {
    assertUngrounded(draft(work.fact, [work.id]), { personaProofVault: { ...vault, verifiedPublicWork: [entry] } });
  }
});

test('valid IDs cannot ground changed wording, additional experience or unrelated quantities', () => {
  for (const body of [`${stack.fact} I tested a private tool.`,
    'I use SQLite for small job queues at my previous company.', 'I use MariaDB for small job queues.']) {
    assertUngrounded(draft(body, [stack.id]), { personaProofVault: vault });
  }
  const body = `${stack.fact} ${lesson.fact}`;
  assertUngrounded(draft(body, [stack.id]), { personaProofVault: vault });
  const gates = evaluateDraftGates({ ...draft(body), proofVaultIds: [stack.id, lesson.id] }, candidate, { personaProofVault: vault });
  assert.equal(gates.passed, true, JSON.stringify(gates.failures));
  const quantity = evaluateDraftGates(draft(`${stack.fact} It saves 50 hours.`, [stack.id]), candidate, { personaProofVault: vault });
  assert.ok(quantity.failures.some(item => item.code === 'FACTUAL_QUANTITY_UNSUPPORTED'));
});

test('legacy exact-text human attestation still grounds an owner claim', () => {
  const input = draft(stack.fact);
  input.editor.ownerEvidence = {
    attestedBy: 'human_web', attestedAt: Date.now(), experienceConfirmed: true,
    claimSummary: stack.fact, textHash: createHash('sha256').update(stack.fact).digest('hex'),
  };
  const gates = evaluateDraftGates(input, candidate);
  assert.equal(gates.passed, true, JSON.stringify(gates.failures));
  assertUngrounded({ ...input, body: 'I use Redis for small job queues.' });
  assertUngrounded({ ...input, proofVaultIds: [] });
});

test('Reply output accepts optional Proof Vault IDs and carries them into the saved draft shape', () => {
  const base = replyOutput(behavior, stack.fact);
  const output = { ...base, proofVaultIds: [stack.id] };
  const schema = replyOutputSchema();
  assert.equal(validateStructuredOutput(base, schema).valid, true);
  assert.equal(validateStructuredOutput(output, schema).valid, true);
  for (const proofVaultIds of [[], [''], [' '], [123], 'stack']) {
    assert.equal(validateStructuredOutput({ ...base, proofVaultIds }, schema).valid, false);
  }
  const emptyVaultSchema = replyOutputSchema({
    persona: { proofVault: { verifiedStack: [], verifiedPublicWork: [], verifiedLessons: [] } },
  });
  assert.equal(Object.hasOwn(emptyVaultSchema.properties, 'proofVaultIds'), false);
  assert.equal(validateStructuredOutput({ ...base, proofVaultIds: ['none'] }, emptyVaultSchema).valid, false);
  const populatedVaultSchema = replyOutputSchema({ persona: { proofVault: vault } });
  assert.equal(Object.hasOwn(populatedVaultSchema.properties, 'proofVaultIds'), true);
  assert.equal(validateStructuredOutput(output, populatedVaultSchema).valid, true);
  assert.deepEqual(normalizeReplyOutput(output, 'reply').proofVaultIds, [stack.id]);
  const applied = applyWriterOutput(draft(''), output);
  assert.deepEqual(applied.editor.proofVaultIds, [stack.id]);
  assert.equal(evaluateDraftGates(applied, candidate, { personaProofVault: vault }).passed, true);
});

test('Reply projection uses only the last six entries for affect balance', () => {
  const recent = ['reward', 'match', 'neutral', 'match', 'reward', 'neutral', 'reward'].map((affectStrategy, index) => ({
    text: index === 0 ? 'Has anyone measured recovery time?' : `A different reply ${index}.`, affectStrategy,
  }));
  const quiet = projectReplyPacket({ recentReplies: recent, dynamicExperiment: { armId: 'old' } });
  assert.equal(quiet.affectBalanceHint, undefined);
  assert.match(quiet.cadenceHint, /do NOT end with a question mark/);
  const repeated = projectReplyPacket({ recentReplies: [{ text: 'Nice release.', affectStrategy: 'match' }, ...recent] });
  assert.match(repeated.affectBalanceHint, /neutral, understate, or contrast/);
  assert.equal(repeated.dynamicExperiment, undefined);
  assert.deepEqual(projectReplyPacket(repeated), repeated);
});

function actRequest(targetUrl) {
  return {
    runId: 'wp3-run', sessionId: 'wp3-session', targetUrl, behavior,
    card: { sourceText: candidate.text },
    conversationContext: { sourceUrl: targetUrl, partial: true, posts: [] },
  };
}

test('reply-generate exposes cadence and affect cues in both modes and leaves the retired state untouched', async () => {
  const recent = ['match', 'reward', 'match', 'reward', 'match', 'neutral'];
  for (const [index, affectStrategy] of recent.entries()) {
    const key = `https://x.com/builder/status/96900${index}`;
    const text = index === 5 ? 'Which tool did you use?' : `Nice recovery detail for sample ${index}.`;
    store.upsertCandidates([{ ...candidate, key, url: key }]);
    store.ensureQueueItem(key, { pipeline: 'reply', lane: 'engagement', status: 'drafting' });
    store.saveDraft({ ...draft(text), candidateKey: key, status: 'published',
      editor: { pipeline: 'reply', behavior: { ...behavior, affectStrategy } } });
  }
  const stateKey = 'dynamic_expression_state_v1';
  const state = '{"legacy":"retain byte for byte"}';
  store.setAppState(stateKey, state);
  const request = actRequest('https://x.com/builder/status/929293');
  const operator = await generateActReply(request, { env: { X_GROWTH_REPLY_WRITER_MODE: 'operator' } });
  assert.equal(operator.status, 'operator_writes');
  assert.match(operator.packet.cadenceHint, /do NOT end with a question mark/);
  assert.match(operator.packet.affectBalanceHint, /neutral, understate, or contrast/);
  assert.equal(operator.packet.dynamicExperiment, undefined);
  let seen;
  const result = await generateActReply(request, {
    env: { X_GROWTH_REPLY_WRITER_MODE: 'profile' },
    generate: async packet => {
      seen = packet;
      const sample = replyOutput(behavior);
      return { ...sample, decision: 'DO_NOT_POST', finalText: '', behavior: null,
        replyReview: { ...sample.replyReview, selection: null } };
    },
  });
  assert.equal(result.status, 'skipped');
  assert.equal(seen.recentReplies.length, 6);
  assert.equal(seen.cadenceHint, operator.packet.cadenceHint);
  assert.equal(seen.affectBalanceHint, operator.packet.affectBalanceHint);
  assert.equal(seen.dynamicExperiment, undefined);
  assert.equal(store.getAppState(stateKey), state);
});

test('reply-generate rejects unattested owner claims before it saves a Writer selection', async () => {
  const targetUrl = 'https://x.com/builder/status/929294';
  for (const output of [replyOutput(behavior, stack.fact), { ...replyOutput(behavior, stack.fact), proofVaultIds: [stack.id] }]) {
    await assert.rejects(() => generateActReply(actRequest(targetUrl), {
      env: { X_GROWTH_REPLY_WRITER_MODE: 'profile' }, generate: async () => output,
    }), { code: 'OWNER_EXPERIENCE_UNGROUNDED' });
  }
  assert.equal(store.getDraftByCandidate(targetUrl), null);
});
