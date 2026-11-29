/**
 * @file Headless checks for the broadcast's panels: the cast card, the
 * chronicle log and the valley updates strip. Run with `node panels-verify.mjs`;
 * exits non-zero on any failure.
 */
import * as THREE from 'three';

// A DOM small enough for canvas faces, portraits and the three panels.
const fakeNode = (tag) => {
  const classes = new Set();
  const node = {
    tag, className: '', textContent: '', hidden: false, children: [], dataset: {}, style: {}, parentNode: null,
    scrollTop: 0, get scrollHeight() { return node.children.length * 10; },
    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); return classes.has(c); },
      contains: (c) => classes.has(c) },
    append: (...kids) => { for (const k of kids) { k.parentNode = node; node.children.push(k); } },
    replaceChildren: () => { node.children = []; },
    removeChild: (k) => { node.children = node.children.filter((c) => c !== k); k.parentNode = null; },
    get firstChild() { return node.children[0] || null; },
    remove() { if (node.parentNode) node.parentNode.removeChild(node); },
    setAttribute() {}, removeAttribute() {}, addEventListener() {}, removeEventListener() {},
    querySelector: (sel) => { const cls = sel.replace(/^\./, ''); const walk = (n) => { for (const c of n.children) { if (String(c.className).split(' ').includes(cls)) return c; const d = walk(c); if (d) return d; } return null; }; return walk(node); },
    getContext: () => ({
      fillRect() {}, fillText() {}, drawImage() {}, beginPath() {}, arc() {}, fill() {}, stroke() {},
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      set fillStyle(v) {}, set font(v) {}, set textAlign(v) {}, set textBaseline(v) {}, set strokeStyle(v) {},
    }),
    toDataURL: () => '',
  };
  return node;
};
globalThis.document = { createElement: fakeNode, body: fakeNode('body'), documentElement: fakeNode('html'), addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' };
globalThis.window = { location: { host: 'lumenwild.test' }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { surfaceHeight } = await import('./src/world/generator.js');
const { Relations } = await import('./src/agents/relations.js');
const { NEEDS } = await import('./src/agents/needs.js');
const { CastCard } = await import('./src/broadcast/castCard.js');
const { LogPanel, ROW_CAP, clockOf } = await import('./src/broadcast/logPanel.js');
const { Strip, SHOW_FOR, STALE_AFTER, stockLine, herdLine } = await import('./src/broadcast/strip.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };
const texts = (node, cls) => { const out = []; const walk = (n) => { for (const c of n.children) { if (String(c.className).split(' ').includes(cls)) out.push(c); walk(c); } }; walk(node); return out; };

// --- a valley --------------------------------------------------------------
const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const GROUND = surfaceHeight(1337, 0, 0) + 1;
const society = new Society(world, scene, { x: 0, y: GROUND, z: 0 });
const relations = new Relations(society);
society.relations = relations;
const [a, b, c] = society.agents;
society.elapsed = 4000;
for (const p of society.agents) { p.plan = { working: true, sleep: false }; p.state = 'acting'; p.verb = 'gathering'; }

// --- the cast card -----------------------------------------------------------
const root = fakeNode('div');
const cast = new CastCard(root, society, { relations: () => relations });
ok('the card starts hidden', !cast.node.classList.contains('is-on'));
a.needs.energy = 0.25; a.affect.excitement = 0.8; a.health = 0.6; a.carrying = { key: 'timber', amount: 3 };
a.mindThought = 'The wall will not raise itself.';
a.notes.push({ about: b.id, text: 'always near the store when the work is done', t: 10 });
a.contribution = { timber: 12, stone: 4, forage: 9, grain: 1 };
cast.show([a.id]);
ok('one person shows', cast.node.classList.contains('is-on') && cast.ids.length === 1);
const names = texts(cast.node, 'cast-name').map((n) => n.textContent);
ok('with their name and epithet', names[0] === a.name && texts(cast.node, 'cast-epithet')[0].textContent === a.persona.epithet, `${names[0]} · ${texts(cast.node, 'cast-epithet')[0].textContent}`);
const card = cast.cards.get(a.id);
ok('needs bars are percentages', card.needBars.energy.style.width === '25%' && NEEDS.every((k) => /%$/.test(card.needBars[k].style.width)), card.needBars.energy.style.width);
ok('feelings bars follow affect', card.feelBars.excitement.style.width === '80%');
ok('health shows when hurt', card.healthNode.hidden === false && card.health.style.width === '60%');
ok('the doing line reads verb and load', card.doing.textContent === 'gathering, carrying 3 timber', card.doing.textContent);
ok('the thought is on the card', card.thought.textContent === 'The wall will not raise itself.');
ok('a note names who it is about', card.noteRows[0].hidden === false && card.noteRows[0].textContent.startsWith(b.name.split(' ')[0] + ':'), card.noteRows[0].textContent);
ok('unused note rows stay hidden', card.noteRows[1].hidden === true && card.noteRows[2].hidden === true);
ok('contributions: the top three', card.brought.textContent === 'brought in 12 timber, 9 forage, 4 stone', card.brought.textContent);
a.health = 1; a.carrying = null; a.needs.energy = 0.5;
cast.refresh(1);
ok('refresh rewrites only what changed', card.healthNode.hidden === true && card.needBars.energy.style.width === '50%' && card.doing.textContent === 'gathering');
relations.partners[a.id] = b.id; relations.partners[b.id] = a.id;
relations.rivalries[[a.id, c.id].sort().join(':')] = { since: 0, arguments: 2 };
cast.refresh(2);
ok('partner and rivals read from relations', /partner of/.test(card.bond.textContent) && /at odds with/.test(card.bond.textContent), card.bond.textContent);
cast.show([a.id, b.id], 'partners, three days');
ok('two people show with the line between', cast.ids.length === 2 && cast.between.textContent === 'partners, three days' && texts(cast.node, 'cast-name').length === 2);
ok('cards are built once and reused', cast.cards.size === 2 && cast.cards.get(a.id) === card);
cast.show([b.id, a.id]);
ok('a reordered pair is rebuilt in order', texts(cast.node, 'cast-name')[0].textContent === b.name && cast.between.textContent === '');
cast.show([]);
ok('an empty list hides the card', !cast.node.classList.contains('is-on'));
cast.show(['nobody', a.id]);
ok('unknown ids are ignored', cast.ids.length === 1 && cast.ids[0] === a.id);
cast.dispose();
ok('dispose empties the card', cast.cards.size === 0 && cast.ids.length === 0);

// --- the log -------------------------------------------------------------------
ok('clockOf keeps the time', clockOf('Day 2 · 14:05') === '14:05');
const root2 = fakeNode('div');
const log = new LogPanel(root2, society);
society.log.record('thought', a.id, 'I should check the store.', { phase: 'muse' });
society.log.record('work', b.id, `${b.name} brought 3 timber to the store.`, {});
society.log.record('social', a.id, `${a.name} lingers with ${b.name}.`, { phase: 'court', about: b.id });
society.log.record('council', null, 'The council sits.', {});
society.log.record('build', null, 'The well stands.', {});
society.log.record('event', c.id, `${c.name} is hurt in a fall.`, { phase: 'injury' });
society.log.record('need', c.id, `${c.name} is starving.`, {});
const added = log.refresh([a.id]);
ok('every kind lands as a row, thoughts included', added === 7 && log.rows.length === 7, `${added}`);
ok('rows carry their kind', log.rows.map((r) => r.node.dataset.kind).join(',') === 'thought,work,social,council,build,event,need');
ok('rows name the person or the valley', texts(log.rows[0].node, 'blog-who')[0].textContent === a.name && texts(log.rows[3].node, 'blog-who')[0].textContent === 'the valley');
ok('the time is the clock only', /^\d\d:\d\d$/.test(texts(log.rows[0].node, 'blog-time')[0].textContent), texts(log.rows[0].node, 'blog-time')[0].textContent);
ok('the subject is highlighted', log.rows[0].node.classList.contains('is-subject') && log.rows[2].node.classList.contains('is-subject') && !log.rows[1].node.classList.contains('is-subject'));
ok('nothing new adds nothing', log.refresh([b.id]) === 0);
ok('the highlight moves with the subject', log.rows[1].node.classList.contains('is-subject') && !log.rows[0].node.classList.contains('is-subject'));
ok('the list scrolled to the bottom', log.list.scrollTop === log.list.scrollHeight);
for (let i = 0; i < 80; i += 1) society.log.record('work', a.id, `line ${i}`, {});
log.refresh([]);
ok('rows are capped', log.rows.length === ROW_CAP && log.list.children.length === ROW_CAP, `${log.rows.length}`);
ok('the oldest rows went first', texts(log.rows[log.rows.length - 1].node, 'blog-text')[0].textContent === 'line 79');
society.log.restore({ seq: 2, entries: [{ id: 1, t: 10, who: b.id, kind: 'event', text: 'After the snapshot.' }, { id: 2, t: 11, who: null, kind: 'build', text: 'A rebuilt world.' }] });
log.refresh([]);
ok('ids going backwards rebuild the list', log.rows.length === 2 && texts(log.rows[0].node, 'blog-text')[0].textContent === 'After the snapshot.', `${log.rows.length}`);
log.dispose();
ok('dispose empties the log', log.rows.length === 0);

// --- the strip -----------------------------------------------------------------
ok('stockLine: top four, by amount', stockLine({ forage: 2, timber: 12, stone: 4, lumen: 0, grain: 7, meat: 3 }) === 'timber 12 · grain 7 · stone 4 · meat 3');
ok('herdLine reads counts', herdLine({ chicken: 6, goat: 3, wolf: 0 }) === 'hens 6 · goats 3');
ok('herdLine passes a summary string through', herdLine('6 chickens · 3 goats') === '6 chickens · 3 goats');
ok('herdLine with nothing is empty', herdLine(null) === '');
const root3 = fakeNode('div');
society.settlement.stock.timber = 12; society.settlement.stock.stone = 4;
let viewers = 5;
const strip = new Strip(root3, society, { fauna: () => ({ chicken: 6 }), viewers: () => viewers });
strip.refresh(0);
ok('the calm fallback reads the store', /The store holds timber 12 · stone 4/.test(strip.text.textContent), strip.text.textContent);
ok('the stats line has day, people, the festival, store, morale, herds, viewers', /^Day \d+ · \d\d:\d\d · 18 people · (Lumenwild Festival night \d of 7|festival in \d+ days?) · timber 12 · stone 4 · morale \w+ · hens 6 · 5 watching$/.test(strip.stats.textContent), strip.stats.textContent);
ok('a change is fresh for a moment', strip.node.classList.contains('is-fresh'));
strip.refresh(1);
ok('and settles', !strip.node.classList.contains('is-fresh'));
strip.push({ text: 'Vashti has been out past the North Grove for three hours.', who: a.id, kind: 'away', at: 1, priority: 2 });
strip.push({ text: 'The store took 9 grain this hour.', who: null, kind: 'harvest', at: 2, priority: 1 });
strip.push({ text: 'Grit and Odo come to blows.', who: c.id, kind: 'fight', at: 3, priority: 5 });
strip.push({ text: 'Grit and Odo come to blows.', who: c.id, kind: 'fight', at: 3, priority: 5 });
ok('duplicates are not queued twice', strip.queue.length === 3);
strip.refresh(2);
ok('the fallback holds its turn', /The store holds/.test(strip.text.textContent));
strip.refresh(SHOW_FOR + 0.1);
ok('the most pressing headline goes up first', strip.text.textContent === 'Grit and Odo come to blows.', strip.text.textContent);
strip.refresh(SHOW_FOR * 2 + 0.2);
ok('then the next by priority', /North Grove/.test(strip.text.textContent), strip.text.textContent);
strip.refresh(SHOW_FOR * 2 + 1 + STALE_AFTER);
ok('a headline that waited too long is dropped', strip.queue.length === 0 && !/9 grain/.test(strip.text.textContent), strip.text.textContent);
const t0 = SHOW_FOR * 2 + 1 + STALE_AFTER;
const seen = new Set();
for (let i = 0; i < 4; i += 1) { strip.refresh(t0 + (i + 1) * (SHOW_FOR + 0.1)); seen.add(strip.text.textContent); }
ok('with nothing queued the calm lines rotate', seen.size >= 3, `${seen.size} distinct`);
viewers = 0; strip.refresh(t0 + 60);
ok('no viewers, no watching count', !/watching/.test(strip.stats.textContent));
strip.dispose();
ok('dispose empties the queue', strip.queue.length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
