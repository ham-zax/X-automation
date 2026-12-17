import { StringDecoder } from 'node:string_decoder';

// Bound original bytes, but decode each stream independently across chunk boundaries.
export function createCliOutputCollector(maxBytes) {
  const decoder = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
  const output = { stdout: '', stderr: '' };
  let bytes = 0;
  return {
    append(stream, chunk) {
      bytes += chunk.length;
      if (bytes > maxBytes) return false;
      output[stream] += decoder[stream].write(chunk);
      return true;
    },
    finish() {
      return {
        stdout: output.stdout + decoder.stdout.end(),
        stderr: output.stderr + decoder.stderr.end(),
      };
    },
  };
}
