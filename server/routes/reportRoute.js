/**
 * @file The dossiers over HTTP: `GET /api/reports` lists the days,
 * `GET /api/report/<date>.<json|md|csv>` serves one. Public, like the
 * chronicle: a report is what the world looked like, not who watched it.
 * @module server/routes/reportRoute
 */

import { corsHeaders } from '../http.js';
import { DATE_RE, EXTS } from '../sim/reportStore.js';

/** Prefix of the per-day route. @type {string} */
export const REPORT_PREFIX = '/api/report/';
/** Content types by extension. @readonly */
const TYPES = Object.freeze({ json: 'application/json; charset=utf-8', md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8' });

/**
 * Whether a path is ours.
 * @param {string} url Path without query.
 * @returns {boolean} True for the list or a day.
 */
export const isReportRoute = (url) => url === '/api/reports' || url.startsWith(REPORT_PREFIX);

/**
 * Answer a report request.
 * @param {import('../sim/reportStore.js').ReportStore} store The store.
 * @param {string} url Path without query.
 * @param {import('node:http').ServerResponse} res Response.
 * @param {function(number, Object): void} send JSON responder with CORS applied.
 * @param {string} origin Allowed origin to echo.
 * @returns {void}
 */
export function serveReports(store, url, res, send, origin) {
  if (url === '/api/reports') { send(200, { reports: store.list(), latest: store.latest() }); return; }
  const m = /^([^.]+)\.([a-z]+)$/.exec(url.slice(REPORT_PREFIX.length));
  const date = m ? m[1] : '', ext = m ? m[2] : '';
  if (!DATE_RE.test(date) || !EXTS.has(ext)) { send(404, { error: 'No such report.' }); return; }
  const text = store.read(date, ext);
  if (text === null) { send(404, { error: 'No report for that day yet.' }); return; }
  res.writeHead(200, { 'content-type': TYPES[ext], 'content-length': Buffer.byteLength(text), 'cache-control': 'public, max-age=300', ...corsHeaders(origin) });
  res.end(text);
}
