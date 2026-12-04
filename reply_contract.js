import { readFileSync } from 'node:fs';
import { PROOF_VAULT_IDS_SCHEMA, WRITER_BEHAVIOR_SCHEMA } from './behavior.js';
import { computeCadenceEntropy } from './dynamic_expression.js';

export const REPLY_CONTRACT_FILE = 'docs/REPLY_GENERATION_PROMPT_V2.md';
export const REPLY_CONTRACT = readFileSync(new URL(`./${REPLY_CONTRACT_FILE}`, import.meta.url), 'utf8').trim();

function hasProofVaultEntries(vault) {
  if (vault === undefined) return true;
  return ['verifiedStack', 'verifiedPublicWork', 'verifiedLessons']
    .some(bucket => Array.isArray(vault?.[bucket]) && vault[bucket].length > 0);
}

export function replyOutputSchema(packet = {}) {
  return {
    type: 'object', additionalProperties: false,
    required: ['decision', 'finalText', 'evidenceUsed', 'behavior', 'replyReview', ...(packet.topicBrief ? ['briefParagraphIds'] : [])],
    properties: {
      decision: { enum: ['POST', 'DO_NOT_POST'] },
      finalText: { type: 'string' },
      behavior: { ...WRITER_BEHAVIOR_SCHEMA, type: ['object', 'null'] },
      replyReview: {
        type: 'object', additionalProperties: false, required: ['candidates', 'selection', 'checks', 'reason'],
        properties: {
          candidates: { type: 'array', minItems: 2, maxItems: 2, items: {
            type: 'object', additionalProperties: false, required: ['id', 'text'],
            properties: { id: { enum: ['A', 'B'] }, text: { type: 'string' } },
          } },
          selection: { enum: ['A', 'B', null] },
          checks: {
            type: 'object', additionalProperties: false,
            required: ['fitsMoment', 'groundedFacts', 'notParrotingSource', 'naturalClarity'],
            properties: {
              fitsMoment: { type: 'boolean' }, groundedFacts: { type: 'boolean' },
              notParrotingSource: { type: 'boolean' }, naturalClarity: { type: 'boolean' },
            },
          },
          reason: { type: 'string' },
        },
      },
      evidenceUsed: { type: 'array', items: { type: 'string' } },
      ...(hasProofVaultEntries(packet.persona?.proofVault) ? {
        proofVaultIds: {
          ...PROOF_VAULT_IDS_SCHEMA,
          description: 'Optional. Omit this field completely unless finalText quotes an exact owner-attested fact sentence from persona.proofVault. Never use placeholder values like "none".',
        },
      } : {}),
      ...(packet.topicBrief ? { briefParagraphIds: { type: 'array', items: { type: 'string' } } } : {}),
    },
  };
}

export function replyHistoryHints(recentReplies) {
  if (!Array.isArray(recentReplies) || !recentReplies.length) return {};
  const recent = recentReplies.slice(0, 6);
  const matchingAffect = recent.filter(reply => ['match', 'reward'].includes(reply?.affectStrategy)).length;
  return {
    cadenceHint: computeCadenceEntropy(recent).cadenceConstraint,
    ...(matchingAffect >= 5 ? {
      affectBalanceHint: 'Recent replies mostly used match or reward. Use neutral, understate, or contrast when natural.',
    } : {}),
  };
}

export function projectReplyPacket(packet) {
  const persona = packet.persona || {};
  const draft = packet.currentDraft;
  const rawIdentity = (persona.identity && typeof persona.identity === 'object' && persona.identity.statement)
    ? persona.identity
    : (packet.account?.identity || persona.identity);
  const identity = rawIdentity && typeof rawIdentity === 'object' && rawIdentity.statement
    ? { label: rawIdentity.label || 'developer and builder in tech', statement: rawIdentity.statement }
    : (typeof rawIdentity === 'string' && rawIdentity ? rawIdentity : rawIdentity?.label || 'developer and builder in tech');
  const stances = Array.isArray(persona.stances)
    ? persona.stances
    : Array.isArray(persona.currentStances)
      ? persona.currentStances.map((s) => ({ subject: s.subject, position: s.position })).filter((s) => s.subject && s.position)
      : [];
  const beliefs = Array.isArray(persona.beliefs)
    ? persona.beliefs
    : Array.isArray(persona.candidateBeliefs)
      ? persona.candidateBeliefs.map((b) => (typeof b === 'string' ? b : b?.statement)).filter(Boolean)
      : [];
  const allow = persona.languageRealization?.allow || persona.language?.allow;
  const avoid = persona.languageRealization?.avoid || persona.language?.avoid;
  return {
    pipeline: 'reply', candidate: packet.candidate,
    suggestedBehavior: Object.hasOwn(packet, 'suggestedBehavior') ? packet.suggestedBehavior : packet.behavior,
    ownerDirection: packet.ownerDirection || null,
    executorFeedback: packet.executorFeedback || '',
    suggestionPolicy: 'The executor suggests an act. Choose the act that fits the actual conversation. The suggestion is not evidence or an owner instruction.',
    persona: {
      version: persona.version,
      identity,
      affectBoundary: persona.affectPolicy?.boundary || persona.affectBoundary,
      language: {
        defaultRegister: persona.languageRealization?.defaultRegister || persona.language?.defaultRegister || 'builder-to-builder, spoken when appropriate, precise when consequence requires it',
        stoppingRule: persona.languageRealization?.stoppingRule || persona.language?.stoppingRule,
        ...(Array.isArray(allow) && allow.length ? { allow } : {}),
        ...(Array.isArray(avoid) && avoid.length ? { avoid } : {}),
      },
      ...(stances.length ? { stances } : {}),
      ...(beliefs.length ? { beliefs } : {}),
      provenance: persona.technicalProvenanceSandbox || persona.provenance,
      ...(persona.proofVault ? { proofVault: persona.proofVault } : {}),
      ...(persona.dailyTone ? { dailyTone: persona.dailyTone } : {}),
    },
    relationship: packet.relationship || null, ownerEvidence: packet.ownerEvidence || null,
    evidence: packet.evidence || [], constraints: packet.constraints,
    ...(packet.conversationContext ? { conversationContext: packet.conversationContext } : {}),
    ...(packet.discoveryVerification ? { discoveryVerification: packet.discoveryVerification } : {}),
    ...(draft ? { currentDraft: {
      body: draft.body || '',
      editor: { finalText: draft.editor?.finalText || '', executorFeedback: packet.ownerDirection ? '' : draft.editor?.executorFeedback || draft.editor?.operatorContext || '' },
      ...(draft.gates ? { gates: draft.gates } : {}),
    } } : {}),
    ...(packet.writingStrategy ? { writingStrategy: packet.writingStrategy } : {}),
    ...(packet.topicBrief ? { topicBrief: packet.topicBrief } : {}),
    ...(Array.isArray(packet.recentReplies) && packet.recentReplies.length ? { recentReplies: packet.recentReplies.slice(0, 6) } : {}),
    ...replyHistoryHints(packet.recentReplies),
    promptDocument: 'docs/REPLY_GENERATION_PROMPT_V2.md',
  };
}

// The route is already selected by Growth OS. The model need not invent it or
// analytical justification fields. Keep existing draft consumers on that route.
export function normalizeReplyOutput(output, pipeline) {
  if (pipeline !== 'reply') return output;
  if (output?.pipeline != null && output.pipeline !== 'reply') throw new Error('Reply Writer pipeline mismatch.');
  const audit = output?.replyReview;
  const checks = audit?.checks;
  if (!audit || typeof audit !== 'object' || !Array.isArray(audit.candidates)
    || audit.candidates.length !== 2
    || new Set(audit.candidates.map(item => item?.id)).size !== 2
    || audit.candidates.some(item => !['A', 'B'].includes(item?.id) || typeof item.text !== 'string')
    || typeof audit.reason !== 'string'
    || !checks || typeof checks !== 'object'
    || typeof checks.fitsMoment !== 'boolean' || typeof checks.groundedFacts !== 'boolean'
    || typeof checks.notParrotingSource !== 'boolean' || typeof checks.naturalClarity !== 'boolean') {
    throw new Error('Reply Writer must return two candidates and four boolean checks.');
  }
  if (output.decision === 'POST') {
    const selected = audit.candidates.find(item => item.id === audit.selection);
    if (!selected || !selected.text.trim() || output.finalText !== selected.text
      || checks.fitsMoment !== true || checks.groundedFacts !== true
      || checks.notParrotingSource !== true || checks.naturalClarity !== true) {
      throw new Error('Reply public text must exactly match its passing selected candidate.');
    }
  } else if (output.decision !== 'DO_NOT_POST' || output.finalText !== '' || audit.selection !== null || output.behavior !== null) {
    throw new Error('A skipped Reply must have no public text, selected candidate or ACT behavior.');
  }
  return { ...output, pipeline: 'reply', threadParts: [] };
}

export function replyWorkflowInstruction(mode = 'profile') {
  return mode === 'operator'
    ? 'Reply writer mode is operator: write the reply yourself using the Reply contract, then use the existing act flow. No separate Writer call is needed.'
    : 'Reply writer mode is profile: call reply-generate through the saved reply_writer model with runId/sessionId, target URL/ID, exact card.sourceText and optional suggested ACT behavior. Omit conversationContext to let preparation collect up to 20 observed replies. Supply valid observed context or linked-source/image evidence when useful. The Writer chooses the fitting act. If generated and natural on first read (no source parroting, cryptic metaphors/riddles, or uninvited launch interrogation), pass its unchanged text, saved behavior, draftId and writerInvocationId to act; if wording needs repair, rerun reply-generate once with specific feedback rather than rewriting it yourself. If skipped, move on. For reply_input_invalid, correct the input or omit malformed conversationContext and retry preparation. Do not permanently skip a source because of a command-format error. Other recoverable pre-send errors also permit a corrected retry with the same Writer. If the same error repeats without progress, defer with an expiry and report the blocker. Never retry an uncertain public send or silently write with another model. For Originals, Threads and Quotes, route and create a saved draft, then call writer-generate with its key and current runId/sessionId. Use its selected Writer text unchanged. For Quotes pass draftId, writerInvocationId, saved text and behavior through act. The reviewed saved draft must match. Originals and Threads retain the approved queue flow. You orchestrate and select opportunities. Do not replace the selected Writer with your own public prose.';
}
