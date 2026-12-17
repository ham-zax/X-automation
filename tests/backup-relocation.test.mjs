import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createBackup, verifyBackup, restoreBackup } from '../ops/backup.mjs';

test('relocates only verified draft attachments without mutating archived approvals', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'x-media-restore-'));
  const original = path.join(scratch, 'original');
  const archive = path.join(scratch, 'backup');
  const restored = path.join(scratch, 'restored');
  const valid = '.x-media/draft-1-00000000-0000-4000-8000-000000000001.png';
  const wrong = '.x-media/draft-2-00000000-0000-4000-8000-000000000002.png';
  const image = Buffer.from('offline fixture');
  const sha = createHash('sha256').update(image).digest('hex');
  try {
    await mkdir(path.join(original, '.x-media'), { recursive: true });
    await writeFile(path.join(original, valid), image);
    await writeFile(path.join(original, wrong), image);
    const db = new DatabaseSync(path.join(original, '.x-research.sqlite'));
    try {
      db.exec('CREATE TABLE drafts (id INTEGER PRIMARY KEY, editor_json TEXT); CREATE TABLE approvals (receipt TEXT);');
      db.prepare('INSERT INTO approvals VALUES (?)').run('unchanged receipt');
      const insert = db.prepare('INSERT INTO drafts VALUES (?, ?)');
      for (const [id, relative, sha256] of [[1, valid, sha], [2, wrong, 'unverified']]) {
        insert.run(id, JSON.stringify({ media: { attachment: {
          localPath: path.join(original, relative), sha256, size: image.length, fileName: 'fixture.png',
        } } }));
      }
    } finally { db.close(); }
    await createBackup(original, archive);
    await assert.rejects(restoreBackup(archive, path.join(archive, 'nested')), /outside/);
    const archiveAlias = path.join(scratch, 'backup-alias');
    await symlink(archive, archiveAlias, 'dir');
    await assert.rejects(restoreBackup(archive, path.join(archiveAlias, 'nested')), /outside/);
    await rm(original, { recursive: true });
    const outcome = await restoreBackup(archive, restored);
    assert.equal(outcome.relocatedDraftMedia, 1);
    assert.equal(outcome.unresolvedDraftMedia, 1);
    const recovered = new DatabaseSync(path.join(restored, '.x-research.sqlite'), { readOnly: true });
    try {
      const rows = recovered.prepare('SELECT editor_json FROM drafts ORDER BY id').all();
      const attachments = rows.map(row => JSON.parse(row.editor_json).media.attachment);
      assert.equal(attachments[0].localPath, valid);
      assert.equal(attachments[0].sha256, sha);
      assert.deepEqual(await readFile(path.join(restored, attachments[0].localPath)), image);
      assert.equal(attachments[1].localPath, path.join(original, wrong));
      assert.equal(recovered.prepare('SELECT receipt FROM approvals').get().receipt, 'unchanged receipt');
    } finally { recovered.close(); }
    await verifyBackup(archive);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
