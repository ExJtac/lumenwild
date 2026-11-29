/**
 * @file Headless checks for the painted portraits: the prompt builder, the
 * queue against a mocked fetch (success, 503 retry, hourly budget, 401 halt,
 * route fallback, cached files, no token), the HTTP route through fake
 * req/res, and the client's URL builder and canvas fallback. No network, no
 * browser, no model. Run: `node portraits-verify.mjs`.
 */
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA = mkdtempSync(join(tmpdir(), 'lumenwild-portraits-'));
process.env.DATA_DIR = DATA;
process.env.HF_TOKEN = '';
process.env.OPENROUTER_API_KEY = '';
process.env.HOST_SIM = '0';

// Minimal DOM so bodySkin's canvas faces and the portrait node work under Node.
const ctx2d = { fillRect() {}, fillText() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {} };
const makeElement = (tag) => {
  const listeners = {}, classes = new Set();
  return {
    tagName: tag.toUpperCase(), width: 0, height: 0, isConnected: true, dataset: {},
    set className(v) { classes.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c); },
    get className() { return [...classes].join(' '); },
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    getContext: () => ctx2d, toDataURL: () => 'data:image/png;base64,stub',
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type) { for (const fn of (listeners[type] || []).splice(0)) fn({ type }); },
    removeAttribute(name) { delete this[name]; },
  };
};
globalThis.document = { documentElement: { dataset: {} }, createElement: makeElement };
globalThis.Image = function Image() { return makeElement('img'); };

const { Portraits, portraitPrompt, colourWord, hairWord, skinWord, traitLooks, requestFor, imageType, seedFor, STYLE } = await import('./server/sim/portraits.js');
const { PERSONAS } = await import('./src/agents/personas.js');
const { servePortrait, PORTRAIT_PREFIX } = await import('./server/routes/portraitRoute.js');
const { loadConfig } = await import('./server/config.js');
const { portraitUrl, portraitNode, faceUrl } = await import('./src/ui/portrait.js');
// The world's route module pulls in the whole simulation; a fault anywhere in
// that graph is reported as one failure here rather than a crash.
let simModule = null, simFault = '';
try { simModule = await import('./server/routes/sim.js'); } catch (e) { simFault = e && e.message ? e.message : String(e); }

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};
const lines = [];
const log = (line) => lines.push(line);
const HOUR = 3600_000;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 3)]);
const png = () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
const status = (s) => () => new Response('nope', { status: s });
const b64 = () => new Response(JSON.stringify({ data: [{ b64_json: JPEG.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } });
const calls = [];
let script = [];
globalThis.fetch = async (url, init) => { calls.push({ url, init }); return (script.length ? script.shift() : png)(url, init); };
const HF_URL = 'https://router.huggingface.co/hf-inference/models/stabilityai/stable-diffusion-3-medium-diffusers';
const fakeRes = () => ({ status: 0, headers: null, chunks: [], writeHead(s, h) { this.status = s; this.headers = h; }, end(t) { if (t) this.chunks.push(t); this.ended = true; } });
const sender = () => { const out = { status: 0, body: null }; out.send = (s, p) => { out.status = s; out.body = p; }; return out; };

// --- the prompt builder --------------------------------------------------------------------
const prompts = PERSONAS.map(portraitPrompt);
ok('prompts are deterministic', PERSONAS.every((p, i) => portraitPrompt(p) === prompts[i]));
ok('every inhabitant gets their own prompt', new Set(prompts).size === PERSONAS.length);
ok('every prompt opens with the shared style', prompts.every((t) => t.startsWith(STYLE)) && /no text/.test(STYLE));
ok('prompts carry name, epithet, role and bio', PERSONAS.every((p, i) => [p.name, p.epithet, p.role, p.bio].every((s) => prompts[i].includes(s))));
ok('prompts are clean and short', prompts.every((t) => !/undefined|NaN|\[object/.test(t) && t.length < 600), `${Math.max(...prompts.map((t) => t.length))} chars at most`);
ok('palette colours become painter words', /red/.test(colourWord(0x8d2f2f)) && colourWord(0xd8d2c4) === 'chalk-white' && /teal/.test(colourWord(0x63e8ff)) && colourWord(0x3d4450) === 'charcoal', `${colourWord(0x8d2f2f)}, ${colourWord(0x63e8ff)}`);
ok('hair and skin read from the body and trim', hairWord(0x42403c, 'elder') === 'grey' && hairWord(0x5b4a3a, 'mason') === 'dark auburn' && skinWord(0xe4f7ff) === 'pale' && skinWord(0xe0c0a0) === 'tan');
ok('traits give the face a look', /hard steady gaze/.test(traitLooks(PERSONAS[0].traits)) && traitLooks({}) === 'a calm face' && /guarded/.test(traitLooks({ warmth: 0.1 })), traitLooks(PERSONAS[0].traits));
ok('seeds are stable 31-bit integers', seedFor('vashti') === seedFor('vashti') && seedFor('vashti') !== seedFor('odo') && Number.isInteger(seedFor('odo')) && seedFor('odo') >= 0 && seedFor('odo') < 2 ** 31);
const direct = requestFor({ provider: 'hf-inference', model: 'stabilityai/stable-diffusion-3-medium-diffusers' }, 'a face', 7, 'hf_x');
const viaNscale = requestFor({ provider: 'nscale', model: 'black-forest-labs/FLUX.1-schnell' }, 'a face', 7, 'hf_x');
ok('the hf-inference request is shaped for the router', direct.url === HF_URL && direct.init.headers.authorization === 'Bearer hf_x' && direct.init.headers.accept === 'image/png' && JSON.parse(direct.init.body).inputs === 'a face' && JSON.parse(direct.init.body).parameters.seed === 7);
ok('the fallback request is shaped for an images endpoint', viaNscale.url === 'https://router.huggingface.co/nscale/v1/images/generations' && JSON.parse(viaNscale.init.body).model === 'black-forest-labs/FLUX.1-schnell' && JSON.parse(viaNscale.init.body).response_format === 'b64_json');
ok('image bytes are recognised by signature', imageType(PNG) === 'image/png' && imageType(JPEG) === 'image/jpeg' && imageType(Buffer.from('<html>' + 'x'.repeat(100))) === '' && imageType(Buffer.alloc(3)) === '');

// --- the queue against a mocked fetch -------------------------------------------------------
const three = PERSONAS.slice(0, 3);
const p = new Portraits({ dataDir: DATA, token: 'hf_test_token', personas: three, log });
const t0 = 1_800_000_000_000;
ok('a fresh store knows what is missing', p.status().token === true && p.status().ready.length === 0 && p.status().pending.join(',') === 'vashti,odo,marrow');
ok('one pump paints one portrait', (await p.pump(t0)) === true && existsSync(join(DATA, 'portraits', 'vashti.png')) && p.status().ready.join(',') === 'vashti' && calls.length === 1);
ok('the painter was asked through the serverless route', calls[0].url === HF_URL && calls[0].init.headers.authorization === 'Bearer hf_test_token' && JSON.parse(calls[0].init.body).inputs === portraitPrompt(three[0]));
ok('get returns the bytes, memory-cached', p.get('vashti').equals(PNG) && p.get('vashti') === p.get('vashti') && readFileSync(join(DATA, 'portraits', 'vashti.png')).equals(PNG));
ok('the queue paces itself after a success', (await p.pump(t0 + 1000)) === false && (await p.pump(t0 + 3001)) === true && p.status().ready.join(',') === 'vashti,odo');
script = [status(503)];
ok('a 503 is not a portrait', (await p.pump(t0 + 7000)) === true && !p.ready.has('marrow') && p.status().pending.join(',') === 'marrow' && p.queue.get('marrow').nextAt === t0 + 7000 + 30_000);
const before = calls.length;
ok('the 503 is not retried at once', (await p.pump(t0 + 8000)) === false && calls.length === before);
ok('the 503 is retried later and succeeds', (await p.pump(t0 + 37_000)) === true && p.ready.has('marrow') && p.status().pending.length === 0 && calls.length === before + 1);
ok('a fully painted store returns null for strangers', p.get('nobody') === null && p.get('../world') === null);

const q = new Portraits({ dataDir: mkdtempSync(join(tmpdir(), 'lumenwild-q-')), token: 'hf_test_token', personas: [PERSONAS[3]], log });
script = [status(503), status(503), status(503), status(503)];
const qCalls = calls.length;
await q.pump(t0); await q.pump(t0 + 30_000); await q.pump(t0 + 150_000);
ok('three failures inside an hour push the next try to the hour mark', calls.length === qCalls + 3 && q.queue.get('bellamy').nextAt === t0 + HOUR, `next at +${(q.queue.get('bellamy').nextAt - t0) / 1000}s`);
ok('nothing more is attempted before the hour is up', (await q.pump(t0 + HOUR - 1)) === false && (await q.pump(t0 + HOUR)) === true && calls.length === qCalls + 4);

const r = new Portraits({ dataDir: mkdtempSync(join(tmpdir(), 'lumenwild-r-')), token: 'hf_test_token', personas: PERSONAS.slice(4, 6), log });
script = [status(401)];
const rCalls = calls.length;
r.start();
ok('start arms a timer when there is work', r.timer !== null);
ok('a 401 stops that inhabitant', (await r.pump(t0)) === true && !r.ready.has('ferris') && typeof r.halted === 'string' && r.status().halted === r.halted);
ok('a refused token halts the whole queue', (await r.pump(t0 + HOUR * 24)) === false && calls.length === rCalls + 1 && r.timer === null);

const s = new Portraits({ dataDir: mkdtempSync(join(tmpdir(), 'lumenwild-s-')), token: 'hf_test_token', personas: [PERSONAS[6]], log });
script = [status(404), b64];
ok('a route that cannot serve moves the queue to the next provider', (await s.pump(t0)) === true && s.routeIndex === 1 && !s.ready.has('grit') && s.status().route.startsWith('nscale/'));
ok('the fallback provider answers with base64 and lands as a file', (await s.pump(t0 + 1)) === true && s.ready.has('grit') && calls.at(-1).url.endsWith('/nscale/v1/images/generations') && s.get('grit').equals(JPEG) && s.mime('grit') === 'image/jpeg');

const u = new Portraits({ dataDir: mkdtempSync(join(tmpdir(), 'lumenwild-u-')), token: 'hf_test_token', personas: [PERSONAS[7]], log });
script = [status(404), status(410)];
await u.pump(t0); await u.pump(t0 + 1);
ok('an exhausted ladder rests for an hour and starts over', u.routeIndex === 0 && (await u.pump(t0 + 2)) === false && (await u.pump(t0 + 1 + HOUR)) === true && u.ready.has('nim'));

const v = new Portraits({ dataDir: mkdtempSync(join(tmpdir(), 'lumenwild-v-')), token: 'hf_test_token', personas: [PERSONAS[8]], log });
script = [() => { throw new Error('offline'); }, () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })];
await v.pump(t0);
ok('a network fault backs off like a 503', !v.ready.has('ysolde') && v.queue.get('ysolde').nextAt === t0 + 30_000 && v.queue.get('ysolde').failures === 1);
await v.pump(t0 + 30_000);
ok('a 200 that is not an image is a failure too', !v.ready.has('ysolde') && v.queue.get('ysolde').failures === 2);

const CACHED = mkdtempSync(join(tmpdir(), 'lumenwild-cached-'));
mkdirSync(join(CACHED, 'portraits'), { recursive: true });
writeFileSync(join(CACHED, 'portraits', 'vashti.png'), PNG);
const w = new Portraits({ dataDir: CACHED, token: 'hf_test_token', personas: [PERSONAS[0]], log });
const wCalls = calls.length;
ok('a cached file is ready at once and never refetched', w.status().ready.join(',') === 'vashti' && w.status().pending.length === 0 && (await w.pump(t0)) === false && calls.length === wCalls && w.get('vashti').equals(PNG));
w.start();
ok('start does nothing when there is nothing to paint', w.timer === null);

const none = new Portraits({ dataDir: mkdtempSync(join(tmpdir(), 'lumenwild-none-')), token: '', personas: three, log });
none.start();
ok('without a token nothing is attempted', none.status().token === false && none.timer === null && (await none.pump(t0)) === false && calls.length === wCalls && none.status().pending.length === 3);
none.stop(); q.stop(); s.stop(); u.stop(); v.stop(); p.stop();
ok('no log line ever carries the token', lines.length > 0 && lines.every((l) => !/hf_test_token|hf_x/.test(l)), lines[0]);

// --- the HTTP face -----------------------------------------------------------------------------
ok('the route prefix is the documented one', PORTRAIT_PREFIX === '/api/portrait/');
let res = fakeRes(); let out = sender();
servePortrait(p, '/api/portrait/nobody', res, out.send, 'http://x');
ok('a missing portrait is a JSON 404', out.status === 404 && typeof out.body.error === 'string' && res.status === 0);
res = fakeRes(); out = sender();
servePortrait(p, '/api/portrait/../world', res, out.send, 'http://x');
ok('a path-like id is a 404, never a file read', out.status === 404 && res.status === 0);
res = fakeRes(); out = sender();
servePortrait(p, '/api/portrait/vashti', res, out.send, 'http://x');
ok('a painted portrait is served as image/png for a day', res.status === 200 && res.headers['content-type'] === 'image/png' && res.headers['cache-control'] === 'public, max-age=86400' && res.headers['content-length'] === PNG.length && out.status === 0);
ok('the portrait carries the CORS headers', res.headers['access-control-allow-origin'] === 'http://x' && res.headers.vary === 'Origin' && res.chunks[0].equals(PNG));
res = fakeRes(); out = sender();
servePortrait(s, '/api/portrait/grit', res, out.send, 'http://x');
ok('a JPEG from the fallback provider is labelled as one', res.status === 200 && res.headers['content-type'] === 'image/jpeg');

const SIM_DIR = mkdtempSync(join(tmpdir(), 'lumenwild-sim-'));
ok('the world route module loads', simModule !== null, simFault);
if (simModule) {
  const { isSimRoute, SIM_ROUTES, createSim } = simModule;
  ok('the portrait routes belong to the sim', isSimRoute('/api/portrait/vashti') && isSimRoute('/api/portraits') && SIM_ROUTES.has('/api/portraits') && !isSimRoute('/api/portraitx') && !isSimRoute('/api/nothing'));
  const sim = createSim({ ...loadConfig(), dataDir: SIM_DIR }, () => {});
  sim.shutdown();
  const fakeReq = (method, url) => ({ method, url, headers: {}, socket: { remoteAddress: '127.0.0.1' }, on() {} });
  const call = async (method, url) => { const rs = fakeRes(); const o = sender(); const handled = await sim.handle(fakeReq(method, url), rs, url, o.send, 'http://localhost:5173'); return { handled, rs, ...o }; };
  ok('createSim stands the portraits up without a token', sim.portraits instanceof Portraits && sim.portraits.status().token === false && sim.portraits.timer === null && sim.portraits.status().pending.length === PERSONAS.length);
  const list = await call('GET', '/api/portraits');
  ok('/api/portraits lists what is ready and what is pending', list.handled && list.status === 200 && Array.isArray(list.body.ready) && list.body.pending.length === PERSONAS.length);
  const one = await call('GET', '/api/portrait/vashti');
  ok('/api/portrait/<id> is 404 until painted', one.handled && one.status === 404);
  ok('POST to a portrait route is 405', (await call('POST', '/api/portrait/vashti')).status === 405 && (await call('POST', '/api/portraits')).status === 405);
}

// --- the client ------------------------------------------------------------------------------------
ok('portraitUrl builds a same-origin URL', portraitUrl('vashti') === '/api/portrait/vashti' && portraitUrl('vashti', '') === '/api/portrait/vashti');
ok('portraitUrl honours a base and encodes the id', portraitUrl('vashti', 'https://world.example') === 'https://world.example/api/portrait/vashti' && portraitUrl('a b') === '/api/portrait/a%20b');
const agent = { id: 'vashti', name: 'Vashti Corr', persona: PERSONAS[0] };
const node = portraitNode(agent, 28);
ok('portraitNode is a portrait image of the asked size', node.tagName === 'IMG' && node.className === 'portrait' && node.width === 28 && node.height === 28 && node.alt === 'Vashti Corr' && node.src === '/api/portrait/vashti');
document.documentElement.dataset.apiBase = 'https://world.example';
ok('portraitNode reads the API base the page was given', portraitNode(agent, 96).src === 'https://world.example/api/portrait/vashti');
node.fire('error');
ok('on error the canvas face stands in', node.src === 'data:image/png;base64,stub' && node.classList.contains('is-face'));
ok('faceUrl draws the persona face', faceUrl({ persona: PERSONAS[1] }) === 'data:image/png;base64,stub' && faceUrl({}) === '');

for (const dir of [DATA, CACHED, SIM_DIR]) rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
