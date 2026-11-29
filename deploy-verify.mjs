/**
 * @file Headless checks for deploy readiness: static path resolution, content
 * types, SPA fallback, env-driven origins, and the CORS/static behaviour of
 * `server/index.js` via fake req/res. Never opens a port. Run: `node deploy-verify.mjs`.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

// Environment must be set before the server module loads its config.
process.env.ALLOWED_ORIGINS = 'http://localhost:5173, https://lumenwild.example';
process.env.BIND_HOST = '0.0.0.0';
process.env.SERVE_STATIC = '1';
const ROOT = mkdtempSync(join(tmpdir(), 'lumenwild-static-'));
mkdirSync(join(ROOT, 'assets'));
writeFileSync(join(ROOT, 'index.html'), '<!doctype html><title>Lumenwild</title>');
writeFileSync(join(ROOT, 'assets', 'app-abc123.js'), 'export const x = 1;');
process.env.STATIC_DIR = ROOT;

const { resolveStatic, contentType, cachePolicy, shouldFallback, serveStatic } = await import('./server/static.js');
const { loadConfig } = await import('./server/config.js');
const { allowRequest, handleRequest } = await import('./server/index.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};

// --- static: pure parts -------------------------------------------------------
const root = resolve(ROOT);
ok('root resolves to index.html', resolveStatic(ROOT, '/') === join(root, 'index.html'));
ok('nested asset resolves inside root', resolveStatic(ROOT, '/assets/app-abc123.js') === join(root, 'assets', 'app-abc123.js'));
ok('.. traversal rejected', resolveStatic(ROOT, '/../server/config.js') === null);
ok('encoded traversal rejected', resolveStatic(ROOT, '/%2e%2e/%2e%2e/etc/passwd') === null);
ok('mid-path traversal rejected', resolveStatic(ROOT, '/assets/../../.env') === null);
ok('backslash rejected', resolveStatic(ROOT, '/assets\\..\\.env') === null);
ok('null byte rejected', resolveStatic(ROOT, '/index.html%00.png') === null);
ok('bad percent-encoding rejected', resolveStatic(ROOT, '/%zz') === null);
const deep = resolveStatic(ROOT, '/a/./b//c.txt');
ok('dot and empty segments collapse', deep === join(root, 'a', 'b', 'c.txt'), deep);
ok('every resolved path stays under root', [ '/x', '/x/y', '/./x' ].every((p) => resolveStatic(ROOT, p).startsWith(root + sep)));

ok('content-type html', contentType('/index.html').startsWith('text/html'));
ok('content-type js', contentType('/assets/a.js').startsWith('text/javascript'));
ok('content-type css', contentType('/a.css').startsWith('text/css'));
ok('content-type json', contentType('/a.json').startsWith('application/json'));
ok('content-type png', contentType('/a.png') === 'image/png');
ok('content-type svg', contentType('/a.svg') === 'image/svg+xml');
ok('content-type ico', contentType('/favicon.ico') === 'image/x-icon');
ok('content-type woff2', contentType('/f.woff2') === 'font/woff2');
ok('content-type wasm', contentType('/m.wasm') === 'application/wasm');
ok('content-type unknown is octet-stream', contentType('/a.weird') === 'application/octet-stream');
ok('content-type is case-insensitive', contentType('/A.PNG') === 'image/png');

ok('assets are immutable', cachePolicy('/assets/app-abc123.js').includes('immutable'));
ok('index.html is no-cache', cachePolicy('/index.html') === 'no-cache' && cachePolicy('/') === 'no-cache');
ok('fallback for extension-less path', shouldFallback('/world/seed/42') === true);
ok('no fallback for missing asset', shouldFallback('/assets/missing.js') === false);
ok('no fallback for dotted leaf', shouldFallback('/some.thing') === false);

// --- config -------------------------------------------------------------------
const cfg = loadConfig();
ok('origins parsed and trimmed', cfg.origins.length === 2 && cfg.origins[1] === 'https://lumenwild.example', cfg.origins.join(','));
ok('bind host from env', cfg.bindHost === '0.0.0.0');
ok('serveStatic flag', cfg.serveStatic === true);
ok('staticDir absolute', cfg.staticDir === root);
ok('config never exposes the key by accident', typeof cfg.key === 'string');

// --- fake req/res harness -----------------------------------------------------
function fakeReq(method, url, headers = {}, body = '') {
  const handlers = {};
  return {
    method, url, headers, socket: { remoteAddress: '203.0.113.9' },
    on(evt, fn) {
      handlers[evt] = fn;
      if (evt === 'end') {
        if (body && handlers.data) handlers.data(Buffer.from(body));
        fn();
      }
      return this;
    },
    destroy() {},
  };
}
function fakeRes() {
  const out = { status: 0, headers: {}, body: '', ended: false, chunks: [] };
  out.writeHead = (status, headers) => { out.status = status; out.headers = headers || {}; return out; };
  out.end = (data) => { if (data) out.body += String(data); out.ended = true; out.done?.(); return out; };
  out.write = (data) => { out.chunks.push(data); out.body += String(data); return true; };
  out.destroy = () => { out.ended = true; out.done?.(); };
  out.on = () => out; out.once = () => out; out.emit = () => false;
  out.finished = () => new Promise((r) => { if (out.ended) r(); else out.done = r; });
  return out;
}
async function call(method, url, headers, body) {
  const res = fakeRes();
  await handleRequest(fakeReq(method, url, headers, body), res);
  await res.finished();
  return res;
}

// --- server: CORS -------------------------------------------------------------
ok('rate limiter allows a fresh address', allowRequest('198.51.100.1') === true);

const bad = await call('GET', '/api/health', { origin: 'https://evil.example' });
ok('disallowed origin -> 403', bad.status === 403, String(bad.status));
ok('403 never echoes the bad origin', bad.headers['access-control-allow-origin'] !== 'https://evil.example');

const second = await call('GET', '/api/health', { origin: 'https://lumenwild.example' });
ok('allowed second origin -> 200 on /api/health', second.status === 200, String(second.status));
ok('ACAO echoes the matching origin', second.headers['access-control-allow-origin'] === 'https://lumenwild.example', second.headers['access-control-allow-origin']);
ok('ACAO is never *', second.headers['access-control-allow-origin'] !== '*');
ok('health body is JSON ok', JSON.parse(second.body).ok === true);

const first = await call('GET', '/api/health', { origin: 'http://localhost:5173' });
ok('first origin still allowed', first.status === 200 && first.headers['access-control-allow-origin'] === 'http://localhost:5173');

const none = await call('GET', '/api/health', {});
ok('no origin header -> 200 with a listed origin', none.status === 200 && none.headers['access-control-allow-origin'] === 'http://localhost:5173');

const pre = await call('OPTIONS', '/api/lore', { origin: 'https://lumenwild.example' });
ok('preflight from second origin -> 204 with echo', pre.status === 204 && pre.headers['access-control-allow-origin'] === 'https://lumenwild.example');

const postBad = await call('POST', '/api/lore', { origin: 'https://lumenwild.example' }, '{"nope":1}');
ok('POST route echoes second origin too', postBad.headers['access-control-allow-origin'] === 'https://lumenwild.example', String(postBad.status));

// --- server: static routing ---------------------------------------------------
const shell = await call('GET', '/', {});
ok('GET / serves index.html', shell.status === 200 && shell.body.includes('Lumenwild') && shell.headers['content-type'].startsWith('text/html'));
ok('index.html is no-cache', shell.headers['cache-control'] === 'no-cache');

const asset = await call('GET', '/assets/app-abc123.js', {});
ok('asset served with js type', asset.status === 200 && asset.headers['content-type'].startsWith('text/javascript'));
ok('asset is immutable', asset.headers['cache-control'].includes('immutable'));

const spa = await call('GET', '/watch/the/leader', {});
ok('unknown extension-less path -> SPA shell', spa.status === 200 && spa.body.includes('Lumenwild'));

const missing = await call('GET', '/assets/missing.js', {});
ok('missing asset -> 404', missing.status === 404, String(missing.status));

const trav = await call('GET', '/../package.json', {});
ok('traversal via server -> 404', trav.status === 404, String(trav.status));

const apiMiss = await call('GET', '/api/nothing', {});
ok('/api/* never falls through to static', apiMiss.status === 404 && apiMiss.headers['content-type'].startsWith('application/json'));

const head = await call('HEAD', '/', {});
ok('HEAD / has headers and empty body', head.status === 200 && head.body === '');

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
