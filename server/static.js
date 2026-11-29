/**
 * @file Static file serving for a built Lumenwild client (`dist/`). Enabled by
 * `SERVE_STATIC=1` so one Node process can host the game and its `/api/*`
 * routes on a single origin. Path resolution is pure and traversal-safe; the
 * decision functions are exported so they can be checked headlessly.
 * @module server/static
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

/** Content types by lowercase extension (dot included). @readonly */
export const CONTENT_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
});

/** Cache policies. @readonly */
const CACHE = Object.freeze({
  immutable: 'public, max-age=31536000, immutable',
  none: 'no-cache',
  short: 'public, max-age=600',
});

/**
 * Content type for a file path, falling back to a safe binary type.
 * @param {string} filePath Path or URL path whose extension decides the type.
 * @returns {string} MIME type with charset where relevant.
 */
export function contentType(filePath) {
  return CONTENT_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/**
 * Cache policy for a URL path: hashed `/assets/*` are immutable, `index.html`
 * and the SPA root are never cached, everything else is briefly cached.
 * @param {string} urlPath Decoded URL path.
 * @returns {string} `cache-control` header value.
 */
export function cachePolicy(urlPath) {
  if (urlPath.startsWith('/assets/')) return CACHE.immutable;
  if (urlPath === '/' || urlPath.endsWith('/index.html')) return CACHE.none;
  return CACHE.short;
}

/**
 * Whether an unknown URL path should fall back to `index.html` (SPA routing).
 * Only extension-less paths fall back; a missing `.js` or `.png` must 404 so a
 * broken build is visible rather than silently served as HTML.
 * @param {string} urlPath Decoded URL path.
 * @returns {boolean} True when the SPA shell should be served.
 */
export function shouldFallback(urlPath) {
  const last = urlPath.slice(urlPath.lastIndexOf('/') + 1);
  return !last.includes('.');
}

/**
 * Resolve a request path to an absolute file path under `rootDir`, or null
 * when the path is malformed, contains traversal, or escapes the root.
 * Pure: touches no filesystem.
 * @param {string} rootDir Absolute static root.
 * @param {string} urlPath Raw URL path (no query string).
 * @returns {string|null} Absolute file path inside `rootDir`, or null.
 */
export function resolveStatic(rootDir, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const parts = decoded.split('/');
  if (parts.some((p) => p === '..')) return null;
  const clean = parts.filter((p) => p !== '' && p !== '.').join('/');
  const root = resolve(rootDir);
  const target = resolve(root, clean === '' ? 'index.html' : clean);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

/**
 * Write a plain-text response with no caching.
 * @param {import('node:http').ServerResponse} res Response.
 * @param {number} status HTTP status.
 * @param {string} text Body text.
 * @returns {void} Nothing.
 */
function sendText(res, status, text) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': CACHE.none,
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * Stream one file with the given content type and cache policy.
 * @param {import('node:http').ServerResponse} res Response.
 * @param {string} filePath Absolute file path.
 * @param {number} size File size in bytes.
 * @param {string} cache `cache-control` value.
 * @param {boolean} headOnly True for HEAD requests.
 * @returns {void} Nothing.
 */
function streamFile(res, filePath, size, cache, headOnly) {
  res.writeHead(200, {
    'content-type': contentType(filePath),
    'cache-control': cache,
    'content-length': size,
    'x-content-type-options': 'nosniff',
  });
  if (headOnly) return res.end();
  const stream = createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/**
 * Stat a path and return its size when it is a regular file.
 * @param {string} filePath Absolute path.
 * @returns {Promise<number|null>} Size, or null when absent or not a file.
 */
async function fileSize(filePath) {
  try {
    const s = await stat(filePath);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
}

/**
 * Serve a GET/HEAD request from `rootDir`: the file when it exists, the SPA
 * shell for extension-less unknown paths, 404 otherwise. Never throws.
 * @param {string} rootDir Absolute static root.
 * @param {string} urlPath URL path without query string.
 * @param {import('node:http').ServerResponse} res Response.
 * @param {boolean} [headOnly=false] True for HEAD requests.
 * @returns {Promise<void>} Resolves once the response has been started.
 */
export async function serveStatic(rootDir, urlPath, res, headOnly = false) {
  const target = resolveStatic(rootDir, urlPath);
  if (target === null) return sendText(res, 404, 'Not found.');
  const size = await fileSize(target);
  if (size !== null) return streamFile(res, target, size, cachePolicy(urlPath), headOnly);
  if (!shouldFallback(urlPath)) return sendText(res, 404, 'Not found.');
  const shell = resolve(rootDir, 'index.html');
  const shellSize = await fileSize(shell);
  if (shellSize === null) return sendText(res, 404, 'Not found.');
  return streamFile(res, shell, shellSize, CACHE.none, headOnly);
}
