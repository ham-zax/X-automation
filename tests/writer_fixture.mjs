import { normalizeBehaviorDecision, WRITER_BEHAVIOR_SCHEMA } from '../behavior.js';

// Current model-response fixtures. These grant no review or publication authority.
export function selectedBehavior(input) {
  const behavior = normalizeBehaviorDecision(input);
  return Object.fromEntries(WRITER_BEHAVIOR_SCHEMA.required.map(key => [key, behavior[key]]));
}

export function replyOutput(behavior, finalText = 'Love this direction.') {
  return { decision: 'POST', finalText, evidenceUsed: [], behavior: selectedBehavior(behavior),
    replyReview: { candidates: [{ id: 'A', text: finalText }, { id: 'B', text: 'Nice release!' }],
      selection: 'A',
      checks: { fitsMoment: true, groundedFacts: true, notParrotingSource: true, naturalClarity: true },
      reason: 'Fits the supplied context.' } };
}
