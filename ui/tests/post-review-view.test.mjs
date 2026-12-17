import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalInterruption, backgroundPublicationCopy, countUnknownPosts, draftLifecycle, savedReviewUnits } from '../src/features/create/postReviewView.ts'

test('background approval distinguishes configured, unavailable, disabled, and unknown', () => {
  assert.match(backgroundPublicationCopy('configured').detail, /account has been verified/)
  assert.match(backgroundPublicationCopy('unavailable').label, /not available/)
  assert.match(backgroundPublicationCopy('off').detail, /can still be used/)
  assert.match(backgroundPublicationCopy(null).label, /unknown/)
})

test('stale approval asks for a new review; timeout asks for status instead of retry', () => {
  assert.match(approvalInterruption('APPROVAL_CONFLICT').action, /latest draft/)
  assert.match(approvalInterruption('APPROVAL_CONFLICT').detail, /review the exact text/)
  assert.match(approvalInterruption('REQUEST_TIMEOUT').detail, /may have completed/)
  assert.match(approvalInterruption('REQUEST_TIMEOUT').action, /saved status/)
  assert.equal(approvalInterruption('DOMAIN_VALIDATION'), null)
})

test('publication lock or uncertainty is never described as successful publication', () => {
  assert.equal(draftLifecycle('unresolved', true), 'uncertain')
  assert.equal(draftLifecycle('publishing', true), 'publishing')
  assert.equal(draftLifecycle('published', true), 'published')
  assert.equal(draftLifecycle('needs_review', false), 'editable')
})

test('approval preview preserves the exact saved text and every ordered thread part', () => {
  assert.deepEqual(savedReviewUnits(' Visible draft\n', [], 'original'), [' Visible draft\n'])
  assert.deepEqual(savedReviewUnits('Do not replace the first part', ['First', 'Second\npart', 'Third'], 'thread'), ['First', 'Second\npart', 'Third'])
})

test('the visible outcome warning counts only unresolved items', () => {
  assert.equal(countUnknownPosts([{ id: 'failed', items: [1] }]), 0)
  assert.equal(countUnknownPosts([{ id: 'unresolved', items: ['a', 'b'] }, { id: 'failed', items: ['c'] }]), 2)
})
