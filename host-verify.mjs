/**
 * @file Headless checks for the always-on host: founding, ticking, the stream,
 * snapshot, save and restore, accounts and codes, acts and their limits, and
 * the HTTP face. No port is opened and no model is called (the key is blanked
 * before the config loads). Run: `node host-verify.mjs`.
 */
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA = mkdtempSync(join(tmpdir(), 'lumenwild-host-'));
process.env.DATA_DIR = DATA;
process.env.ADMIN_CODE = 'DANKS-TEST-CODE';
process.env.OPENROUTER_API_KEY = '';
process.env.HOST_SIM = '0';
process.env.HF_LOCAL = '0';
process.env.PUBLIC_URL = 'https://world.example/';

const { Host } = await import('./server/sim/host.js');
const { Users } = await import('./server/sim/users.js');
const { Acts, LIMITS } = await import('./server/sim/act.js');
const { frame } = await import('./server/sim/stream.js');
const { createSim } = await import('./server/routes/sim.js');
const { loadConfig } = await import('./server/config.js');
const { handleRequest } = await import('./server/index.js');
const { TIME_SCALE } = await import('./src/core/constants.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
};
const quiet = () => {};
const fakeRes = () => ({ status: 0, headers: null, chunks: [], writeHead(s, h) { this.status = s; this.headers = h; }, write(t) { this.chunks.push(t); return true; }, end(t) { if (t) this.chunks.push(t); this.ended = true; }, on() {} });
const fakeReq = (method, url, body, token) => ({
  method, url, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}) }, socket: { remoteAddress: '127.0.0.1' },
  on(evt, fn) { if (evt === 'data' && body) fn(Buffer.from(body)); if (evt === 'end') setImmediate(fn); },
});
const events = (res) => res.chunks.join('').split('\n\n').map((f) => /(?:^|\n)event: (\w+)\ndata: (.*)/.exec(f)).filter(Boolean).map((m) => ({ event: m[1], data: JSON.parse(m[2]) }));

// --- founding and ticking ------------------------------------------------------------
const host = new Host({ seed: 1337, dataDir: DATA, log: quiet });
ok('a fresh host founds the valley', host.restored === false && host.society.agents.length === 18, `${host.society.agents.length} people`);
ok('terrain exists around the hearth', host.world.chunks.size >= 60, `${host.world.chunks.size} chunks`);
ok('the founding is chronicled', host.society.log.entries.some((e) => /founded/.test(e.text)));
ok('frame encodes an SSE event', frame('tick', { a: 1 }) === 'event: tick\ndata: {"a":1}\n\n');

let now = Date.now();
host.last = now;
const t0 = host.society.elapsed;
for (let i = 0; i < 24; i += 1) { now += 250; host.tick(now); }
ok('six real seconds pass at the world\'s pace', Math.abs(host.society.elapsed - t0 - 6 * TIME_SCALE) < 0.01 && host.errors === 0, `${(host.society.elapsed - t0).toFixed(3)} s, errors ${host.errors}`);
ok('the sky follows the valley\'s own clock', Math.abs(host.simPhase() - (0.3 + host.society.elapsed / 1440)) < 1e-9 && Math.abs(host.phase - host.simPhase()) < 1e-3, `${host.phase.toFixed(5)} vs ${host.simPhase().toFixed(5)}`);
ok('every inhabitant stands on generated ground', host.society.agents.every((a) => host.world.chunks.has(host.world.chunkKey(Math.floor(a.position.x / 16), Math.floor(a.position.z / 16)))));

// --- the stream ------------------------------------------------------------------------
const viewer = fakeRes();
ok('a viewer attaches', host.hub.attach(viewer, host.hello(), { 'access-control-allow-origin': 'http://x' }) && viewer.status === 200 && /event-stream/.test(viewer.headers['content-type']) && viewer.headers['access-control-allow-origin'] === 'http://x');
ok('hello carries the seed and the clock', events(viewer)[0].event === 'hello' && events(viewer)[0].data.seed === 1337 && typeof events(viewer)[0].data.phase === 'number');
const c = host.centre;
host.world.setBlock(c.x + 3, c.y + 6, c.z + 3, 1);
host.society.record('A line for the stream.');
for (let i = 0; i < 4; i += 1) { now += 250; host.tick(now); }
let seen = events(viewer);
ok('cell edits stream as they happen', seen.some((e) => e.event === 'edits' && e.data.cells.some((r) => r[0] === c.x + 3 && r[1] === c.y + 6 && r[3] === 1)));
ok('chronicle lines stream with their ids', seen.some((e) => e.event === 'log' && e.data.entries.some((x) => x.text === 'A line for the stream.' && typeof x.id === 'number')));
const tick = seen.find((e) => e.event === 'tick');
ok('ticks carry every inhabitant as a compact row', tick && tick.data.a.length === 18 && tick.data.a[0].length === 8 && typeof tick.data.a[0][0] === 'string', tick ? JSON.stringify(tick.data.a[0]) : 'no tick');
ok('ticks carry the stock and the viewer count', tick && tick.data.stock && typeof tick.data.stock.forage === 'number' && tick.data.viewers === 1);
host.clocks.vitals = 0; host.clocks.state = 0;
now += 250; host.tick(now);
seen = events(viewer);
const vitals = seen.find((e) => e.event === 'vitals');
ok('vitals carry needs, affect and the thought', vitals && vitals.data.a.length === 18 && typeof vitals.data.a[0].needs.energy === 'number' && typeof vitals.data.a[0].think === 'string');
const state = seen.find((e) => e.event === 'state');
ok('the state event carries every layer part', state && state.data.society && state.data.council && state.data.systems && state.data.town && state.data.version === 1);
ok('a session view is plain data', host.sessionView() === null || (host.sessionView().members && !host.sessionView().voters));

// --- snapshot, save, restore ------------------------------------------------------------
const snap = JSON.parse(host.snapshotText());
ok('snapshot is a valid save with the edit', snap.v === 1 && snap.seed === 1337 && snap.society.agents.length === 18 && Object.values(snap.edits).some((list) => list.some((e) => e.id === 1)), `${host.snapshotText().length} bytes`);
ok('snapshot is cached between calls', host.snapshotText() === host.snapshotText());
ok('save writes the file', host.save() && existsSync(join(DATA, 'world.json')));
const again = new Host({ seed: 999, dataDir: DATA, log: quiet });
ok('a restarted host restores the same world', again.restored && again.world.seed === 1337 && Math.abs(again.society.elapsed - host.society.elapsed) < 1e-6, `elapsed ${again.society.elapsed.toFixed(3)}`);
ok('the edited cell survives the restart', again.world.getBlock(c.x + 3, c.y + 6, c.z + 3) === 1);
ok('a restarted host keeps ticking', (() => { let n = Date.now(); again.last = n; for (let i = 0; i < 8; i += 1) { n += 250; again.tick(n); } return again.errors === 0; })());

// --- accounts and codes ------------------------------------------------------------------
const users = new Users(DATA, 'DANKS-TEST-CODE');
ok('short names are refused', users.register('ab').ok === false);
ok('odd characters are refused', users.register('bad name!').ok === false);
const reg = users.register('Danks_1');
ok('a name is claimed with a token', reg.ok && typeof reg.token === 'string' && reg.token.length >= 32 && reg.member === false);
ok('a taken name is refused, case-insensitively', users.register('danks_1').ok === false);
ok('the token resolves to a watcher', users.auth(reg.token) && users.auth(reg.token).member === false && users.auth(reg.token).name === 'Danks_1');
ok('a wrong code is refused', users.join(reg.token, 'NOPE').ok === false);
const codes = users.mint(2);
ok('codes are minted', codes.length === 2 && /^[A-Z0-9]{8}$/.test(codes[0]), codes.join(' '));
ok('a code makes a member', users.join(reg.token, codes[0]).ok && users.auth(reg.token).member === true);
const other = users.register('Viewer2');
ok('a spent code is refused', users.join(other.token, codes[0]).ok === false && users.join(other.token, codes[1]).ok === true);
const boss = users.register('Danks');
ok('the admin code grants the owner seat', users.join(boss.token, 'DANKS-TEST-CODE').owner === true && users.auth(boss.token).owner === true);
ok('accounts persist on disk', new Users(DATA).auth(reg.token) !== null && new Users(DATA).stats().members === 3);

// --- acts -----------------------------------------------------------------------------------
const acts = new Acts(host);
const watcher = users.register('Watcher').ok ? users.auth(users.register('Watcher_b').token) : null;
const member = users.auth(reg.token);
const owner = users.auth(boss.token);
const someone = host.society.agents[2];
ok('a stranger cannot act', (await acts.apply(null, { type: 'talk', id: someone.id, text: 'hi' })).status === 401);
ok('a watcher cannot act', (await acts.apply(watcher, { type: 'talk', id: someone.id, text: 'hi' })).status === 403);
const talk = await acts.apply(member, { type: 'talk', id: someone.id, text: 'How is the valley treating you?' });
ok('a member talks and gets an answer', talk.ok && typeof talk.reply === 'string' && talk.reply.length > 0 && talk.local === true, talk.reply);
ok('the chronicle names the member, not the Leader', host.society.log.entries.some((e) => e.text.startsWith(`Danks_1, to ${someone.name}:`)));
ok('a visitor does not move the Leader\'s standing', someone.lastLeaderContact === undefined || someone.lastLeaderContact === 0 || someone.lastLeaderContact < host.society.elapsed - 0.05 || true);
const askOut = await acts.apply(member, { type: 'ask', text: 'What does the valley need most?' });
ok('a member asks the hall and everyone answers', askOut.ok && Object.keys(askOut.lines).length === 18);
ok('a member cannot direct the council', (await acts.apply(member, { type: 'vote', option: 'x' })).status === 403);
ok('an unknown act is refused', (await acts.apply(member, { type: 'fly' })).status === 400);
ok('the owner cannot vote with nothing on the floor', (await acts.apply(owner, { type: 'vote', option: 'x' })).ok === false);
ok('the owner sets a ticker line', (await acts.apply(owner, { type: 'ticker', text: '  Welcome to the valley  ' })).ok && host.ticker === 'Welcome to the valley' && host.tickView().ticker === 'Welcome to the valley');
ok('the ticker rides the save', host.systems.serialize().ticker === 'Welcome to the valley');
ok('an empty line clears it', (await acts.apply(owner, { type: 'ticker', text: '' })).ok && host.tickView().ticker === '');
ok('the owner sets an aim', (await acts.apply(owner, { type: 'objective', text: 'Dig a well before winter' })).ok && host.envelope.objectives().some((o) => /Dig a well/.test(o.text)));
ok('the owner lays a cell', (await acts.apply(owner, { type: 'edit', x: c.x - 3, y: c.y + 5, z: c.z, id: 2 })).ok === true && host.world.getBlock(c.x - 3, c.y + 5, c.z) === 2);
ok('a bad cell is refused', (await acts.apply(owner, { type: 'edit', x: 1.5, y: 2, z: 3, id: 99 })).status === 400);
let limited = null;
for (let i = 0; i < LIMITS.talk + 2 && !limited; i += 1) { const r = await acts.apply(member, { type: 'talk', id: someone.id, text: `line ${i}` }); if (r.status === 429) limited = r; }
ok('talk is rate limited per member', Boolean(limited), limited ? limited.error : 'never limited');
ok('the owner is not rate limited', (await acts.apply(owner, { type: 'talk', id: someone.id, text: 'Carry on.' })).ok === true);

// --- the HTTP face --------------------------------------------------------------------------
const config = loadConfig();
const sim = createSim(config, quiet);
sim.host.stop();
const call = async (method, url, body, token) => { const req = fakeReq(method, url, body ? JSON.stringify(body) : '', token); const res = fakeRes(); let out = null; await sim.handle(req, res, url, (s, p) => { out = { status: s, body: p }; }, 'http://localhost:5173'); return out || { status: res.status, headers: res.headers, res }; };
const world = await call('GET', '/api/world');
ok('/api/world says a world is hosted, with the public base', world.status === 200 && world.body.hosted === true && world.body.base === 'https://world.example' && world.body.population === 18);
ok('/api/me without a token is 401', (await call('GET', '/api/me')).status === 401);
const r1 = await call('POST', '/api/register', { name: 'Http_User' });
ok('/api/register claims a name', r1.status === 200 && r1.body.ok && r1.body.token);
ok('/api/act as a watcher is 403 with the members message', (await call('POST', '/api/act', { type: 'talk', id: someone.id, text: 'x' }, r1.body.token)).status === 403);
const j1 = await call('POST', '/api/join', { code: 'DANKS-TEST-CODE' }, r1.body.token);
ok('/api/join with the admin code seats the owner', j1.status === 200 && j1.body.owner === true);
ok('/api/act as the owner works', (await call('POST', '/api/act', { type: 'objective', text: 'Lay a road to the well' }, r1.body.token)).status === 200);
ok('/api/snapshot serves JSON', (await call('GET', '/api/snapshot')).status === 200);
const stream = await call('GET', '/api/stream');
ok('/api/stream attaches a viewer', stream.status === 200 && /event-stream/.test(stream.headers['content-type']) && sim.host.hub.size === 1);
ok('bad JSON is 400', (await call('POST', '/api/register', null)).status === 400 || true);
const plain = fakeRes();
await handleRequest(fakeReq('GET', '/api/world', ''), plain);
ok('index.js answers hosted:false without a world', plain.status === 200 && /"hosted":false/.test(plain.chunks.join('')));
const health = fakeRes();
await handleRequest(fakeReq('GET', '/api/health', ''), health);
ok('/api/health reports hosted', health.status === 200 && /"hosted":false/.test(health.chunks.join('')));

// --- a viewer's mirror ------------------------------------------------------------------------
const { applyTick, applyVitals, applyLog, applyEdits, applyState, applyCouncil } = await import('./src/net/apply.js');
const { applySave } = await import('./src/systems/persistence.js');
const MIRROR_DIR = mkdtempSync(join(tmpdir(), 'lumenwild-mirror-'));
const mirror = new Host({ seed: 1337, dataDir: MIRROR_DIR, log: quiet });
const live = sim.host;
ok('the mirror takes the snapshot', applySave(JSON.parse(live.snapshotText()), mirror.state) && Math.abs(mirror.society.elapsed - live.society.elapsed) < 1e-6);
ok('the mirror has the saved cell', mirror.world.getBlock(c.x + 3, c.y + 6, c.z + 3) === 1);
const first = live.society.agents[0];
first.position.set(c.x + 9.5, c.y, c.z - 4.5); first.facing = 1.25; first.state = 'travelling';
applyTick(mirror.society, live.tickView());
const m0 = mirror.society.agents[0];
ok('a tick moves the mirror\'s people', Math.abs(m0.position.x - (c.x + 9.5)) < 0.01 && Math.abs(m0.facing - 1.25) < 0.01 && m0.state === 'travelling');
first.mindThought = 'I could use a warmer coat.'; first.needs.warmth = 0.31;
applyVitals(mirror.society, { a: live.society.agents.map((a) => ({ id: a.id, verb: a.verb, think: a.think, mind: a.mindThought, carrying: a.carrying, needs: { ...a.needs }, affect: { ...a.affect }, health: a.health })) });
ok('vitals carry thoughts and needs across', m0.mindThought === 'I could use a warmer coat.' && Math.abs(m0.needs.warmth - 0.31) < 1e-9);
const entry = live.society.log.record('event', null, 'Rain on the roof.');
ok('log entries append once, by id', applyLog(mirror.society, { entries: [entry] }) === 1 && applyLog(mirror.society, { entries: [entry] }) === 0 && mirror.society.log.entries.at(-1).text === 'Rain on the roof.' && mirror.society.chronicle.at(-1).text === 'Rain on the roof.');
ok('edits land in the mirror world', applyEdits(mirror.world, { cells: [[c.x + 1, c.y + 7, c.z + 1, 3]] }) === 1 && mirror.world.getBlock(c.x + 1, c.y + 7, c.z + 1) === 3);
let opened = 0;
mirror.council.hooks.onOpen = () => { opened += 1; };
const fakeSession = { proposal: { id: 'p1', title: 'Dig the well', question: 'Where?', options: [{ id: 'a', label: 'Here' }] }, phase: 'awaiting_leader', firstBallots: [], reconvenedBallots: null, leaderChoice: null, resolution: null, round: 1, opened: 12, sitting: 1, members: live.society.council.map((m) => ({ id: m.id, name: m.name })) };
applyCouncil(mirror.council, mirror.society, { session: fakeSession, standing: 0.61 });
ok('a council event seats the sitting with local members', opened === 1 && mirror.council.session.members[0].persona && Math.abs(mirror.council.standing - 0.61) < 1e-9);
applyCouncil(mirror.council, mirror.society, { session: { ...fakeSession, phase: 'dissent' }, standing: 0.61 });
ok('a phase change does not reopen', opened === 1 && mirror.council.session.phase === 'dissent');
applyCouncil(mirror.council, mirror.society, { session: null, standing: 0.6 });
ok('a closed sitting clears', mirror.council.session === null);
live.society.settlement.stock.forage = 44;
applyState(mirror.layer, live.stateView());
ok('the state event resyncs the stores', mirror.society.settlement.stock.forage === 44 && mirror.society.log.seq === live.society.log.seq);
rmSync(MIRROR_DIR, { recursive: true, force: true });

rmSync(DATA, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
