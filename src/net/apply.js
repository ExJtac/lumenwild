/**
 * @file Applies what the host streams onto the local mirror: positions and
 * states onto the puppet agents, vitals onto their needs and thoughts, log
 * entries with their original ids, cell edits onto the world, and the minute's
 * full state onto every layer part. Pure functions; nothing here talks back.
 * @module net/apply
 */

/**
 * The half-second rows: where everyone is and what they are doing.
 * @param {import('../agents/society.js').Society} society The local mirror.
 * @param {Object} data `{ t, phase, night, a: [[id, x, y, z, facing, state, working]], stock, summons, g? }` — `g` is the guests' `[id, x, y, z, facing, state]` rows while any are in.
 * @returns {void}
 */
export function applyTick(society, data) {
  if (!data || !Array.isArray(data.a)) return;
  for (const row of data.a) {
    const agent = society.byId(row[0]);
    if (!agent) continue;
    agent.position.set(row[1], row[2], row[3]);
    agent.facing = row[4];
    agent.state = typeof row[5] === 'string' ? row[5] : agent.state;
    agent.plan = row[6] || row[7] ? { working: Boolean(row[6]), sleep: Boolean(row[7]), verb: agent.verb } : null;
  }
  if (typeof data.t === 'number') society.elapsed = data.t;
  if (typeof data.night === 'boolean') society.night = data.night;
  if (typeof data.phase === 'number') society.phase = data.phase;
  if (data.stock && typeof data.stock === 'object') {
    const stock = society.settlement.stock;
    for (const key of Object.keys(stock)) if (!(key in data.stock)) delete stock[key];
    Object.assign(stock, data.stock);
  }
  society.summons = data.summons || null;
  if (society.guests && typeof society.guests.applyRows === 'function') society.guests.applyRows(Array.isArray(data.g) ? data.g : []);
}

/**
 * The slower rows: verbs, thoughts, needs, feelings, health.
 * @param {import('../agents/society.js').Society} society The local mirror.
 * @param {Object} data `{ a: [{ id, verb, think, mind, carrying, needs, affect, health }] }`.
 * @returns {void}
 */
export function applyVitals(society, data) {
  if (!data || !Array.isArray(data.a)) return;
  for (const v of data.a) {
    const agent = society.byId(v.id);
    if (!agent) continue;
    if (typeof v.verb === 'string') agent.verb = v.verb;
    if (typeof v.think === 'string') agent.think = v.think;
    if (typeof v.mind === 'string') agent.mindThought = v.mind;
    agent.carrying = v.carrying || null;
    if (v.needs) Object.assign(agent.needs, v.needs);
    if (v.affect) Object.assign(agent.affect, v.affect);
    if (typeof v.health === 'number') agent.health = v.health;
  }
}

/**
 * New chronicle entries, kept with the ids the host gave them.
 * @param {import('../agents/society.js').Society} society The local mirror.
 * @param {Object} data `{ entries }`.
 * @returns {number} Entries appended.
 */
export function applyLog(society, data) {
  if (!data || !Array.isArray(data.entries)) return 0;
  let n = 0;
  for (const entry of data.entries) {
    if (!society.log.append(entry)) continue;
    n += 1;
    if (entry.kind !== 'thought') {
      society.chronicle.push({ time: entry.t, text: entry.text });
      if (society.chronicle.length > 60) society.chronicle.shift();
    }
  }
  return n;
}

/**
 * Cells the host changed.
 * @param {import('../world/world.js').World} world The local world.
 * @param {Object} data `{ cells: [[x, y, z, id]] }`.
 * @returns {number} Cells changed here.
 */
export function applyEdits(world, data) {
  if (!data || !Array.isArray(data.cells)) return 0;
  let n = 0;
  for (const c of data.cells) if (Array.isArray(c) && c.length === 4 && world.setBlock(c[0], c[1], c[2], c[3])) n += 1;
  return n;
}

/**
 * The council's open sitting, with members resolved to the local people so
 * the panels read names and faces as usual.
 * @param {import('../council/council.js').Council} council The local council.
 * @param {import('../agents/society.js').Society} society The local mirror.
 * @param {Object} data `{ session, standing }`.
 * @returns {void}
 */
export function applyCouncil(council, society, data) {
  if (!data) return;
  const before = council.session;
  const view = data.session;
  if (typeof data.standing === 'number') council.standing = data.standing;
  if (!view) {
    council.session = null;
    if (before && council.hooks.onResolved) council.hooks.onResolved(before);
    return;
  }
  const members = Array.isArray(view.members) ? view.members.map((m) => society.byId(m.id) || m) : [];
  council.session = { ...view, members, voters: members.map((m) => (typeof m.voterView === 'function' ? m.voterView() : m)) };
  const opened = !before || before.opened !== view.opened || before.proposal.id !== view.proposal.id;
  if (opened && council.hooks.onOpen) council.hooks.onOpen(council.session);
  else if (council.hooks.onPhase) council.hooks.onPhase(council.session);
}

/**
 * The minute's full state: every layer part restored in place, then the
 * sitting, so a viewer who joined mid-day is exactly where the host is.
 * @param {Object} layer The society layer handle (`society`, `council`, `systems`, `town`).
 * @param {Object} data `{ society, council, systems, town, session, standing }`.
 * @returns {void}
 */
export function applyState(layer, data) {
  if (!data) return;
  if (data.society) layer.society.restore(data.society);
  if (data.council) layer.council.restore(data.council);
  if (data.systems) layer.systems.restore(data.systems);
  if (data.town) layer.town.restore(data.town);
  applyCouncil(layer.council, layer.society, { session: data.session || null, standing: data.standing });
}
