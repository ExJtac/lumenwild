/** Headless checks for the ledger: decisions measured, horizons, deltas, the cap, saves, the panel, and the systems wiring. */
import * as THREE from 'three';

// Minimal DOM: a canvas stub for body.js, and a small element tree for the panels.
const ctx2d = {
  fillRect(){}, fillText(){}, drawImage(){}, beginPath(){}, arc(){}, fill(){}, stroke(){}, putImageData(){},
  createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}), getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
  set fillStyle(v){}, set font(v){}, set textAlign(v){}, set textBaseline(v){}, set strokeStyle(v){},
};
class FakeElement {
  constructor(tag) {
    this.tag = tag; this.children = []; this.parent = null; this.className = ''; this.hidden = false; this.type = '';
    this.title = ''; this.dataset = {}; this.attrs = {}; this.handlers = {}; this.text = ''; this.width = 0; this.height = 0; this.disabled = false;
    this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    const node = this;
    this.classList = {
      add: (c) => { if (!node.classList.contains(c)) node.className = `${node.className} ${c}`.trim(); },
      remove: (c) => { node.className = node.className.split(/\s+/).filter((x) => x !== c).join(' '); },
      toggle: (c, on) => (on ? node.classList.add(c) : node.classList.remove(c)),
      contains: (c) => node.className.split(/\s+/).includes(c),
    };
  }
  getContext() { return ctx2d; }
  append(...nodes) { for (let n of nodes) { if (typeof n === 'string') { const t = new FakeElement('#text'); t.text = n; n = t; } n.parent = this; this.children.push(n); } }
  prepend(n) { n.parent = this; this.children.unshift(n); }
  insertAdjacentElement(where, n) { const p = this.parent; if (!p) return null; n.remove(); n.parent = p; const i = p.children.indexOf(this); p.children.splice(where === 'afterend' ? i + 1 : i, 0, n); return n; }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; } }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
  click() { for (const fn of this.handlers.click || []) fn(); }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text; }
  set textContent(v) { this.text = String(v); for (const c of this.children) c.parent = null; this.children = []; }
  find(cls) { for (const c of this.children) { if (c.classList.contains(cls)) return c; const d = c.find(cls); if (d) return d; } return null; }
  findAll(cls, out = []) { for (const c of this.children) { if (c.classList.contains(cls)) out.push(c); c.findAll(cls, out); } return out; }
}
globalThis.document = { createElement: (tag) => new FakeElement(tag) };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { Council } = await import('./src/council/council.js');
const { Envelope, STATUS } = await import('./src/council/envelope.js');
const { Ledger, CAPACITY, HORIZONS, KIND, chips, chipTone } = await import('./src/council/ledger.js');
const { LedgerPanel } = await import('./src/ui/ledgerPanel.js');
const { moraleWord } = await import('./src/council/assembly.js');
const { shortDate } = await import('./src/systems/calendar.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };
const last = (ledger) => ledger.records[ledger.records.length - 1];

const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
for (let i = 0; i < 60; i += 1) society.update(1 / 30, 0.5, new THREE.Vector3(0, 70, 0));
society.elapsed = society.log.daySeconds + 600;
const envelope = new Envelope(society, {});
society.envelope = envelope;
const ledger = new Ledger(society, { envelope });
const council = new Council(society, { onResolved: (s) => ledger.onCouncil(s) });
const stock = society.settlement.stock;

// --- measure ---------------------------------------------------------------------
{
  const m = ledger.measure();
  const keys = ['food', 'timber', 'stone', 'lumen', 'stockTotal', 'morale', 'built', 'queued', 'population', 'jailed', 'health', 'hope'];
  ok('a measurement has every field', keys.every((k) => typeof m[k] === 'number' && Number.isFinite(m[k])), Object.keys(m).join(','));
  ok('a measurement reads the settlement', m.population === 18 && m.jailed === 0 && m.built === society.settlement.built.size && m.queued === society.settlement.queue.length && m.stone === stock.stone && m.food >= stock.forage, `pop ${m.population} built ${m.built} queued ${m.queued} stone ${m.stone}`);
  ok('means are in 0..1', m.morale >= 0 && m.morale <= 1 && m.health >= 0 && m.health <= 1 && m.hope >= 0 && m.hope <= 1, `morale ${m.morale} health ${m.health} hope ${m.hope}`);
  const total = Object.values(stock).reduce((s, v) => s + v, 0);
  ok('stockTotal sums the whole store', Math.abs(m.stockTotal - total) < 1e-9, `${m.stockTotal}`);
  const bare = new Ledger(society, {});
  ok('without an envelope morale is mean belonging', Math.abs(bare.measure().morale - society.agents.reduce((s, a) => s + a.needs.belonging, 0) / 18) < 0.001);
}

// --- council records ---------------------------------------------------------------
const tpl = { id: 'ledger-matter', title: 'A quiet matter', question: 'Decide it.', options: [{ id: 'a', label: 'Leave it', detail: '' }, { id: 'b', label: 'Act on it', detail: '' }] };
{
  council.open(tpl, 0.9);
  council.castLeaderVote('b');
  if (council.session.phase === 'dissent') council.resolveDissent('overrule');
  const s = council.session;
  const r = last(ledger);
  ok('a resolved sitting is written down', s.phase === 'resolved' && r && r.kind === KIND.COUNCIL && r.title === 'A quiet matter', r ? `${r.kind}: ${r.title}` : 'no record');
  ok('the record measures before and waits on after', r.before && typeof r.before.stone === 'number' && Array.isArray(r.after) && r.after.length === 0 && r.t === society.elapsed);
  ok('the Leader decided and the enacted option is named', r.by.name === 'the Leader' && r.by.id === null && r.detail.includes(`“${s.enacted.label}”`) && /1st sitting/.test(r.detail), r.detail);
  const against = s.reconvenedBallots.filter((b) => b.choice !== s.enacted.id).map((b) => s.members.find((m) => m.id === b.id).name);
  ok('who held out is who voted against what carried', r.who.map((w) => w.name).join(',') === against.join(',') && (!against.length || r.detail.includes(`held out: ${against.join(', ')}`)), against.join(', ') || 'nobody held out');
  ok('holdouts carry ids for the Life panel', r.who.every((w) => society.byId(w.id) && society.byId(w.id).name === w.name));

  council.cooldowns.clear();
  council.open(tpl, 0.9);
  for (let i = 0; i < 400 && council.busy; i += 1) council.update(1);
  const r2 = last(ledger);
  ok('silence: the council decided, at the 2nd sitting', council.session.outcome === 'adjourned' && r2.by.name === 'the council' && /carried by the council alone at the 2nd sitting/.test(r2.detail), r2.detail);

  const stub = {
    proposal: { id: 'p1', title: 'Dig the well', options: [{ id: 'a', label: 'Here' }, { id: 'b', label: 'There' }] },
    outcome: 'overruled', enacted: { id: 'a', label: 'Here' }, sitting: 3,
    reconvenedBallots: [{ id: 'vashti', choice: 'b' }, { id: 'odo', choice: 'a' }],
    members: [{ id: 'vashti', name: 'Vashti' }, { id: 'odo', name: 'Odo' }],
  };
  const r3 = ledger.onCouncil(stub);
  ok('a mirror-shaped session records the same way', r3.detail === '“Here” enacted over the council at the 3rd sitting; held out: Vashti' && r3.who.length === 1 && r3.who[0].id === 'vashti', r3.detail);
  ok('a session without a proposal is ignored', ledger.onCouncil(null) === null && ledger.onCouncil({}) === null);
}

// --- envelope records --------------------------------------------------------------
{
  const proposer = society.agents.find((a) => !a.council);
  envelope.hooks.onSettled = (item) => ledger.onEnvelope(item);
  const item = envelope.propose(proposer, { title: 'Raise a watchtower on the ridge', detail: 'Stone, two high.', major: true });
  envelope.approve(item.id);
  const r = last(ledger);
  ok('an approval is an envelope record by the Leader', r.kind === KIND.ENVELOPE && r.title === item.title && r.by.name === 'the Leader' && r.detail === `approved ${proposer.name}'s major proposal`, r.detail);
  ok('the proposer is named with an id', r.who.length === 1 && r.who[0].id === proposer.id);
  const routine = envelope.propose(proposer, { title: 'Gather more forage today', major: false });
  society.elapsed += 41;
  envelope.update(41);
  const r2 = last(ledger);
  const chief = envelope.chief;
  ok('a chief-cleared item is recorded under the chief\'s name', routine.status === STATUS.CLEARED && r2.title === routine.title && r2.by.id === chief.id && r2.by.name === chief.name && /^cleared /.test(r2.detail), `${r2.by.name}: ${r2.detail}`);
  const declined = ledger.onEnvelope({ id: 'x', title: 'Send a scout beyond the tidewater', from: proposer.id, status: 'declined', by: 'leader', major: false });
  ok('a declined stub reads as declined', declined.detail === `declined ${proposer.name}'s proposal`);
  ok('open and expired items are not decisions', ledger.onEnvelope({ title: 'x', status: 'open' }) === null && ledger.onEnvelope({ title: 'x', status: 'expired', by: null }) === null && ledger.onEnvelope(null) === null);
}

// --- pardon and aim ----------------------------------------------------------------
const prisoner = society.byId('grit');
{
  prisoner.jailed = { until: society.elapsed + 1440, spot: { x: 0, y: 53, z: 0 } };
  const r = ledger.onPardon('grit', 'leader');
  ok('a pardon names the person and where from', r.kind === KIND.PARDON && r.title === `Pardon of ${prisoner.name}` && r.detail === `${prisoner.name} pardoned from the jail` && r.by.name === 'the Leader' && r.who[0].id === 'grit', r.detail);
  ok('a pardon by a named hand keeps the name', ledger.onPardon('odo', 'Danks').by.name === 'Danks');
  ok('an unknown person cannot be pardoned', ledger.onPardon('nobody', 'leader') === null);
  const aim = ledger.onAim('  Dig a well   before winter ');
  ok('an aim is recorded trimmed', aim.kind === KIND.AIM && aim.title === 'Dig a well before winter' && aim.by.name === 'the Leader');
  ok('an empty aim is nothing', ledger.onAim('   ') === null && ledger.onAim(null) === null);
}

// --- horizons and deltas -----------------------------------------------------------
{
  const fresh = new Ledger(society, { envelope });
  for (const a of society.agents) a.lastLeaderContact = -1e9;
  const t0 = society.elapsed;
  const r = fresh.onAim('Quarry stone for the hall');
  const moraleBefore = moraleWord(r.before.morale);
  ok('the measurement is taken at the decision', r.t === t0 && r.before.stone === stock.stone && r.before.jailed === 1, `stone ${r.before.stone}, morale ${moraleBefore}`);
  // What follows, by hand: stone in, forage in, a structure done, the prisoner freed, and the Leader speaks to everyone.
  stock.stone += 22; stock.forage += 5;
  society.settlement.built.add('lodgeA');
  prisoner.jailed = null;
  for (const a of society.agents) a.lastLeaderContact = society.elapsed;
  society.elapsed = t0 + HORIZONS[0].at - 1; fresh.update(1);
  ok('nothing is measured before six hours', r.after.length === 0 && fresh.deltas(r).length === 0);
  society.elapsed = t0 + HORIZONS[0].at; fresh.update(1);
  ok('at 6 h the first after-measurement lands', r.after.length === 1 && r.after[0].label === '6 h' && r.after[0].t === society.elapsed);
  const d6 = fresh.deltas(r);
  ok('deltas read as chips', d6.length === 1 && d6[0].label === '6 h' && d6[0].chips.includes('stone +22') && d6[0].chips.includes('food +5') && d6[0].chips.includes('1 built') && d6[0].chips.includes('1 freed'), d6[0].chips.join(' | '));
  const moraleAfter = moraleWord(r.after[0].morale);
  ok('morale reads as words', moraleBefore !== moraleAfter && d6[0].chips.includes(`morale ${moraleBefore} → ${moraleAfter}`), `${moraleBefore} → ${moraleAfter}`);
  society.elapsed = t0 + HORIZONS[1].at - 1; fresh.update(1);
  ok('the day horizon waits its turn', r.after.length === 1);
  society.elapsed = t0 + HORIZONS[1].at; fresh.update(1);
  stock.stone -= 4;
  society.elapsed += 5000; fresh.update(1);
  ok('at 1 day the second lands and no more follow', r.after.length === 2 && r.after[1].label === '1 day' && fresh.deltas(r).length === 2 && fresh.deltas(r)[1].chips.includes('stone +22'), fresh.deltas(r)[1].chips.join(' | '));
  const pardon = new Ledger(society, { envelope });
  prisoner.jailed = { until: 1, spot: { x: 0, y: 53, z: 0 } };
  const p = pardon.onPardon('grit');
  prisoner.jailed = null;
  society.elapsed += HORIZONS[0].at; pardon.update(1);
  ok('on a pardon the freed prisoner reads as pardoned', pardon.deltas(p)[0].chips.includes('1 pardoned'), pardon.deltas(p)[0].chips.join(' | '));
  const same = chips(r.before, { ...r.before }, KIND.AIM);
  ok('an unchanged valley has no chips', same.length === 0);
  ok('stores that are not the four named still show', chips({ ...r.before }, { ...r.before, stockTotal: r.before.stockTotal + 3 }).includes('stores +3'));
  ok('chip tones', chipTone('stone +22') === 'up' && chipTone('food -3') === 'down' && chipTone('morale low → steady') === 'up' && chipTone('morale good → grim') === 'down' && chipTone('1 jailed') === 'down' && chipTone('1 pardoned') === 'up' && chipTone('nothing') === 'flat');
  ok('a jailing reads as jailed', chips({ ...r.before, jailed: 0 }, { ...r.before, jailed: 2 }).includes('2 jailed'));
  ok('mean health and hope move in hundredths', chips({ ...r.before, health: 1, hope: 0.5 }, { ...r.before, health: 0.88, hope: 0.53 }).join(',') === 'health -12,hope +3');
}

// --- the cap -----------------------------------------------------------------------
{
  const before = ledger.records.length;
  for (let i = 0; i < 70; i += 1) ledger.onAim(`aim ${i}`);
  ok('sixty records are kept, oldest dropped, ids counting on', ledger.records.length === CAPACITY && CAPACITY === 60 && ledger.records[0].title === `aim ${70 - CAPACITY}` && last(ledger).title === 'aim 69' && ledger.seq === before + 70 && last(ledger).id === `d${ledger.seq}`, `${before} + 70 -> ${ledger.records.length}, first "${ledger.records[0].title}", seq ${ledger.seq}`);
}

// --- serialize / restore -----------------------------------------------------------
{
  society.elapsed += HORIZONS[0].at + 1; ledger.update(1);
  const raw = JSON.parse(JSON.stringify(ledger.serialize()));
  const twin = new Ledger(society, { envelope });
  twin.restore(raw);
  const same = twin.records.length === ledger.records.length && twin.records.every((r, i) => r.id === ledger.records[i].id && r.after.length === ledger.records[i].after.length && r.by.name === ledger.records[i].by.name && r.who.length === ledger.records[i].who.length);
  ok('serialize/restore round-trips every record', same && twin.seq === ledger.seq, `${twin.records.length} records, seq ${twin.seq}`);
  ok('deltas survive the trip', twin.records.every((r, i) => JSON.stringify(twin.deltas(r)) === JSON.stringify(ledger.deltas(ledger.records[i]))));
  ok('a restored ledger keeps measuring', (() => { society.elapsed += 3000; return twin.update(1) > 0 && twin.records.every((r) => r.after.length === 2); })());
  const junk = new Ledger(society, { envelope });
  junk.restore(null); junk.restore('x'); junk.restore({ records: [null, 'x', { id: 'd1' }, { id: 'd2', t: 1, kind: 'aim', title: 'ok', before: {}, by: null, who: 'no', after: [null, { label: '6 h' }] }] });
  ok('restore drops junk and mends a thin record', junk.records.length === 1 && junk.records[0].by.name === 'the Leader' && junk.records[0].who.length === 0 && junk.records[0].after.length === 1 && junk.records[0].detail === '');
  ok('the newest-first view is capped', ledger.recent(5).length === 5 && ledger.recent(5)[0] === last(ledger) && ledger.recent().length === CAPACITY);
}

// --- nothing throws with an empty society ------------------------------------------
{
  let threw = null;
  try {
    const empty = new Ledger({ elapsed: 0, agents: [] });
    const m = empty.measure();
    const aim = empty.onAim('Hold on');
    empty.update(1);
    const none = new Ledger(null);
    none.measure(); none.update(1); none.onPardon('x'); none.onCouncil({ proposal: { title: 'T' } }); none.onEnvelope({ title: 'T', status: 'approved' });
    const thin = new Ledger({ elapsed: 5, agents: [], settlement: { stock: {}, built: new Set(), queue: [] } }, { envelope: null });
    const r = thin.onCouncil({ proposal: { id: 'x', title: 'Thin' }, outcome: 'consensus', enacted: { id: 'a', label: 'A' }, sitting: 1 });
    ok('an empty society measures neutrally', m.population === 0 && m.morale === 0.5 && m.health === 1 && m.stockTotal === 0 && aim.before.population === 0 && r.before.built === 0 && r.who.length === 0);
  } catch (e) { threw = e; }
  ok('nothing throws with an empty society', threw === null, threw ? String(threw.stack).split('\n').slice(0, 2).join(' ') : '');
}

// --- the panel ---------------------------------------------------------------------
{
  const root = new FakeElement('div');
  let opened = null;
  ledger.onPardon(prisoner.id);
  const panel = new LedgerPanel(root, ledger, society, { onPerson: (id) => { opened = id; } });
  ok('the panel mounts hidden', panel.node.hidden === true && panel.visible === false && panel.node.classList.contains('ledger'));
  panel.show();
  const items = panel.list.findAll('ledger-item');
  ok('records are listed newest first', items.length === ledger.records.length && items[0].find('ledger-item-title').textContent === last(ledger).title && items[items.length - 1].find('ledger-item-title').textContent === ledger.records[0].title, `${items.length} rows`);
  ok('the stamp is the short calendar date', items[0].find('ledger-stamp').textContent === shortDate(last(ledger).t, 1440) && /^Y\d+ M\d+ W\d+ · Day \d+ · \d\d:\d\d$/.test(items[0].find('ledger-stamp').textContent), items[0].find('ledger-stamp').textContent);
  ok('who decided is named', /^Decided by the Leader/.test(items[0].find('ledger-by').textContent), items[0].find('ledger-by').textContent);
  const withChips = items.find((li) => li.findAll('ledger-chip').length > 0);
  ok('horizons render as chips with tones', Boolean(withChips) && withChips.findAll('ledger-h-label')[0].textContent === 'after 6 h' && withChips.findAll('ledger-chip').every((c) => ['up', 'down', 'flat'].includes(c.dataset.tone) || c.classList.contains('is-flat')));
  const soon = new Ledger(society, { envelope });
  soon.onAim('Just now');
  const soonPanel = new LedgerPanel(new FakeElement('div'), soon, society, {});
  soonPanel.show();
  ok('a fresh decision is too soon to tell', soonPanel.list.find('ledger-soon').textContent === 'Too soon to tell.');
  const person = panel.list.findAll('ledger-who').find((b) => b.textContent === prisoner.name);
  person.click();
  ok('a name opens that person', opened === prisoner.id, `${person.textContent} -> ${opened}`);
  const key = panel.key;
  panel.refresh();
  ok('refresh is idle when nothing changed', panel.key === key);
  ledger.onAim('One more');
  panel.refresh();
  ok('a new record rebuilds the list', panel.list.findAll('ledger-item').length === ledger.records.length && panel.list.findAll('ledger-item')[0].find('ledger-item-title').textContent === 'One more');
  panel.hide(); ok('hide hides', panel.visible === false);
  panel.dispose(); ok('dispose removes the panel', root.children.length === 0);
}

// --- the systems wiring ------------------------------------------------------------
{
  const { installSystems } = await import('./src/boot/systemsLayer.js');
  const quiet = new Society(world, null, { x: 0, y: 53, z: 0 });
  quiet.elapsed = 2000;
  const council2 = new Council(quiet, {});
  const root = new FakeElement('div');
  const councilButton = new FakeElement('button');
  root.append(councilButton);
  const opened = [];
  const systems = installSystems({ society: quiet, council: council2, root, roster: { councilButton }, life: { show: (id) => opened.push(id), hide() {} }, hud: { setStatus() {} } });
  ok('the handle exposes the ledger and notifyCouncil', systems.ledger instanceof Ledger && typeof systems.notifyCouncil === 'function' && systems.ledger.envelope === systems.envelope);
  const button = root.children.find((c) => c.classList.contains('roster-ledger'));
  ok('a Decisions button sits after the assembly button', Boolean(button) && button.classList.contains('roster-council') && button.textContent === 'Decisions' && root.children.indexOf(button) === root.children.findIndex((c) => c.classList.contains('roster-assembly')) + 1);
  const who = quiet.agents.find((a) => !a.council);
  const item = systems.envelope.propose(who, { title: 'Lay a road to the well', major: true });
  systems.envelope.approve(item.id);
  ok('an envelope settlement reaches the ledger through onSettled', systems.ledger.records.length === 1 && systems.ledger.records[0].kind === KIND.ENVELOPE && systems.ledger.records[0].title === item.title);
  council2.open(tpl, 0.9);
  for (let i = 0; i < 400 && council2.busy; i += 1) council2.update(1);
  const rec = systems.notifyCouncil(council2.session);
  ok('notifyCouncil writes the sitting', rec && rec.kind === KIND.COUNCIL && systems.ledger.records.length === 2);
  systems.refresh();
  ok('the button counts the decisions', button.textContent === 'Decisions · 2', button.textContent);
  const saved = JSON.parse(JSON.stringify(systems.serialize()));
  ok('serialize carries the ledger under systems.ledger', saved.ledger && saved.ledger.records.length === 2 && saved.envelope && saved.assembly);
  quiet.elapsed += HORIZONS[0].at;
  systems.update(1, 0.5);
  ok('update takes the after-measurements', systems.ledger.records.every((r) => r.after.length === 1));
  button.click();
  const panel = root.children.find((c) => c.classList.contains('ledger'));
  ok('the button opens the panel with the rows', panel && panel.hidden === false && panel.findAll('ledger-item').length === 2);
  panel.findAll('ledger-who')[0].click();
  ok('a name in the panel opens a Life and closes the panel', opened.length === 1 && panel.hidden === true);
  systems.restore({ ledger: { seq: 9, records: [] } });
  ok('restore replaces the ledger', systems.ledger.records.length === 0 && systems.ledger.seq === 9);
  systems.restore({ envelope: systems.envelope.serialize() });
  ok('a save without a ledger leaves it alone', systems.ledger.records.length === 0);
  systems.restore(saved);
  ok('the saved ledger comes back', systems.ledger.records.length === 2 && systems.ledger.records[0].title === item.title);
  systems.dispose();
  ok('dispose removes the button and the panel', !root.children.some((c) => c.classList.contains('roster-ledger') || c.classList.contains('ledger')));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
