/**
 * @file Tools and equipment: what an inhabitant holds and wears.
 *
 * A tool multiplies the yield of the work it was made for and wears out with
 * use; a worn item slows the drain of a need. Every piece is crafted from the
 * shared stock at the workbench (a torch can be twisted together anywhere).
 * Per-agent equipment lives on `agent.gear` and is serialised with the agent.
 * Nothing here touches the world or the scene; `gearBody.js` shows it.
 *
 * @module agents/gear
 */

/**
 * @typedef {Object} GearSpec
 * @property {'tool'|'worn'} slot Held in the hand or worn on the body.
 * @property {number} uses Durability: how many uses or wear ticks it survives.
 * @property {Array<Object<string, number>>} costs Alternative recipes; any one will do.
 * @property {Object<string, number>} [boosts] Yield multiplier per action id.
 * @property {number} [warmth] Warmth decay multiplier while worn.
 * @property {number} [safety] Safety decay multiplier at night while held.
 * @property {number} [speed] Walking speed multiplier while worn.
 * @property {boolean} [anywhere] Craftable without a workbench.
 */

/** Everything that can be made. @type {Object<string, GearSpec>} */
export const GEAR = Object.freeze({
  axe: { slot: 'tool', uses: 40, costs: [{ timber: 2, stone: 1 }], boosts: { timber: 2 } },
  pickaxe: { slot: 'tool', uses: 40, costs: [{ timber: 1, stone: 2 }], boosts: { quarry: 2, delve: 2 } },
  hoe: { slot: 'tool', uses: 50, costs: [{ timber: 1, stone: 1 }], boosts: { plant: 1.5, tend: 1.5, reap: 1.5 } },
  shears: { slot: 'tool', uses: 60, costs: [{ stone: 2 }], boosts: { shear: 2 } },
  bucket: { slot: 'tool', uses: 80, costs: [{ timber: 2 }], boosts: { milk: 1.5, fish: 1.5 } },
  knife: { slot: 'tool', uses: 50, costs: [{ stone: 1 }], boosts: { butcher: 1.5, hunt: 1.5 } },
  torch: { slot: 'tool', uses: 30, costs: [{ timber: 1, lumen: 1 }], safety: 0.6, anywhere: true },
  lantern: { slot: 'tool', uses: 120, costs: [{ stone: 1, lumen: 2 }], safety: 0.6 },
  cloak: { slot: 'worn', uses: 200, costs: [{ wool: 3 }, { hide: 2 }], warmth: 0.6 },
  boots: { slot: 'worn', uses: 200, costs: [{ hide: 2 }], speed: 1.2 },
});

/** Kinds in a stable order, for signatures and wishlists. @type {ReadonlyArray<string>} */
export const GEAR_KINDS = Object.freeze(Object.keys(GEAR));

/** Blueprint id of the bench crafting needs. @type {string} */
export const WORKBENCH = 'workbench';

/** In-game seconds of wear per use for worn and lit items. @type {number} */
export const WEAR_SECONDS = 45;

/** Empty decay bonus, returned when nothing is worn. */
const NO_BONUS = Object.freeze({ warmth: 1, safety: 1, speed: 1 });

/**
 * A fresh, empty equipment set.
 * @returns {{tools: Object<string, number>, worn: Object<string, number>, wear: number}} Equipment.
 */
export function makeGear() {
  return { tools: {}, worn: {}, wear: 0 };
}

/**
 * Snapshot equipment for a save. Scratch fields are left out.
 * @param {Object} [gear] Equipment from {@link makeGear}.
 * @returns {{tools: Object<string, number>, worn: Object<string, number>, wear: number}} Plain copy.
 */
export function serializeGear(gear) {
  if (!gear) return makeGear();
  return { tools: { ...gear.tools }, worn: { ...gear.worn }, wear: gear.wear || 0 };
}

/**
 * Rebuild equipment from a save, dropping anything unknown or spent.
 * @param {Object} [raw] Previously serialised equipment; may be missing on old saves.
 * @returns {{tools: Object<string, number>, worn: Object<string, number>, wear: number}} Equipment.
 */
export function restoreGear(raw) {
  const gear = makeGear();
  if (!raw || typeof raw !== 'object') return gear;
  for (const bag of ['tools', 'worn']) {
    const src = raw[bag];
    if (!src || typeof src !== 'object') continue;
    for (const kind in src) {
      const spec = GEAR[kind];
      const uses = Number(src[kind]);
      if (spec && (spec.slot === 'worn') === (bag === 'worn') && uses > 0) gear[bag][kind] = Math.min(spec.uses, Math.floor(uses));
    }
  }
  if (typeof raw.wear === 'number' && raw.wear >= 0) gear.wear = raw.wear;
  return gear;
}

/**
 * Find or lazily create an agent's equipment.
 * @param {Object} agent The inhabitant.
 * @returns {{tools: Object<string, number>, worn: Object<string, number>, wear: number}} Equipment.
 */
export function gearOf(agent) {
  if (!agent.gear) agent.gear = makeGear();
  return agent.gear;
}

/**
 * Whether an inhabitant holds or wears a working piece of a kind.
 * @param {Object} agent The inhabitant.
 * @param {string} kind Gear kind.
 * @returns {boolean} True when they have one with uses left.
 */
export function hasTool(agent, kind) {
  const g = gearOf(agent);
  return (g.tools[kind] || 0) > 0 || (g.worn[kind] || 0) > 0;
}

/**
 * The held tool that boosts an action, if any.
 * @param {Object} agent The inhabitant.
 * @param {string} actionId Action id.
 * @returns {string|null} Tool kind, or null when nothing helps.
 */
export function toolFor(agent, actionId) {
  const g = gearOf(agent);
  let best = null;
  let bestBoost = 1;
  for (const kind in g.tools) {
    const spec = GEAR[kind];
    const boost = spec && spec.boosts ? spec.boosts[actionId] : 0;
    if (g.tools[kind] > 0 && boost > bestBoost) { best = kind; bestBoost = boost; }
  }
  return best;
}

/**
 * How much more an action yields with the tools in hand.
 * @param {Object} agent The inhabitant.
 * @param {string} actionId Action id.
 * @returns {number} Multiplier, 1 with no useful tool.
 */
export function yieldMultiplier(agent, actionId) {
  const kind = toolFor(agent, actionId);
  return kind ? GEAR[kind].boosts[actionId] : 1;
}

/**
 * Spend one use of a piece. At zero it breaks, is dropped, and the log says so.
 * @param {Object} agent The inhabitant.
 * @param {string} kind Gear kind.
 * @param {Object} [ctx] Sim context with `society.log`, when a break should be recorded.
 * @returns {boolean} True when the piece broke on this use.
 */
export function useTool(agent, kind, ctx) {
  const g = gearOf(agent);
  const spec = GEAR[kind];
  if (!spec) return false;
  const bag = spec.slot === 'worn' ? g.worn : g.tools;
  if (!(bag[kind] > 0)) return false;
  bag[kind] -= 1;
  if (bag[kind] > 0) return false;
  delete bag[kind];
  const line = `${agent.name}'s ${kind} ${spec.slot === 'worn' ? 'wore through' : 'broke'}.`;
  if (typeof agent.remember === 'function') agent.remember(`My ${kind} ${spec.slot === 'worn' ? 'is worn through' : 'broke'}.`);
  if (ctx && ctx.society && ctx.society.log) ctx.society.log.record('event', agent.id, line, { kind, broke: true });
  return true;
}

/**
 * Give an inhabitant a freshly made piece.
 * @param {Object} agent The inhabitant.
 * @param {string} kind Gear kind.
 * @returns {boolean} False for an unknown kind.
 */
export function equip(agent, kind) {
  const spec = GEAR[kind];
  if (!spec) return false;
  const g = gearOf(agent);
  (spec.slot === 'worn' ? g.worn : g.tools)[kind] = spec.uses;
  return true;
}

/**
 * Decay multipliers from what is worn and held. A cloak slows warmth loss; a
 * torch or lantern slows safety loss after dark; boots quicken the step.
 * @param {Object} agent The inhabitant.
 * @param {boolean} [night=true] Whether it is night, which is when light matters.
 * @returns {{warmth: number, safety: number, speed: number}} Multipliers, 1 for none.
 */
export function wornBonus(agent, night = true) {
  const g = agent.gear;
  if (!g) return NO_BONUS;
  const lit = night && ((g.tools.torch || 0) > 0 || (g.tools.lantern || 0) > 0);
  const cloak = (g.worn.cloak || 0) > 0;
  const boots = (g.worn.boots || 0) > 0;
  if (!lit && !cloak && !boots) return NO_BONUS;
  const b = g.bonus || (g.bonus = { warmth: 1, safety: 1, speed: 1 });
  b.warmth = cloak ? GEAR.cloak.warmth : 1;
  b.safety = lit ? GEAR.torch.safety : 1;
  b.speed = boots ? GEAR.boots.speed : 1;
  return b;
}

/**
 * The agent's decay profile with worn gear applied, for `decayNeeds`. Returns
 * the agent's own profile untouched when nothing is worn, and a reused scratch
 * object otherwise, so the tick allocates nothing.
 * @param {Object} agent The inhabitant, with `profile` and `gear`.
 * @param {boolean} night Whether it is night.
 * @returns {Object<string, number>} Decay multipliers keyed by need.
 */
export function gearedProfile(agent, night) {
  const bonus = wornBonus(agent, night);
  if (bonus === NO_BONUS) return agent.profile;
  const g = agent.gear;
  const p = g.profile || (g.profile = {});
  for (const key in agent.profile) p[key] = agent.profile[key];
  p.warmth *= bonus.warmth;
  p.safety *= bonus.safety;
  return p;
}

/**
 * Wear down what is worn and what is burning: one use every {@link WEAR_SECONDS}
 * for the cloak and boots, and for a torch or lantern only at night.
 * @param {Object} agent The inhabitant.
 * @param {number} dt Elapsed in-game seconds.
 * @param {Object} ctx Sim context with `night` and `society.log`.
 * @returns {void}
 */
export function wearGear(agent, dt, ctx) {
  const g = agent.gear;
  if (!g) return;
  g.wear += dt;
  if (g.wear < WEAR_SECONDS) return;
  g.wear -= WEAR_SECONDS;
  for (const kind in g.worn) useTool(agent, kind, ctx);
  if (ctx.night) {
    if (g.tools.torch > 0) useTool(agent, 'torch', ctx);
    else if (g.tools.lantern > 0) useTool(agent, 'lantern', ctx);
  }
}

/**
 * The recipe an inhabitant would use for a kind given what is in stock: the
 * first affordable alternative, or the first listed when none is.
 * @param {string} kind Gear kind.
 * @param {Object<string, number>} [stock] The settlement's stock.
 * @returns {Object<string, number>|null} Resource costs, or null for an unknown kind.
 */
export function costOf(kind, stock) {
  const spec = GEAR[kind];
  if (!spec) return null;
  if (stock) for (const cost of spec.costs) if (affordable(cost, stock)) return cost;
  return spec.costs[0];
}

/**
 * Whether a stock covers a recipe.
 * @param {Object<string, number>} cost Resource costs.
 * @param {Object<string, number>} stock The settlement's stock.
 * @returns {boolean} True when every line is covered.
 */
export function affordable(cost, stock) {
  for (const key in cost) if ((stock[key] || 0) < cost[key]) return false;
  return true;
}

/**
 * Whether a kind can be made right now: the stock covers a recipe and, for
 * anything but a torch, the workbench stands.
 * @param {string} kind Gear kind.
 * @param {Object<string, number>} stock The settlement's stock.
 * @param {Object} settlement The settlement, read for `built`.
 * @returns {boolean} True when crafting could begin.
 */
export function canCraft(kind, stock, settlement) {
  const spec = GEAR[kind];
  if (!spec || !stock) return false;
  if (!spec.anywhere && !(settlement && settlement.built && settlement.built.has(WORKBENCH))) return false;
  for (const cost of spec.costs) if (affordable(cost, stock)) return true;
  return false;
}
