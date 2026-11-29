/**
 * @file Folds Transformers.js download events into one number for a status line.
 * @module voice/progress
 */

/**
 * Update a per-file table from one `progress_callback` event and return the
 * overall fraction, or -1 when the event says nothing about a file.
 * @param {Map<string, number>} files Per-file percentages, mutated in place.
 * @param {Object} e `{ status: 'progress'|'done'|…, file, progress }`.
 * @returns {number} 0..1 overall, or -1 to ignore.
 */
export function foldProgress(files, e) {
  if (!files || !e || typeof e !== 'object' || !e.file) return -1;
  if (e.status === 'progress') files.set(e.file, Math.max(0, Math.min(100, Number(e.progress) || 0)));
  else if (e.status === 'done') files.set(e.file, 100);
  else return -1;
  let sum = 0;
  for (const v of files.values()) sum += v;
  return files.size ? sum / (files.size * 100) : 0;
}
