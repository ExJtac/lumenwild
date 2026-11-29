/**
 * @file Small HTTP helpers shared by the routes: JSON responses with the CORS
 * headers, bounded body reading, and the bearer token.
 * @module server/http
 */

/** Default request body ceiling in bytes. @type {number} */
export const BODY_BYTES = 8 * 1024;

/**
 * The CORS headers for an allowed origin. Never `*`.
 * @param {string} origin Allowed origin to echo.
 * @returns {Object<string, string>} Headers.
 */
export function corsHeaders(origin) {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    vary: 'Origin',
  };
}

/**
 * Send a JSON response with CORS headers applied.
 * @param {import('node:http').ServerResponse} res Response object.
 * @param {number} status HTTP status code.
 * @param {Object} payload JSON-serialisable body.
 * @param {string} origin Allowed origin to echo.
 * @returns {void}
 */
export function sendJson(res, status, payload, origin) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    ...corsHeaders(origin),
  });
  res.end(body);
}

/**
 * Send pre-serialised JSON text, e.g. a cached snapshot.
 * @param {import('node:http').ServerResponse} res Response object.
 * @param {string} text JSON text.
 * @param {string} origin Allowed origin to echo.
 * @returns {void}
 */
export function sendJsonText(res, text, origin) {
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
    ...corsHeaders(origin),
  });
  res.end(text);
}

/**
 * Read a request body, rejecting anything over the byte limit.
 * @param {import('node:http').IncomingMessage} req Request stream.
 * @param {number} [limit] Byte ceiling.
 * @returns {Promise<string|null>} Body text, or null when it was unusable.
 */
export function readBody(req, limit = BODY_BYTES) {
  return new Promise((resolve) => {
    let chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (over) { if (size > limit * 64) req.destroy(); return; }
      if (size > limit) { over = true; chunks = []; resolve(null); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', () => resolve(null));
  });
}

/**
 * The bearer token from the authorization header, if any.
 * @param {import('node:http').IncomingMessage} req Request.
 * @returns {string} Token or empty string.
 */
export function bearer(req) {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return '';
  const m = /^Bearer\s+([A-Za-z0-9._-]{8,128})$/.exec(h.trim());
  return m ? m[1] : '';
}
