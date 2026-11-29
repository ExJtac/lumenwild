/**
 * @file The portrait file route, kept apart from `sim.js` so it depends on
 * nothing but the CORS headers: `GET /api/portrait/<id>` serves the painted
 * file, cacheable for a day, or a JSON 404 that sends the client back to the
 * canvas face. Ids that could name a path never reach the disk.
 * @module server/routes/portraitRoute
 */

import { corsHeaders } from '../http.js';

/** Prefix of the per-inhabitant portrait route: `/api/portrait/<id>`. @type {string} */
export const PORTRAIT_PREFIX = '/api/portrait/';
/** Ids the route will even look up. @type {RegExp} */
const PORTRAIT_ID = /^[a-z0-9_-]{1,32}$/;

/**
 * Answer `GET /api/portrait/<id>`.
 * @param {import('../sim/portraits.js').Portraits} portraits The portrait store.
 * @param {string} url Path without query.
 * @param {import('node:http').ServerResponse} res Response.
 * @param {function(number, Object): void} send JSON responder with CORS applied.
 * @param {string} origin Allowed origin to echo.
 * @returns {void}
 */
export function servePortrait(portraits, url, res, send, origin) {
  const id = url.slice(PORTRAIT_PREFIX.length);
  const bytes = PORTRAIT_ID.test(id) ? portraits.get(id) : null;
  if (!bytes) { send(404, { error: 'No portrait painted yet.' }); return; }
  res.writeHead(200, { 'content-type': portraits.mime(id), 'content-length': bytes.length, 'cache-control': 'public, max-age=86400', ...corsHeaders(origin) });
  res.end(bytes);
}
