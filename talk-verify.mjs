/** Headless checks for talking to inhabitants and the town hall, with no server. */
import * as THREE from 'three';

// A minimal DOM: enough for body.js name tags and for the panels to build themselves.
const makeNode = (tag) => {
  const node = {
    tag, children: [], className: '', textContent: '', hidden: false, value: '', disabled: false,
    dataset: {}, style: { setProperty() {} }, listeners: {},
    classList: { add() {}, remove() {}, toggle() {} },
    append(...kids) { for (const k of kids) node.children.push(k); },
    prepend(...kids) { node.children.unshift(...kids); },
    remove() {},
    setAttribute() {},
    addEventListener(type, fn) { (node.listeners[type] ||= []).push(fn); },
    focus() {},
    querySelectorAll: () => [],
    get childElementCount() { return node.children.length; },
    get lastElementChild() { return node.children[node.children.length - 1] || null; },
    width: 0, height: 0,
    getContext: () => ({
      fillRect(){}, fillText(){}, drawImage(){}, beginPath(){}, arc(){}, fill(){}, stroke(){},
      createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}), putImageData(){},
      getImageData:(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
      set fillStyle(v){}, set font(v){}, set textAlign(v){}, set textBaseline(v){}, set strokeStyle(v){},
    }),
  };
  Object.defineProperty(node, 'textContent', { get() { return node._text || ''; }, set(v) { node._text = v; if (v === '') node.children.length = 0; } });
  return node;
};
globalThis.document = { createElement: makeNode, body: makeNode('body') };
globalThis.matchMedia = () => ({ matches: true });

// No server anywhere: every fetch rejects.
let fetches = 0;
globalThis.fetch = async () => { fetches += 1; throw new Error('offline'); };

const { World } = await import('./src/world/world.js');
const { Society } = await import('./src/agents/society.js');
const { talkTo, buildTalkPayload, rememberTurn, historyOf, pickQuip, HISTORY_LIMIT } = await import('./src/systems/talk.js');
const { TownHall, SUMMONS_LENGTH, HALL_OFFSET } = await import('./src/council/townhall.js');
const { TalkBox } = await import('./src/ui/talkBox.js');
const { HallPanel } = await import('./src/ui/hallPanel.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('PASS ' + name + (extra ? ' :: ' + extra : '')); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } };

const world = new World(1337);
world.ensureAround(0, 0, 3);
const society = new Society(world, new THREE.Scene(), { x: 0, y: 53, z: 0 });
for (let i = 0; i < 60; i += 1) society.update(1 / 30, 0.5, new THREE.Vector3(0, 70, 0));
const log = society.log;
const vashti = society.byId('vashti');

// --- payload shape ----------------------------------------------------------
{
  const p = buildTalkPayload(vashti, 'How is the watch?', society, { objectives: ['Raise the wall'] });
  ok('talk payload carries agent, world, message, history', p.agent && p.agent.id === 'vashti' && p.world && p.message === 'How is the watch?' && Array.isArray(p.history));
  ok('payload history is empty before any talk', p.history.length === 0);
  ok('payload reuses the mind shape', typeof p.agent.bio === 'string' && typeof p.world.day === 'number' && p.world.objectives[0] === 'Raise the wall');
}

// --- history trimming -------------------------------------------------------
{
  for (let i = 0; i < 10; i += 1) rememberTurn(vashti, i % 2 ? 'them' : 'leader', `turn ${i}`);
  ok('history keeps only the last six turns', historyOf(vashti).length === HISTORY_LIMIT && historyOf(vashti)[0].text === 'turn 4', `${historyOf(vashti).length}`);
  const p = buildTalkPayload(vashti, 'again', society);
  ok('payload history is capped at six', p.history.length <= 6 && p.history.every((h) => h.who === 'leader' || h.who === 'them'));
  vashti.talkHistory = [];
}

// --- talking with the server off -------------------------------------------
{
  const before = vashti.opinionOfLeader;
  const elapsed = society.elapsed;
  const result = await talkTo(vashti, 'Hold the line tonight.', society);
  ok('a reply always comes back offline', result && typeof result.reply === 'string' && result.reply.length > 0 && result.local === true, result ? result.reply : 'null');
  ok('the fallback is one of their own quips', result && vashti.persona.quips.includes(result.reply));
  ok('the fallback is deterministic', pickQuip(vashti, 'Hold the line tonight.') === result.reply && pickQuip(vashti, 'x') === pickQuip(vashti, 'x'));
  ok('fetch was attempted once and failed quietly', fetches === 1, `${fetches}`);
  const talk = log.recent({ who: 'vashti', kind: 'social', limit: 4 }).filter((e) => e.data && e.data.phase === 'talk');
  ok('both lines are logged with phase talk', talk.length === 2 && talk.some((e) => e.data.speaker === 'leader' && /The Leader, to Vashti Corr: Hold the line/.test(e.text)) && talk.some((e) => e.data.speaker === 'them' && e.data.feeling));
  ok('they remember, and the contact clock resets', vashti.leaderSaid === 'Hold the line tonight.' && vashti.lastLeaderContact === elapsed && vashti.journal.some((l) => /The Leader spoke to me/.test(l)));
  ok('regard is unchanged on a local reply', vashti.opinionOfLeader === before);
  ok('conversation is kept as two turns', historyOf(vashti).length === 2 && historyOf(vashti)[0].who === 'leader' && historyOf(vashti)[1].who === 'them');
  ok('an empty message is a no-op, not a throw', (await talkTo(vashti, '   ', society)) === null);
}

// --- a served reply ---------------------------------------------------------
{
  const odo = society.byId('odo');
  const before = odo.opinionOfLeader;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ reply: 'Whatever you say, and gladly.', feeling: 'eager', regard: 1 }) });
  const result = await talkTo(odo, 'Good work today.', society);
  ok('a served reply is used as spoken', result && result.local === false && result.reply === 'Whatever you say, and gladly.' && result.feeling === 'eager');
  ok('regard moves by a twentieth per point', Math.abs(odo.opinionOfLeader - (before + 0.05)) < 1e-9 || odo.opinionOfLeader === 1, `${before.toFixed(3)} -> ${odo.opinionOfLeader.toFixed(3)}`);
  globalThis.fetch = async () => { fetches += 1; throw new Error('offline'); };
}

// --- summons ----------------------------------------------------------------
const hall = new TownHall(society, {});
{
  const hearth = society.settlement.hearth;
  ok('no summons stands by default', !society.summons && !hall.active);
  const s = hall.summon();
  ok('summon sets the deadline and the hall spot', society.summons === s && s.until === society.elapsed + SUMMONS_LENGTH && s.spot.x === hearth.x && s.spot.y === hearth.y && s.spot.z === hearth.z + HALL_OFFSET.z && HALL_OFFSET.z === -8, JSON.stringify(s.spot));
  ok('the summons is live', hall.active);
  ok('the summons is logged as hall business', log.recent({ kind: 'council', limit: 2 }).some((e) => e.data && e.data.phase === 'hall' && /calls a meeting/.test(e.text)));
  hall.dismiss();
  ok('dismiss clears it', society.summons === null && !hall.active);
  hall.summon();
  society.elapsed += SUMMONS_LENGTH + 1;
  hall.update();
  ok('an expired summons breaks up on update', society.summons === null);
}

// --- the town hall with the server off -------------------------------------
{
  const lines = await hall.ask('What does the settlement need most?');
  ok('everyone answers', lines && Object.keys(lines).length === 18, `${lines ? Object.keys(lines).length : 0}`);
  ok('every answer is one of their own quips', society.agents.every((a) => a.persona.quips.includes(lines[a.id])));
  const entries = log.recent({ kind: 'social', limit: 40 }).filter((e) => e.data && e.data.phase === 'hall' && e.data.speaker === 'them');
  ok('eighteen hall lines are logged with phase hall', entries.length === 18 && new Set(entries.map((e) => e.who)).size === 18);
  ok('the question itself is on the record', log.recent({ kind: 'council', limit: 3 }).some((e) => e.data && e.data.phase === 'hall' && /to the town hall/.test(e.text)));
  ok('an empty question asks nobody', (await hall.ask('')) === null);
  ok('the hall never marks itself busy afterwards', hall.inFlight === false && hall.lastQuestion === 'What does the settlement need most?');
}

// --- the panels build without a browser ------------------------------------
{
  const mount = makeNode('div');
  const box = new TalkBox(mount, society, {});
  box.setAgent(vashti);
  box.refresh();
  ok('talk box shows the last turns', box.lines.children.length === 2, `${box.lines.children.length}`);
  box.input.value = 'Anything to report?';
  await box.submit();
  ok('sending through the box unlocks and appends', box.inFlight === false && box.input.disabled === false && historyOf(vashti).length === 4 && box.lines.children.length === 4);
  const panel = new HallPanel(makeNode('div'), hall, society, {});
  panel.show();
  ok('opening the hall panel summons everyone', hall.active && panel.visible);
  panel.input.value = 'Who is not pulling their weight?';
  await panel.submit();
  ok('the hall panel lists every reply', panel.replies.children.length === 18 && panel.inFlight === false);
  panel.hide();
  ok('closing the panel breaks up the meeting', !hall.active && !panel.visible);
  panel.dispose(); box.dispose();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
