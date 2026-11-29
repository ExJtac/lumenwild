/**
 * @file Headless checks for the observatory: the audit log, the day's
 * metrics and people, the dossier and its texts, the report store and
 * route, the narrator (stubbed and template), the mailer (stubbed fetch)
 * and the daily clock (fake time). No network, no browser, no model.
 * Run: `node observatory-verify.mjs`.
 */
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DATA = mkdtempSync(join(tmpdir(), 'lumenwild-obs-'));
process.env.DATA_DIR = DATA;
process.env.OPENROUTER_API_KEY = '';
process.env.HOST_SIM = '0';
process.env.HF_LOCAL = '0';
process.env.RESEND_API_KEY = '';
process.env.REPORT_HOUR = '12';

const { Host } = await import('./server/sim/host.js');
const { Audit, dayKey } = await import('./server/sim/audit.js');
const { measureDay, gini, stats } = await import('./server/sim/metrics.js');
const { buildDossier, notableEvents } = await import('./server/sim/dossier.js');
const { toMarkdown, toCsv, toWorldCsv, changes } = await import('./server/sim/dossierText.js');
const { ReportStore } = await import('./server/sim/reportStore.js');
const { isReportRoute, serveReports } = await import('./server/routes/reportRoute.js');
const { narrate, templateNarrative, buildNarratePrompt } = await import('./server/sim/narrate.js');
const { sendReport, markdownToHtml } = await import('./server/sim/mailer.js');
const { Daily } = await import('./server/sim/daily.js');
const { createSim } = await import('./server/routes/sim.js');
const { loadConfig } = await import('./server/config.js');
const { secondsUntilDawn, bedFor, tiredFactor, RECOVER } = await import('./src/agents/rest.js');
const { allPlaces, octantOf } = await import('./src/world/places.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const quiet = () => {};
const fakeRes = () => ({ status: 0, headers: null, chunks: [], writeHead(s, h) { this.status = s; this.headers = h; }, write(t) { this.chunks.push(t); return true; }, end(t) { if (t) this.chunks.push(t); this.writableEnded = true; }, on() {} });

// --- a world to observe, ticked through a stretch of life ----------------------------------
const host = new Host({ seed: 1337, dataDir: DATA, log: quiet });
let now = Date.now(); host.last = now;
for (let i = 0; i < 400; i += 1) { now += 250; host.tick(now); }
ok('the host ran without faults', host.errors === 0 && host.society.elapsed > 10, `elapsed ${host.society.elapsed.toFixed(1)}`);

// --- rest -------------------------------------------------------------------------------------
ok('dawn is 6 hours from midnight and 0 by day', Math.abs(secondsUntilDawn(0) - 360) < 1e-9 && secondsUntilDawn(0.5) === 0 && Math.abs(secondsUntilDawn(0.8) - 648) < 1e-9);
ok('the tired walk slower', tiredFactor({ needs: { energy: 0 } }) === 0.7 && tiredFactor({ needs: { energy: 1 } }) === 1);
ok('a night fills the tank', RECOVER.sleep * 480 >= 0.999);
const a0 = host.society.agents[0];
ok('a bed is a standable cell', (() => { const b = bedFor(a0, host.society.settlement, 0); return Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.z); })());
ok('energy no longer drains in minutes', host.society.agents.every((a) => a.needs.energy > 0.2), host.society.agents.map((a) => a.needs.energy.toFixed(2)).join(' '));

// --- places -------------------------------------------------------------------------------------
const places = allPlaces({ world: host.world, settlement: host.society.settlement, treasure: host.town.treasure });
ok('places name the hearth, the clearing and the cairns', places.some((p) => p.kind === 'hearth') && places.some((p) => p.kind === 'clearing') && places.filter((p) => p.kind === 'cairn').length >= 2, places.map((p) => p.name).join(', '));
ok('groves are found in the forest ring', places.some((p) => p.kind === 'grove'), places.filter((p) => p.kind === 'grove').map((p) => `${p.name} ${p.count}`).join(', '));
ok('octants go clockwise from north', octantOf(0, -1) === 0 && octantOf(1, 0) === 2 && octantOf(0, 1) === 4 && octantOf(-1, 0) === 6);

// --- audit ----------------------------------------------------------------------------------------
let clock = Date.UTC(2026, 8, 14, 3, 0, 0);
const audit = new Audit({ dataDir: DATA, keepDays: 2, now: () => clock });
audit.record('http', { method: 'GET', url: '/api/world', status: 200, ms: 3, ip: '10.0.0.1' });
audit.record('http', { method: 'POST', url: '/api/act', status: 429, ms: 1, ip: '10.0.0.1', user: 'Danks' });
audit.record('act', { type: 'talk', user: 'Danks', ok: true, status: 200 });
audit.record('auth', { event: 'register', name: 'Danks', ip: '10.0.0.2', ok: true });
const line = audit.record('http', { url: '/x', status: 500, ip: '10.0.0.1' });
ok('addresses are hashed and stable within a boot', /^[0-9a-f]{12}$/.test(line.ip) && line.ip === audit.hashIp('10.0.0.1') && line.ip !== audit.hashIp('10.0.0.2'));
ok('nothing is on disk before a flush', !existsSync(audit.file(dayKey(clock))));
ok('flush writes the day file', audit.flush() === 5 && readFileSync(audit.file(dayKey(clock)), 'utf8').split('\n').filter(Boolean).length === 5);
const s = audit.summary(dayKey(clock));
ok('summary counts kinds, statuses, acts, users and addresses', s.kinds.http === 3 && s.statuses['2xx'] === 1 && s.statuses['429'] === 1 && s.statuses['5xx'] === 1 && s.acts.talk === 1 && s.users.includes('Danks') && s.distinctIps === 1 && s.topIps[0].requests === 3 && s.auth.register === 1, JSON.stringify(s.statuses));
clock += 3 * 86_400_000;
audit.record('host', { event: 'later' }); audit.flush();
ok('retention drops old day files', audit.sweep() === 1 && !existsSync(audit.file(dayKey(clock - 3 * 86_400_000))));
audit.tick(700);
ok('a usage snapshot lands on the model clock', audit.read(dayKey(clock)).some((l) => l.kind === 'model'));

// --- journal ----------------------------------------------------------------------------------------
const { Journal } = await import('./server/sim/journal.js');
let jclock = Date.UTC(2026, 8, 14, 23, 50, 0);
const journal = new Journal({ dataDir: DATA, keepDays: 2, now: () => jclock });
journal.append({ id: 1, t: 10, who: 'vashti', kind: 'work', text: 'late line' });
jclock += 20 * 60_000;
journal.append({ id: 2, t: 20, who: null, kind: 'event', text: 'early line' });
journal.flush();
ok('journal spans day files and reads since a time', journal.read('2026-09-14').length === 1 && journal.read('2026-09-15').length === 1 && journal.since(jclock - 60 * 60_000).length === 2 && journal.since(jclock - 60_000).length === 1);
ok('journal lines carry wall time beside the valley\'s', journal.read('2026-09-15')[0].at === jclock && journal.read('2026-09-15')[0].t === 20);
host.logListeners.push((e) => journal.append(e));
host.society.record('Listened line.');
journal.flush();
ok('the host hands every chronicle line to the journal', journal.read(dayKey(jclock)).some((e) => e.text === 'Listened line.'));
ok('a dossier built from journal entries says so', buildDossier(host, { date: '2026-09-15', sinceElapsed: -1, entries: journal.since(0) }).source === 'journal');

// --- metrics, people, dossier ---------------------------------------------------------------------
ok('gini and stats behave', gini([1, 1, 1, 1]) === 0 && gini([0, 0, 0, 10]) > 0.7 && gini([]) === 0 && stats([1, 3]).mean === 2 && stats([]).mean === 0);
const entries = host.society.log.entries;
const day = measureDay(host, entries);
ok('measureDay returns finite numbers and bounded indices', Object.values(day.indices).every((v) => Number.isFinite(v)) && day.indices.contributionGini >= 0 && day.indices.contributionGini <= 1 && day.world.population === 18 && typeof day.needs.energy.mean === 'number');
const dossier = buildDossier(host, { date: '2026-09-14', sinceElapsed: -1, audit });
ok('the dossier has 18 people with the documented fields', dossier.people.length === 18 && dossier.people.every((p) => typeof p.morale === 'number' && p.needs && p.affect && Array.isArray(p.quotes) && p.relationships));
ok('the dossier carries events, decisions, usage and the audit summary', dossier.events.notable.length > 0 && Array.isArray(dossier.decisions) && dossier.usage && dossier.audit && dossier.audit.date === '2026-09-14' && dossier.elapsedEnd === host.society.elapsed);
const later = buildDossier(host, { date: '2026-09-15', sinceElapsed: host.society.elapsed });
ok('sinceElapsed leaves a fresh dossier with no entries', later.counts.entries === 0 && later.events.notable.length === 0);
ok('notable events skip thoughts and cap at 40', notableEvents(entries).every((e) => e.kind !== 'thought') && notableEvents(entries).length <= 40);
dossier.narrative = 'A quiet day.'; dossier.hypotheses = ['H1', 'H2', 'H3']; dossier.thread = ['t1', 't2', 't3'];
const md = toMarkdown(dossier, null);
ok('markdown has the headline, every person, the indices and the thread', md.startsWith('# Lumenwild — day') && dossier.people.every((p) => md.includes(`### ${p.name}`)) && md.includes('| contributionGini |') && md.includes('## X thread') && md.includes('A quiet day.'));
const csv = toCsv(dossier);
ok('people csv parses to 18 numeric rows', csv.split('\n').length === 19 && csv.split('\n')[1].split(',').length === csv.split('\n')[0].split(',').length);
ok('world csv is a header and one row', toWorldCsv(dossier).split('\n').length === 2);
const prevLike = JSON.parse(JSON.stringify(dossier)); prevLike.world.stone = (prevLike.world.stone || 0) + 22;
ok('changes since yesterday are listed', changes(dossier, prevLike).some((c) => c.startsWith('stone')));

// --- store and route -------------------------------------------------------------------------------
const store = new ReportStore(DATA);
ok('store saves and reads back', store.save('2026-09-14', { json: JSON.stringify(dossier), md, csv }) && store.read('2026-09-14', 'md') === md && store.latest() === '2026-09-14' && store.list()[0].bytes > 0);
ok('store refuses a bad date or extension', !store.save('../evil', { json: '', md: '', csv: '' }) && store.read('2026-09-14', 'exe') === null);
ok('the cursor round-trips', (() => { store.setLast({ date: '2026-09-14', elapsedEnd: 5 }); return store.last().elapsedEnd === 5; })());
const route = (url) => { const res = fakeRes(); let out = null; serveReports(store, url, res, (st, p) => { out = { status: st, body: p }; }, 'http://x'); return out || { status: res.status, headers: res.headers, text: res.chunks.join('') }; };
ok('route lists and serves md, json, csv, and 404s', isReportRoute('/api/reports') && isReportRoute('/api/report/2026-09-14.md') && !isReportRoute('/api/world') && route('/api/reports').body.latest === '2026-09-14' && /markdown/.test(route('/api/report/2026-09-14.md').headers['content-type']) && route('/api/report/2026-09-14.json').status === 200 && route('/api/report/2026-09-14.csv').status === 200 && route('/api/report/2026-09-15.md').status === 404 && route('/api/report/../x.md').status === 404);

// --- narrator ----------------------------------------------------------------------------------------
const tpl = templateNarrative(dossier);
ok('the template narrative names the day and gives 3 hypotheses and a thread', tpl.narrative.includes(`Day ${dossier.day}`) && tpl.hypotheses.length === 3 && tpl.thread.length >= 3);
ok('the prompt hands the model people, decisions and definitions', buildNarratePrompt(dossier).includes(dossier.people[0].name) && buildNarratePrompt(dossier).includes('contributionGini'));
const good = await narrate(dossier, { request: async () => 'Sure! {"narrative": "' + 'x'.repeat(120) + '", "hypotheses": ["a", "b", "c"], "thread": ["1", "2", "3", "4"]}' });
ok('a model reply is parsed', !good.local && good.narrative.length === 120 && good.hypotheses[2] === 'c' && good.thread.length === 4);
const bad = await narrate(dossier, { request: async () => null });
ok('a failed model falls back to the template', bad.local && bad.hypotheses.length === 3);

// --- mailer -------------------------------------------------------------------------------------------
ok('markdown renders to html', /<h1>/.test(markdownToHtml('# T\n\nbody **b**\n\n- one\n\n| a |')) && /<ul><li>one<\/li><\/ul>/.test(markdownToHtml('- one')));
const calls = [];
const fetchOk = async (url, init) => { calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization }); return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) }; };
const sent = await sendReport({ key: 'k', to: 'a@b.c', from: 'v@d.e', subject: 'S', markdown: '# hi', attachments: [{ filename: 'x.json', content: '{}' }], fetchImpl: fetchOk });
ok('mail is sent through Resend with a base64 attachment', sent.ok && sent.id === 'em_1' && calls[0].url.includes('resend.com') && calls[0].body.attachments[0].content === Buffer.from('{}').toString('base64') && calls[0].auth === 'Bearer k' && calls[0].body.to[0] === 'a@b.c');
let n = 0;
const fetchRetry = async () => { n += 1; return n === 1 ? { ok: false, status: 429, json: async () => ({ message: 'slow' }) } : { ok: true, status: 200, json: async () => ({ id: 'em_2' }) }; };
ok('a 429 is retried once', (await sendReport({ key: 'k', to: 'a', from: 'b', subject: 's', markdown: 'm', fetchImpl: fetchRetry })).id === 'em_2' && n === 2);
ok('a 401 is not retried', (await sendReport({ key: 'k', to: 'a', from: 'b', subject: 's', markdown: 'm', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ message: 'no' }) }) })).status === 401);
ok('no key means no send', (await sendReport({ key: '', to: 'a', from: 'b', subject: 's', markdown: 'm', fetchImpl: fetchOk })).error === 'no key or address');

// --- the daily clock ------------------------------------------------------------------------------------
let fakeNow = Date.UTC(2026, 8, 15, 11, 0, 0);
const mails = [];
const store2 = new ReportStore(mkdtempSync(join(tmpdir(), 'lumenwild-obs2-')));
const daily = new Daily(host, { config: { reportHour: 12, resendKey: 'k', reportTo: 'a@b', reportFrom: 'c@d' }, store: store2, audit, log: quiet, now: () => fakeNow, narrator: async (d) => ({ narrative: 'N'.repeat(100), hypotheses: ['h'], thread: ['t', 't', 't'] }), mail: async (m) => { mails.push(m); return { ok: true, status: 200, id: 'x' }; } });
daily.tick(61);
ok('before the hour nothing fires', mails.length === 0);
fakeNow = Date.UTC(2026, 8, 15, 12, 5, 0);
daily.tick(61); await new Promise((r) => setTimeout(r, 50));
ok('past the hour the report fires once, saves and mails with four attachments', mails.length === 1 && mails[0].attachments.length === 4 && store2.read('2026-09-15', 'md') && store2.last().date === '2026-09-15', `${mails.length} mails`);
daily.tick(61); await new Promise((r) => setTimeout(r, 20));
ok('the same day does not fire twice', mails.length === 1);
fakeNow = Date.UTC(2026, 8, 16, 12, 5, 0);
daily.tick(61); await new Promise((r) => setTimeout(r, 50));
ok('the next day fires again with a cursor from the last', mails.length === 2 && store2.last().date === '2026-09-16');
ok('runNow forces a report', (await daily.runNow()).ok === true && mails.length === 3);
ok('status reports configured and last', daily.status().configured && daily.status().lastDate === '2026-09-16');

// --- through the HTTP face ------------------------------------------------------------------------------
const sim = createSim(loadConfig(), quiet);
sim.host.stop();
const req = (method, url, body, token) => ({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, socket: { remoteAddress: '127.0.0.1' }, on(evt, fn) { if (evt === 'data' && body) fn(Buffer.from(body)); if (evt === 'end') setImmediate(fn); } });
const call = async (method, url, body, token) => { const res = fakeRes(); let out = null; await sim.handle(req(method, url, body ? JSON.stringify(body) : '', token), res, url, (st, p) => { out = { status: st, body: p }; }, 'http://localhost:5173'); return out || { status: res.status, headers: res.headers, text: res.chunks.join('') }; };
ok('/api/reports answers through the sim', (await call('GET', '/api/reports')).status === 200);
const reg = await call('POST', '/api/register', { name: 'Obs_User' });
await call('POST', '/api/join', { code: 'DANKS-TEST-CODE' }, reg.body.token);
const world = await call('GET', '/api/world');
ok('/api/world reports the observatory', world.body.report && typeof world.body.report.configured === 'boolean');
sim.observatory.audit.flush();
const today = sim.observatory.audit.summary(dayKey());
ok('requests and sign-ins are in the audit log', today.kinds.http >= 3 && today.auth.register === 1);
ok('a watcher act is audited as refused', (await call('POST', '/api/act', { type: 'talk', id: 'vashti', text: 'x' }, reg.body.token)).status === 403 && (sim.observatory.audit.flush(), sim.observatory.audit.read(dayKey()).some((l) => l.kind === 'act' && l.status === 403)));
sim.shutdown();
try { rmSync(DATA, { recursive: true, force: true, maxRetries: 3 }); } catch { /* a temp dir left behind is not a failure */ }
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
