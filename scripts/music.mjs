/**
 * @file The playlist: every `.mp3` under `public/music` becomes one line of
 * `public/music/playlist.json`, titled from its file name. Run after adding
 * or removing tracks: `node scripts/music.mjs`. Optionally copy tracks in
 * first: `node scripts/music.mjs "C:\path\to\song.mp3" ...` sanitises each
 * name and copies it into the folder before writing the list.
 * @module scripts/music
 */

import { copyFileSync, mkdirSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const DIR = new URL('../public/music/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

/**
 * A safe file name for the web.
 * @param {string} name Any file name.
 * @returns {string} Lower-case, dashes, ascii only.
 */
export function safeName(name) {
  const stem = basename(name, extname(name)).normalize('NFKD').replace(/[^\w\s-]/g, ' ').trim().replace(/\s+/g, '-').toLowerCase();
  return `${stem || 'track'}.mp3`;
}

/**
 * A title for the strip and the log, from a file name.
 * @param {string} name File name.
 * @returns {string} "Midnight Blues".
 */
export function titleOf(name) {
  return basename(name, extname(name)).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Titles that read as rave tracks, for the evenings. @type {RegExp} */
const PARTY = /bounce|party|trap|heavy|pulse|combat|breakdown|fractur|neon|industrial|charged|hands up|rave|drop|edm|jump|protocol|house of|dankville|squaw|all night/i;

/**
 * Which time a track suits: the rave in the evening, or the day.
 * @param {string} name File name.
 * @returns {'party'|'chill'} Its mood.
 */
export function moodOf(name) { return PARTY.test(name) ? 'party' : 'chill'; }

mkdirSync(DIR, { recursive: true });
for (const src of process.argv.slice(2)) {
  const dest = join(DIR, safeName(src));
  copyFileSync(src, dest);
  console.log(`copied ${basename(src)} -> ${basename(dest)}`);
}
const tracks = readdirSync(DIR).filter((f) => /\.mp3$/i.test(f)).sort().map((f) => ({ file: f, title: titleOf(f), mood: moodOf(f), bytes: statSync(join(DIR, f)).size }));
writeFileSync(join(DIR, 'playlist.json'), JSON.stringify({ tracks }, null, 1) + '\n');
console.log(`${tracks.length} tracks, ${(tracks.reduce((s, t) => s + t.bytes, 0) / 1048576).toFixed(1)} MB`);
