import test from 'node:test';
import assert from 'node:assert/strict';
import { writerSelectedBehavior, validateBehaviorDecision } from '../behavior.js';

const base = {
  decision: 'ACT',
  primaryPurpose: 'celebration',
  secondaryPurposes: [],
  socialMode: 'enthusiast',
  informationDepth: 'social_only',
  conversationStage: 'initial',
  reasonToExist: 'React to a release.',
};

test('a non-neutral affect with none provenance is normalized to strategic instead of failing', () => {
  const behavior = writerSelectedBehavior({ ...base, affectStrategy: 'match', affectProvenance: 'none' },
    { pipeline: 'reply', personaVersion: 'hamza-v6-test' });
  assert.equal(behavior.affectStrategy, 'match');
  assert.equal(behavior.affectProvenance, 'strategic');
  assert.equal(behavior.personaModelVersion, 'hamza-v6-test');
});

test('neutral affect keeps none provenance', () => {
  const behavior = writerSelectedBehavior({ ...base, affectStrategy: 'neutral', affectProvenance: 'none' },
    { pipeline: 'reply' });
  assert.equal(behavior.affectStrategy, 'neutral');
  assert.equal(behavior.affectProvenance, 'none');
});

test('an explicit provenance is preserved', () => {
  const behavior = writerSelectedBehavior({ ...base, affectStrategy: 'reward', affectProvenance: 'inferred' },
    { pipeline: 'reply' });
  assert.equal(behavior.affectProvenance, 'inferred');
});

test('the raw validator still rejects the contradiction it was written for', () => {
  const checked = validateBehaviorDecision({ ...base, affectStrategy: 'match', affectProvenance: 'none' },
    { pipeline: 'reply', requireAct: true });
  assert.equal(checked.valid, false);
  assert.ok(checked.errors.some((error) => /Non-neutral affect/.test(error)));
});

test('an invalid enum value still fails', () => {
  assert.throws(() => writerSelectedBehavior({ ...base, affectStrategy: 'not-a-strategy', affectProvenance: 'none' },
    { pipeline: 'reply' }), /invalid behavior\.affectStrategy/);
});
