/** Headless checks for the assembly: dawn and dusk sittings, the digest, the panel, and the HUD ping. */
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
const { Council } = await import('./src/council/council.js');
const { Envelope, STATUS } = await import('./src/council/envelope.js');
const { Assembly, crossed, moraleWord, SITTINGS } = await import('./src/council/assembly.js');
const { AssemblyPanel, pingText } = await import('./src/ui/assemblyPanel.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra='') => { if (cond) { pass++; console.log('PASS ' + name + (extra?' :: '+extra:'')); } else { fail++; console.log('FAIL ' + name + (extra?' :: '+extra:'')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const scene = new THREE.Scene();
const society = new Society(world, scene, { x: 0, y: 53, z: 0 });
for (let i = 0; i < 60; i += 1) society.update(1 / 30, 0.5, new THREE.Vector3(0, 70, 0));
society.elapsed = 2 * society.log.daySeconds + 300;
const council = new Council(society, {});
const envelope = new Envelope(society, {});
society.envelope = envelope;

const digests = [];
const assembly = new Assembly(society, council, envelope, { onAssembly: (d) => digests.push(d) });

// --- sittings ------------------------------------------------------------------
ok('sittings are dawn at 0.25 and dusk at 0.75', SITTINGS.length === 2 && SITTINGS[0].at === 0.25 && SITTINGS[1].at === 0.75);
ok('crossing helper: straight, wrapped, and not', crossed(0.2, 0.3, 0.25) && crossed(0.9, 0.3, 0.25) && !crossed(0.3, 0.31, 0.25) && !crossed(0.9, 0.1, 0.25));
ok('the first update only sets the baseline', assembly.update(0.1, 1) === null && digests.length === 0 && assembly.lastPhase === 0.1);
assembly.update(0.2, 1);
ok('nothing convenes between sittings', digests.length === 0);
const dawn = assembly.update(0.26, 1);
ok('crossing 0.25 convenes exactly once', dawn && digests.length === 1 && dawn.sitting === 'dawn' && assembly.history.length === 1, dawn ? dawn.sitting : 'none');
assembly.update(0.26, 1); assembly.update(0.3, 1); assembly.update(0.5, 1);
ok('no double-convene while the phase sits past dawn', digests.length === 1);
ok('a sitting is logged as council with phase assembly', society.log.recent({ kind: 'council', limit: 3 }).some((e) => e.data && e.data.phase === 'assembly' && e.data.sitting === 'dawn' && /Dawn assembly, day 3/.test(e.text)));
const proposer = society.agents.find((a) => !a.council);
const other = society.agents.find((a) => !a.council && a !== proposer);
const majorA = envelope.propose(proposer, { title: 'Raise a watchtower on the ridge', detail: 'Stone, two high.', major: true });
const majorB = envelope.propose(other, { title: 'Send a scout beyond the tidewater', major: true });
envelope.propose(proposer, { title: 'Gather more forage today', major: false });
const dusk = assembly.update(0.76, 1);
ok('crossing 0.75 convenes a dusk sitting', dusk && dusk.sitting === 'dusk' && digests.length === 2);
ok('wrapping past midnight into dawn convenes once', assembly.update(0.05, 1) === null && assembly.update(0.3, 1) !== null && digests.length === 3 && digests[2].sitting === 'dawn');

// --- the digest ----------------------------------------------------------------
const d = digests[1];
ok('digest fields are present', ['day', 'sitting', 'stock', 'population', 'morale', 'lowestMorale', 'openMajor', 'openCount', 'councilMatter', 'events', 'notes'].every((k) => k in d), Object.keys(d).join(','));
ok('digest counts are sane', d.day === 3 && d.population === 18 && d.openCount === 3 && d.openMajor.length === 2 && d.openMajor.some((i) => i.id === majorA.id && i.name === proposer.name), `day ${d.day} pop ${d.population} open ${d.openCount} major ${d.openMajor.length}`);
ok('morale mean is in 0..1 and the lowest three are named', d.morale >= 0 && d.morale <= 1 && d.lowestMorale.length === 3 && d.lowestMorale.every((p) => typeof p.name === 'string' && p.morale >= 0 && p.morale <= 1) && d.lowestMorale[0].morale <= d.lowestMorale[2].morale, `${d.morale.toFixed(2)}; ${d.lowestMorale.map((p) => `${p.name} ${p.morale.toFixed(2)}`).join(', ')}`);
ok('events carry no thoughts and at most eight', d.events.length > 0 && d.events.length <= 8 && d.events.every((e) => e.kind !== 'thought'), `${d.events.length} events`);
ok('the council matter is null when nothing is on the floor', d.councilMatter === null);
council.open({ id: 'asm-test', title: 'Where to dig the well', question: 'Where?', options: [{ id: 'a', label: 'A', detail: '' }, { id: 'b', label: 'B', detail: '' }] }, 0.9);
const withMatter = assembly.convene('dusk');
ok('the council matter is named when the council sits', withMatter.councilMatter === 'Where to dig the well');
ok('morale reads as a word', moraleWord(0.1) === 'grim' && moraleWord(0.5) === 'steady' && moraleWord(0.9) === 'high');
ok('a fresh digest with majors needs the Leader', assembly.needsLeader === true);

// --- history and saves ---------------------------------------------------------
for (let i = 0; i < 10; i += 1) assembly.convene(i % 2 ? 'dusk' : 'dawn');
ok('history is capped at 6', assembly.history.length === 6 && assembly.latest === assembly.history[5]);
const raw = JSON.parse(JSON.stringify(assembly.serialize()));
const twin = new Assembly(society, council, envelope, {});
twin.restore(raw);
ok('serialize/restore round-trips lastPhase and history', twin.lastPhase === assembly.lastPhase && twin.history.length === 6 && twin.latest.seq === assembly.latest.seq && twin.latest.openMajor.length === assembly.latest.openMajor.length && twin.viewed === assembly.viewed, `lastPhase ${twin.lastPhase}`);
{
  const fresh = new Assembly(society, council, envelope, {});
  fresh.restore({ lastPhase: 0.2, history: [] });
  ok('a restored baseline convenes on the next real crossing', fresh.update(0.3, 1) !== null && fresh.history.length === 1);
  const junk = new Assembly(society, null, null, {});
  junk.restore({ history: [{ day: 1, sitting: 'dawn' }, null, 'x'] });
  ok('restore tolerates junk and works without council or envelope', junk.history.length === 1 && junk.convene('dawn').morale >= 0);
}

// --- the ping ------------------------------------------------------------------
const ping = pingText(d);
ok('pingText mentions the count and the sitting', /^Dusk, day 3: 2 proposals await you/.test(ping) && /morale/.test(ping), ping);
const quiet = pingText({ ...d, openMajor: [], lowestMorale: [{ id: 'x', name: 'Odo', morale: 0.1 }, { id: 'y', name: 'Tam', morale: 0.2 }, { id: 'z', name: 'Ren', morale: 0.9 }], councilMatter: null });
ok('pingText names the low and says when nothing waits', /nothing waits on you · morale low: Odo, Tam$/.test(quiet), quiet);
ok('pingText singular', /1 proposal awaits you/.test(pingText({ ...d, openMajor: [d.openMajor[0]] })));

// --- the panel -----------------------------------------------------------------
const root = new FakeElement('div');
let opened = null, decided = null;
const panel = new AssemblyPanel(root, assembly, envelope, society, { onPerson: (id) => { opened = id; }, onDecide: (i) => { decided = i; } });
ok('the panel mounts hidden', panel.node.hidden === true && panel.visible === false);
panel.show();
ok('showing marks the digest viewed', assembly.viewed === true && assembly.needsLeader === false);
const latest = assembly.latest;
ok('the headline reads the sitting and day', panel.headline.textContent.startsWith(`${latest.sitting === 'dawn' ? 'Dawn' : 'Dusk'}, day ${latest.day}`), panel.headline.textContent);
ok('mood and lowest are shown with Life links', /Morale is/.test(panel.mood.textContent) && panel.lowest.findAll('assembly-who').length === 3);
panel.lowest.findAll('assembly-who')[0].click();
ok('a name opens that person', opened === latest.lowestMorale[0].id);
ok('the council matter is on the floor', /Where to dig the well/.test(panel.floor.textContent));
const majors = panel.majors.findAll('assembly-major');
ok('both major proposals are listed with buttons', majors.length === 2 && majors.every((m) => m.find('assembly-approve') && m.find('assembly-decline')));
majors[0].find('assembly-approve').click();
const approvedItem = envelope.items.find((i) => i.status === STATUS.APPROVED);
ok('Approve settles the item through the envelope and the row goes', approvedItem && decided === approvedItem && panel.majors.findAll('assembly-major').length === 1);
panel.majors.findAll('assembly-major')[0].find('assembly-decline').click();
ok('Decline settles the other', envelope.open.every((i) => !i.major) && /Nothing major waits/.test(panel.majors.textContent));
ok('events and notes sections render', panel.events.children.length > 0 && panel.notes.children.length > 0);
panel.hide();
ok('hide hides', panel.visible === false);
panel.dispose();
ok('dispose removes the panel', root.children.length === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
