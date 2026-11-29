/** Headless checks for the envelope: proposals, the chief of staff, objectives, morale, and the panel. */
import * as THREE from 'three';

// Minimal DOM: a canvas stub for body.js, and a small element for the panel.
const ctx2d = {
  fillRect(){}, fillText(){}, drawImage(){}, beginPath(){}, arc(){}, fill(){}, stroke(){},
  createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}), putImageData(){},
  getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
  set fillStyle(v){}, set font(v){}, set textAlign(v){}, set textBaseline(v){}, set strokeStyle(v){},
};
class FakeElement {
  constructor(tag) {
    this.tag = tag; this.children = []; this.parent = null; this.className = ''; this.hidden = false; this.type = '';
    this.title = ''; this.dataset = {}; this.attrs = {}; this.handlers = {}; this.text = ''; this.width = 0; this.height = 0;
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
  append(...nodes) { for (const n of nodes) { n.parent = this; this.children.push(n); } }
  prepend(n) { n.parent = this; this.children.unshift(n); }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; } }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(ev, fn) { (this.handlers[ev] = this.handlers[ev] || []).push(fn); }
  click() { for (const fn of this.handlers.click || []) fn(); }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text; }
  set textContent(v) { this.text = String(v); for (const c of this.children) c.parent = null; this.children = []; }
  get childElementCount() { return this.children.length; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  find(cls) { for (const c of this.children) { if (c.classList.contains(cls)) return c; const d = c.find(cls); if (d) return d; } return null; }
  findAll(cls, out = []) { for (const c of this.children) { if (c.classList.contains(cls)) out.push(c); c.findAll(cls, out); } return out; }
}
globalThis.document = { createElement: (tag) => new FakeElement(tag) };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { Envelope, STATUS, inferAction, DAY } = await import('./src/council/envelope.js');
const { TIME_SCALE } = await import('./src/core/constants.js');
/** In-game seconds that read as this many real minutes on a label. */
const realMinutes = (m) => m * 60 * TIME_SCALE;
const { EnvelopePanel, badgeCount, ageLabel } = await import('./src/ui/envelopePanel.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
society.elapsed = 100;
const envelope = new Envelope(society, {});
const log = society.log;
const envelopeLog = () => log.recent({ kind: 'council', limit: 50 }).filter((e) => e.data && e.data.phase === 'envelope');

// --- the seat ----------------------------------------------------------------
const chief = envelope.chiefOfStaff;
ok('a council member holds the chief-of-staff seat', Boolean(chief) && chief.council === true, chief ? chief.name : 'nobody');
ok('the seat is stable within a day', envelope.chiefOfStaff === chief);
ok('taking the seat is logged', envelopeLog().some((e) => e.data.event === 'chief' && e.who === chief.id));

// --- proposals ---------------------------------------------------------------
const proposer = society.agents.find((a) => a !== chief && !a.council);
const routine = envelope.propose(proposer, { title: 'Gather more food before the cold', detail: 'The stores are thin. Send foragers out to the mosslands.', major: false });
ok('a proposal opens in the envelope', routine && routine.status === STATUS.OPEN && envelope.open[0] === routine, routine ? routine.id : 'null');
ok('a proposal is logged with phase envelope', envelopeLog().some((e) => e.data.event === 'propose' && e.data.item === routine.id && e.who === proposer.id));
ok('a near-identical proposal from the same person is deduped', envelope.propose(proposer, { title: 'gather more food before the cold!' }) === null && envelope.open.length === 1);
ok('an empty title is refused', envelope.propose(proposer, { title: '   ' }) === null);
const other = society.agents.find((a) => a !== proposer && a !== chief);
const major = envelope.propose(other, { title: 'Raise a stone wall on the north side', detail: 'Quarry chalkrib and build it two high.', major: true });
ok('a major proposal opens and is tagged', major && major.major === true && envelope.open.length === 2);

// --- the chief clears routine work; major waits ------------------------------
society.elapsed += 41; envelope.update(41);
ok('routine items are cleared by the chief after 40s', routine.status === STATUS.CLEARED && routine.by === 'chief', `${routine.status} by ${routine.by}`);
const goals = envelope.objectives();
ok('a cleared item becomes an objective with the right action', goals.length === 1 && goals[0].id === routine.id && goals[0].action === 'forage', goals.length ? goals[0].action : 'none');
ok('objectiveBias leans the scorer toward it', envelope.objectiveBias('forage') === 0.5 && envelope.objectiveBias('loaf') === 0);
ok('a major item waits for the Leader', major.status === STATUS.OPEN && envelope.open.length === 1);
ok('clearing is logged as the chief\'s doing', envelopeLog().some((e) => e.data.event === 'cleared' && e.data.by === 'chief' && e.text.startsWith(chief.name)));

// --- the Leader decides ------------------------------------------------------
const exciteBefore = other.affect.excitement, regardBefore = other.opinionOfLeader;
const approved = envelope.approve(major.id);
ok('approve settles the item as the Leader\'s', approved === major && major.status === STATUS.APPROVED && major.by === 'leader');
ok('approval sparks the proposer and lifts their regard', other.affect.excitement > exciteBefore && other.opinionOfLeader > regardBefore, `${exciteBefore.toFixed(2)} -> ${other.affect.excitement.toFixed(2)}`);
ok('approval is logged', envelopeLog().some((e) => e.data.event === 'approved' && e.data.by === 'leader' && /The Leader approved/.test(e.text)));
ok('an approved item becomes an objective that leans build', envelope.objectiveBias('build') === 0.5 || envelope.objectiveBias('quarry') === 0.5);
ok('approving twice does nothing', envelope.approve(major.id) === null);

const grumbler = society.agents.find((a) => a !== proposer && a !== other && a !== chief);
const declined = envelope.propose(grumbler, { title: 'Everyone should sleep in until noon', detail: '', major: true });
const resentBefore = grumbler.affect.resentment, regardBefore2 = grumbler.opinionOfLeader;
envelope.decline(declined.id);
ok('decline grudges the proposer and lowers their regard', declined.status === STATUS.DECLINED && grumbler.affect.resentment > resentBefore && grumbler.opinionOfLeader < regardBefore2, `${resentBefore.toFixed(2)} -> ${grumbler.affect.resentment.toFixed(2)}`);
ok('a declined item posts no objective', !envelope.objectives().some((o) => o.id === declined.id));

// --- the chief decides a stale major item ------------------------------------
const stale = envelope.propose(proposer, { title: 'Send a scout beyond the ridge', detail: 'We know nothing of the east.', major: true });
society.elapsed += 600; envelope.update(600);
ok('a major item is still open after less than a day', stale.status === STATUS.OPEN);
society.elapsed += 900; envelope.update(900);
const expected = chief.traits.deference > 0.5 ? STATUS.APPROVED : STATUS.DECLINED;
ok('after a day the chief decides in the Leader\'s absence', stale.status === expected && stale.by === 'chief', `${chief.name} deference ${chief.traits.deference.toFixed(2)} -> ${stale.status}`);
ok('the chief\'s decision says so in the log', envelopeLog().some((e) => e.data.item === stale.id && e.data.by === 'chief' && /In the Leader's absence/.test(e.text)));
ok('old objectives fall away after a day', !envelope.objectives().some((o) => o.id === routine.id) && envelope.objectiveBias('forage') === 0);

// --- morale ------------------------------------------------------------------
const m = envelope.morale(other);
const mSilent = envelope.morale(society.agents.find((a) => a !== other && a !== proposer && a !== grumbler && a !== chief));
ok('morale is in 0..1 and approval beats silence', m >= 0 && m <= 1 && m > mSilent, `${m.toFixed(2)} vs ${mSilent.toFixed(2)}`);
ok('inferAction reads keywords', inferAction('Cut timber for the roof') === 'timber' && inferAction('Dig a well') === 'drink' && inferAction('Stand watch tonight') === 'patrol' && inferAction('Sing songs') === null);

// --- save and load -------------------------------------------------------------
const raw = JSON.parse(JSON.stringify(envelope.serialize()));
const twin = new Envelope(society, {});
twin.restore(raw);
ok('serialize/restore round-trips items, objectives and the seat',
  twin.items.length === envelope.items.length && twin.objectives().length === envelope.objectives().length && twin.chief === chief && twin.seq === envelope.seq,
  `${twin.items.length} items, ${twin.objectives().length} objectives`);
ok('restore ignores junk', (() => { const e = new Envelope(society, {}); e.restore(null); e.restore({ items: 'no' }); return e.items.length === 0; })());

// --- the panel ---------------------------------------------------------------
const root = new FakeElement('div');
let decided = null;
const panel = new EnvelopePanel(root, envelope, society, { onDecide: (item) => { decided = item; } });
ok('panel mounts hidden', panel.node.hidden === true && root.children.includes(panel.node));
const fresh = envelope.propose(other, { title: 'Quarry more stone', detail: 'For the wall.', major: true });
panel.show();
ok('panel names the chief and lists the open item', panel.chief.textContent.includes(chief.name) && panel.rows.has(fresh.id) && panel.list.childElementCount === 1);
const row = panel.rows.get(fresh.id).row;
ok('row shows proposer, major tag, and an age', row.find('envelope-who').textContent === other.name && Boolean(row.find('envelope-tag')) && /^\d+( min|h|d)$/.test(row.find('envelope-age').textContent), row.find('envelope-age').textContent);
ok('row carries the proposer\'s palette accent', /^#[0-9a-f]{6}$/.test(row.style.props['--accent']), row.style.props['--accent']);
const settledBefore = panel.settledList.childElementCount;
society.elapsed += realMinutes(30); panel.refresh();
ok('refresh patches the age in place without rebuilding the row', panel.rows.get(fresh.id).row === row && row.find('envelope-age').textContent === '30 min', row.find('envelope-age').textContent);
row.find('envelope-approve').click();
ok('Approve settles the item, fires the hook, and moves it to the settled list', decided === fresh && fresh.status === STATUS.APPROVED && !panel.rows.has(fresh.id) && panel.settledList.childElementCount >= settledBefore && panel.settledList.children[0].textContent.includes(fresh.title));
ok('settled rows say who decided', panel.settledList.children[0].find('envelope-done-by').textContent === 'by you');
ok('badge helper', badgeCount(0) === '' && badgeCount(3) === '3' && badgeCount(12) === '9+');
ok('age helper reads in real time', ageLabel(realMinutes(5)) === '5 min' && ageLabel(realMinutes(120)) === '2h' && ageLabel(realMinutes(2 * 1440) + 1) === '2d' && DAY === 1440, `${ageLabel(realMinutes(5))} ${ageLabel(realMinutes(120))} ${ageLabel(realMinutes(2 * 1440) + 1)}`);
panel.dispose();
ok('panel disposes', !root.children.includes(panel.node));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
