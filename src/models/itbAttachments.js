import crypto from 'node:crypto';
import { all, get, run } from '../db.js';

// Attachment bytes live in the `data` column of itb_attachments (see
// schema.sql / db.js) -- never on local disk, which doesn't survive a
// redeploy or even an idle restart on a host like Replit.

/** Lists an ITB's attachments WITHOUT pulling each one's full file bytes --
 * only metadata is needed to render the attachment list. Use getAttachment
 * to fetch one attachment's actual data (e.g. to serve a download). */
export async function listForItb(itbId) {
  return all(
    'SELECT id, itb_id, stored_filename, original_name, content_type, size_bytes, created_at FROM itb_attachments WHERE itb_id = ? ORDER BY created_at ASC',
    [itbId]
  );
}

/** Fetches one attachment, including its file bytes in `data`. */
export async function getAttachment(id) {
  return get('SELECT * FROM itb_attachments WHERE id = ?', [id]);
}

/** Saves the file bytes into the database and records it against the ITB. Returns the new row (without `data`, to match listForItb's shape). */
export async function saveAttachment(itbId, { originalName, contentType, buffer }) {
  const ext = (originalName || '').match(/\.[^./\\]{1,20}$/)?.[0] || '';
  const storedFilename = `${crypto.randomUUID()}${ext}`; // historical column only; no longer a disk path

  const { lastInsertRowid } = await run(
    'INSERT INTO itb_attachments (itb_id, stored_filename, original_name, content_type, size_bytes, data) VALUES (?, ?, ?, ?, ?, ?)',
    [itbId, storedFilename, originalName || storedFilename, contentType || 'application/octet-stream', buffer.length, buffer]
  );
  return get(
    'SELECT id, itb_id, stored_filename, original_name, content_type, size_bytes, created_at FROM itb_attachments WHERE id = ?',
    [lastInsertRowid]
  );
}

export async function deleteAttachment(id) {
  const { changes } = await run('DELETE FROM itb_attachments WHERE id = ?', [id]);
  return changes > 0;
}
