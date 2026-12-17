import assert from 'node:assert/strict'
import test from 'node:test'
import { observeUnfollowJob } from '../src/api/audienceUnfollowStatus.ts'

const job = status => ({ jobId: 'fixture', status })
const pause = async () => {}
const notExpired = () => false

test('an already uncertain job is terminal and needs no further polling', async () => {
  const original = job('uncertain')
  const result = await observeUnfollowJob(original, () => assert.fail('unexpected poll'), pause, notExpired)
  assert.equal(result, original)
})

test('polling stops as soon as the server reports an uncertain outcome', async () => {
  let reads = 0
  const result = await observeUnfollowJob(job('pending'), async () => {
    reads += 1
    return job('uncertain')
  }, pause, notExpired)
  assert.equal(reads, 1)
  assert.equal(result.status, 'uncertain')
})

test('a lost status response or elapsed deadline does not imply definite failure', async () => {
  const missing = await observeUnfollowJob(job('pending'), async () => { throw new Error('offline fixture') }, pause, notExpired)
  const overdue = await observeUnfollowJob(job('pending'), () => assert.fail('poll after deadline'), pause, () => true)
  assert.equal(missing.status, 'uncertain')
  assert.equal(overdue.status, 'uncertain')
})

test('a definite outcome is preserved', async () => {
  for (const status of ['success', 'failed']) {
    const result = await observeUnfollowJob(job('pending'), async () => job(status), pause, notExpired)
    assert.equal(result.status, status)
  }
})
