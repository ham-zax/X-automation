import { replyOutput, selectedBehavior } from './writer_fixture.mjs';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs';

const repo = process.cwd();
const scratch = await mkdtemp(path.join(tmpdir(), 'reply-contract-'));
process.chdir(scratch);
const drafting = await import('../drafting.js');
const runtime = await import('../writer_runtime.js');
const contracts = await import('../reply_contract.js');
const content = await import('../content_review.js');
const store = await import('../store.js');
const { validateStructuredOutput } = await import('../ai_runtime.js');
after(async () => { process.chdir(repo); await rm(scratch, { recursive: true, force: true }); });

function bridge(command, payload) {
  const inputPath = path.join(scratch, 'bridge-input.json');
  const outputPath = path.join(scratch, 'bridge-output.json');
  writeFileSync(inputPath, JSON.stringify(payload));
  const input = openSync(inputPath, 'r');
  const output = openSync(outputPath, 'w');
  try {
    execFileSync(process.execPath, [path.join(repo, 'agent_bridge.js'), command], {
      cwd: scratch, stdio: [input, output, 'inherit'],
    });
  } finally {
    closeSync(input);
    closeSync(output);
  }
  return JSON.parse(readFileSync(outputPath, 'utf8'));
}

const candidate = { key: 'https://x.com/builder/status/929292', url: 'https://x.com/builder/status/929292',
  source: 'owner', title: '@builder', text: 'An agent can create a canvas through a plugin. The app supports git and has 20 users.' };
const behavior = { decision: 'ACT', primaryPurpose: 'social_presence', socialMode: 'enthusiast', informationDepth: 'social_only',
  affectStrategy: 'neutral', affectProvenance: 'none', reasonToExist: 'Participate in this developer release.' };
const packet = () => drafting.buildWriterPacket({ candidate, queueItem: { pipeline: 'reply', behavior }, draft: null });
const good = () => ({ passed: true, ownerClaims: [], factualClaims: [], voiceIssues: [], issues: [] });

test('Reply generation uses the small contract and normalizes the internal route', async () => {
  const p = packet();
  let seen;
  const raw = replyOutput(p.behavior);
  const output = await runtime.generateWriterOutput(p, 'LARGE MULTIFORMAT MANUAL', { skipReview: true, runAI: async request => {
    seen = request;
    return { output: raw, execution: { actualModel: 'fixture-luna' } };
  } });
  assert.deepEqual(seen.schema.required, ['decision', 'finalText', 'evidenceUsed', 'behavior', 'replyReview']);
  assert.equal(validateStructuredOutput(raw, seen.schema).valid, true);
  assert.equal(seen.prompt.includes('LARGE MULTIFORMAT MANUAL'), false);
  assert.equal(seen.prompt.includes('systems_consequence_signature'), false);
  assert.equal(seen.prompt.includes('accountEvidencePatterns'), false);
  assert.equal(seen.prompt.includes(contracts.REPLY_CONTRACT), true);
  assert.equal(output.pipeline, 'reply');
  assert.deepEqual(output.threadParts, []);
  assert.equal(output.thesis, undefined);
  const applied = drafting.applyWriterOutput({ body: '', editor: { pipeline: 'reply' } }, raw, { writerPacket: p });
  assert.equal(applied.body, raw.finalText);
  assert.equal(applied.editor.pipeline, 'reply');
});

test('Reply projection keeps explicit repair, relationship and research context', () => {
  const p = { ...packet(), relationship: { relationshipStage: 'responsive' }, ownerEvidence: { claimSummary: 'exact text only' },
    evidence: [{ id: 'e1' }], topicBrief: { paragraphIds: ['p1'] }, writingStrategy: { intent: 'explicit owner choice' },
    currentDraft: { body: 'old text', editor: { thesis: 'forced old thesis', followReason: 'old account justification', operatorContext: 'Owner context' }, gates: { failures: ['named error'] } } };
  const projected = contracts.projectReplyPacket(p);
  assert.deepEqual(projected.relationship, p.relationship);
  assert.deepEqual(projected.evidence, p.evidence);
  assert.deepEqual(projected.ownerEvidence, p.ownerEvidence);
  assert.deepEqual(projected.discoveryVerification, p.discoveryVerification);
  assert.deepEqual(projected.topicBrief, p.topicBrief);
  assert.deepEqual(projected.writingStrategy, p.writingStrategy);
  assert.deepEqual(projected.currentDraft.gates, p.currentDraft.gates);
  assert.equal(projected.currentDraft.editor.executorFeedback, 'Owner context');
  assert.equal(projected.currentDraft.editor.thesis, undefined);
  assert.deepEqual(contracts.projectReplyPacket(projected), projected);
  assert.ok(contracts.replyOutputSchema(p).required.includes('briefParagraphIds'));
  assert.throws(() => drafting.applyWriterOutput({ editor: { pipeline: 'reply' } },
    { ...replyOutput(p.behavior, 'A reply.'), evidenceUsed: ['invented'] }, { writerPacket: p }), /not supplied/);
});

test('Reply projection carries the full persona identity, beliefs and language realization', () => {
  const p = packet();
  const projected = contracts.projectReplyPacket(p);
  assert.equal(projected.persona.identity.statement, p.persona.identity.statement);
  assert.equal(projected.persona.identity.label, p.persona.identity.label);
  assert.deepEqual(projected.persona.beliefs, p.persona.candidateBeliefs.map(belief => belief.statement));
  assert.deepEqual(projected.persona.language.allow, p.persona.languageRealization.allow);
  assert.deepEqual(projected.persona.language.avoid, p.persona.languageRealization.avoid);
  assert.equal(projected.persona.language.defaultRegister, p.persona.languageRealization.defaultRegister);
  assert.equal(projected.persona.voiceCalibration, undefined);
  assert.equal(projected.persona.accountEvidencePatterns, undefined);
  assert.equal(JSON.stringify(projected.persona).includes('systems_consequence_signature'), false);
  assert.deepEqual(contracts.projectReplyPacket(projected), projected);
});

test('Reply projection preserves recent replies and drops the dynamic experiment idempotently', () => {
  const dynamicExperiment = { armId: 'sharp_micro', label: 'Sharp micro', domains: ['systems'],
    candidateBDirective: 'Drop one unforgettable 4-12 word human line and stop.', cadenceConstraint: 'Vary sentence rhythm.' };
  const p = { ...packet(), recentReplies: ['one', 'two', 'three', 'four', 'five', 'six', 'seven'], dynamicExperiment };
  const projected = contracts.projectReplyPacket(p);
  assert.deepEqual(projected.recentReplies, ['one', 'two', 'three', 'four', 'five', 'six']);
  assert.equal(projected.dynamicExperiment, undefined);
  assert.deepEqual(contracts.projectReplyPacket(projected), projected);
  const bare = contracts.projectReplyPacket(packet());
  assert.equal(bare.recentReplies, undefined);
  assert.equal(bare.dynamicExperiment, undefined);
});

test('Reply normalization requires two candidates and four passing boolean checks', () => {
  const base = replyOutput(behavior);
  assert.deepEqual(contracts.normalizeReplyOutput(base, 'reply'),
    { ...base, pipeline: 'reply', threadParts: [] });
  assert.deepEqual(contracts.normalizeReplyOutput({ decision: 'POST' }, 'original'), { decision: 'POST' });
  assert.throws(() => contracts.normalizeReplyOutput({ ...base, pipeline: 'original' }, 'reply'), /pipeline mismatch/);
  const nonStringText = { ...base, replyReview: { ...base.replyReview,
    candidates: [{ id: 'A', text: 42 }, { id: 'B', text: 'Nice release!' }] } };
  assert.throws(() => contracts.normalizeReplyOutput(nonStringText, 'reply'), /two candidates and four boolean checks/);
  const missingCheck = { ...base, replyReview: { ...base.replyReview, checks: { fitsMoment: true, groundedFacts: true, notParrotingSource: true } } };
  assert.throws(() => contracts.normalizeReplyOutput(missingCheck, 'reply'), /two candidates and four boolean checks/);
  const duplicateIds = { ...base, replyReview: { ...base.replyReview,
    candidates: [{ id: 'A', text: base.finalText }, { id: 'A', text: 'Nice release!' }] } };
  assert.throws(() => contracts.normalizeReplyOutput(duplicateIds, 'reply'), /two candidates and four boolean checks/);
});

test('Reply normalization rejects a failed check, mismatched text and a selected skipped candidate', () => {
  const base = replyOutput(behavior);
  const failedCheck = { ...base, replyReview: { ...base.replyReview,
    checks: { ...base.replyReview.checks, notParrotingSource: false } } };
  assert.throws(() => contracts.normalizeReplyOutput(failedCheck, 'reply'), /passing selected candidate/);
  assert.throws(() => contracts.normalizeReplyOutput({ ...base, finalText: 'A different reply.' }, 'reply'),
    /passing selected candidate/);
  const skipped = { ...base, decision: 'DO_NOT_POST', finalText: '', behavior: null,
    replyReview: { ...base.replyReview, selection: null } };
  assert.deepEqual(contracts.normalizeReplyOutput(skipped, 'reply'),
    { ...skipped, pipeline: 'reply', threadParts: [] });
  assert.throws(() => contracts.normalizeReplyOutput({ ...skipped,
    replyReview: { ...base.replyReview, selection: 'A' } }, 'reply'), /skipped Reply/);
  assert.throws(() => contracts.normalizeReplyOutput({ ...skipped, finalText: 'Leftover text.' }, 'reply'), /skipped Reply/);
});

test('reply-generate passes recent replies without a dynamic experiment or bandit state write', async () => {
  const { generateActReply } = await import('../act_reply_writer.js');
  const targetUrl = 'https://x.com/builder/status/818181';
  const stateBefore = store.getAppState('dynamic_expression_state_v1', '');
  let seen;
  const result = await generateActReply({
    runId: 'run-1', sessionId: 'session-1', targetUrl, behavior,
    card: { sourceText: 'Shipped a tiny CLI that turns screenshots into alt text.' },
    conversationContext: { sourceUrl: targetUrl, partial: true, posts: [] },
  }, {
    env: { X_GROWTH_REPLY_WRITER_MODE: 'profile' },
    generate: async (writerPacket) => {
      seen = writerPacket;
      return { decision: 'DO_NOT_POST', finalText: '', evidenceUsed: [], behavior: null,
        replyReview: { candidates: [{ id: 'A', text: 'Nice.' }, { id: 'B', text: 'Clean.' }], selection: null,
          checks: { fitsMoment: true, groundedFacts: true, notParrotingSource: true, naturalClarity: true },
          reason: 'Nothing worth adding.' } };
    },
  });
  assert.equal(result.status, 'skipped');
  assert.ok(Array.isArray(seen.recentReplies));
  assert.equal(seen.dynamicExperiment, undefined);
  assert.equal(store.getAppState('dynamic_expression_state_v1', ''), stateBefore);
});

test('Non-Reply generation retains its existing document and schema', async () => {
  const p = drafting.buildWriterPacket({ candidate, queueItem: { pipeline: 'original', behavior }, draft: null });
  let seen;
  await runtime.generateWriterOutput(p, 'ORIGINAL CONTRACT', { skipReview: true, runAI: async request => {
    seen = request;
    return { output: { decision: 'POST', pipeline: 'original', finalText: 'An original.', evidenceUsed: [], behavior: selectedBehavior(p.behavior) } };
  } });
  assert.ok(seen.schema.required.includes('thesis'));
  assert.ok(seen.schema.required.includes('followValue'));
  assert.ok(seen.prompt.includes('ORIGINAL CONTRACT'));
  assert.equal(p.promptDocument, 'docs/POST_GENERATION_PROMPT.md');
});

test('Visible parent attribution is contextual for Reply only', () => {
  const text = 'The app supports git.';
  const review = { ...good(), factualClaims: [{ text, status: 'supported', sourceId: 'candidate', sourceQuote: 'The app supports git', attributed: false }] };
  const ctx = { units: [text], candidate };
  assert.deepEqual(content.checkReviewClaims(review, { ...ctx, pipeline: 'reply' }), []);
  for (const pipeline of ['original', 'thread', 'quote']) {
    assert.ok(content.checkReviewClaims(review, { ...ctx, pipeline }).some(x => /explicitly attributed/.test(x)));
  }
  const thirdParty = { ...review, factualClaims: [{ ...review.factualClaims[0], sourceId: 'external' }] };
  assert.ok(content.checkReviewClaims(thirdParty, { ...ctx, pipeline: 'reply', evidence: [{ id: 'external', status: 'source_claim', claim: candidate.text }] }).some(x => /explicitly attributed/.test(x)));
  const inventedQuote = { ...review, factualClaims: [{ ...review.factualClaims[0], sourceQuote: 'Does not exist' }] };
  const collision = { ...ctx, pipeline: 'reply', evidence: [{ id: 'candidate', status: 'source_claim', resolvedUrl: 'https://example.invalid/third-party', claim: candidate.text }] };
  assert.ok(content.checkReviewClaims(review, collision).some(x => /explicitly attributed/.test(x)));
  assert.ok(content.checkReviewClaims(inventedQuote, { ...ctx, pipeline: 'reply' }).some(x => /invented source excerpt/.test(x)));
  const count = 'The app has 30 users.';
  const changed = { ...review, factualClaims: [{ ...review.factualClaims[0], text: count, sourceQuote: '20 users' }] };
  assert.ok(content.checkReviewClaims(changed, { units: [count], candidate, pipeline: 'reply' }).some(x => /quantity/.test(x)));
});

test('Reply review keeps factual and owner-action refusals while social acts need no claim entry', () => {
  const reaction = good();
  assert.deepEqual(content.checkReviewClaims(reaction, { units: ['Love this direction.'], candidate, pipeline: 'reply' }), []);
  const factual = { ...good(), factualClaims: [{ text: 'It supports all devices.', status: 'interpretation' }] };
  assert.ok(content.checkReviewClaims(factual, { units: ['It supports all devices.'], candidate, pipeline: 'reply' }).length);
  const unsupported = { ...good(), factualClaims: [{ text: 'Every call has a diff sheet.', status: 'unsupported' }] };
  assert.ok(content.checkReviewClaims(unsupported, { units: ['Every call has a diff sheet.'], candidate, pipeline: 'reply' }).some(x => /Unsupported/.test(x)));
  const owner = { ...good(), ownerClaims: ['pulling the repo now'] };
  assert.ok(content.checkReviewClaims(owner, { units: ['pulling the repo now'], candidate, pipeline: 'reply' }).some(x => /attestation/.test(x)));
});

test('Real bridge returns the Reply contract and accepts its lean output', () => {
  store.upsertCandidates([{ ...candidate, timestamp: Date.now(), metrics: {} }]);
  store.ensureQueueItem(candidate.key, { lane: 'main', pipeline: 'reply', status: 'drafting', behavior });
  const draft = store.saveDraft({ ...drafting.createDraftScaffold(candidate, { pipeline: 'reply' }), editor: { pipeline: 'reply', behavior, evidenceUsed: [] } });
  const prepared = bridge('writer-packet', { key: candidate.key });
  assert.equal(prepared.packet.promptDocument, 'docs/REPLY_GENERATION_PROMPT_V2.md');
  assert.equal(prepared.contract, contracts.REPLY_CONTRACT);
  assert.deepEqual(prepared.outputSchema.required, ['decision', 'finalText', 'evidenceUsed', 'behavior', 'replyReview']);
  assert.equal(prepared.packet.persona.voiceCalibration, undefined);
  bridge('apply-writer-output', { id: draft.id, generation: prepared.generation, output: replyOutput(behavior) });
  const saved = store.getDraft(draft.id);
  assert.equal(saved.body, 'Love this direction.');
  assert.equal(saved.editor.pipeline, 'reply');
  assert.notEqual(saved.status, 'approved');
  assert.equal(store.listPublicationAttempts({ limit: 10 }).length, 0);
});

test('persona-model orchestrator slice stays compact and carries beliefs, project boundary and the decision guide', () => {
  const body = bridge('persona-model', { consumer: 'orchestrator' });
  assert.equal(body.compact, true);
  assert.equal(body.model, undefined);
  assert.equal(body.slice.verifiedProjects, undefined);
  assert.equal(typeof body.slice.projectBoundary, 'string');
  assert.ok(Array.isArray(body.slice.beliefs) && body.slice.beliefs.length > 0);
  assert.equal(typeof body.slice.decisionGuide.preferredQuestion, 'string');
  assert.equal(typeof body.slice.decisionGuide.growthPosture, 'string');
  assert.equal(body.slice.voiceCalibration, undefined);
  assert.equal(body.slice.accountEvidencePatterns, undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(body)) < 4500);
});
