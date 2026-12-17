import test from 'node:test';
import assert from 'node:assert/strict';
import { createCliOutputCollector } from '../ai_cli_output.js';

test('collects split UTF-8 independently into valid stdout JSON and stderr', () => {
  const stdout = Buffer.from(JSON.stringify({ text: 'नमस्ते 🧪' }));
  const stderr = Buffer.from('警告');
  const result = createCliOutputCollector(stdout.length + stderr.length);
  for (let index = 0; index < Math.max(stdout.length, stderr.length); index++) {
    if (index < stdout.length) assert.equal(result.append('stdout', stdout.subarray(index, index + 1)), true);
    if (index < stderr.length) assert.equal(result.append('stderr', stderr.subarray(index, index + 1)), true);
  }
  const decoded = result.finish();
  assert.deepEqual(JSON.parse(decoded.stdout), { text: 'नमस्ते 🧪' });
  assert.equal(decoded.stderr, '警告');
});

test('enforces the combined budget in bytes, not characters', () => {
  const result = createCliOutputCollector(4);
  assert.equal(result.append('stdout', Buffer.from('🙂')), true);
  assert.equal(result.append('stderr', Buffer.from('a')), false);
});
