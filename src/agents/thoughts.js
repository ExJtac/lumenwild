/**
 * @file What an inhabitant is thinking, in their own words, at four moments.
 *
 * Before a decision: the reasoning — the need that pressed, the state of the
 * stores, what they chose and what they passed over, straight from the ranked
 * field the scorer produced. During: the task from the inside. After: what it
 * came to, with numbers. Musing: worries and hopes drawn from how they feel,
 * and a note about someone else drawn from what they have seen.
 *
 * Every line is local and deterministic, so the stream never waits on a
 * server; a model can later rewrite these in a richer voice.
 *
 * @module agents/thoughts
 */

/**
 * Deterministic pick, so the same person in the same spot says the same thing.
 * @param {string[]} lines Options.
 * @param {string} salt Anything stable.
 * @returns {string} One line.
 */
function pick(lines, salt) {
  let h = 2166136261;
  for (let i = 0; i < salt.length; i += 1) { h ^= salt.charCodeAt(i); h = Math.imul(h, 16777619); }
  return lines[Math.abs(h) % lines.length];
}

/** Why each action is worth doing, in the first person. */
const WHY = Object.freeze({
  rest: (a, c) => c.night ? 'it is dark and I am done for the day' : 'I am running on nothing',
  relax: () => 'an hour by the fire would put me right',
  eat: (a, c) => c.settlement.stock.forage > 0 ? 'there is food in the store and I am hungry' : 'I am hungry and there is almost nothing to eat',
  drink: () => 'my mouth is dry and the water is a walk away',
  warm: (a, c) => c.night ? 'the cold is in my hands' : 'I cannot get warm',
  forage: (a, c) => `the store is at ${c.settlement.stock.forage} and someone has to fill it`,
  timber: (a, c) => `we have ${c.settlement.stock.timber} timber and walls do not cut themselves`,
  quarry: (a, c) => `stone is at ${c.settlement.stock.stone} and every wall wants more`,
  delve: () => 'the lumen is down there and nobody else is going',
  build: (a, c) => c.settlement.currentBlueprint ? `the ${c.settlement.currentBlueprint.label} is not going to raise itself` : 'there is something to build',
  socialise: () => 'I have not spoken to anyone in too long',
  patrol: (a, c) => c.night ? 'the dark needs watching' : 'someone should walk the line',
  explore: () => 'I want to know what is past the ridge',
  loaf: (a) => a.traits.diligence < 0.3 ? 'nobody is looking' : 'I have earned a moment',
  haul: (a) => `I am carrying ${a.carrying ? a.carrying.amount + ' ' + a.carrying.key : 'a load'} and it is not getting lighter`,
});

/** The task from the inside, by action. */
const DURING = Object.freeze({
  rest: ['Half asleep. The ground is hard.', 'Eyes closed. Listening anyway.', 'Warm under the roof. Let the day go.'],
  relax: ['The fire does the talking for a while.', 'Nothing to carry for an hour. Good.'],
  eat: ['Better already.', 'Eating too fast. Cannot help it.'],
  drink: ['Cold water. Good.', 'Should have come sooner.'],
  warm: ['Feeling comes back into my fingers.', 'The hearth is the best thing we have built.'],
  forage: ['Moss under the nails. Basket filling.', 'Slow work. Honest work.'],
  timber: ['Hands ache. The trunk is giving.', 'Sap on everything.'],
  quarry: ['Dust in my teeth.', 'The chalkrib splits clean if you hit it right.'],
  delve: ['It glows down here. I do not like how much I like it.', 'Deeper than I meant to go.'],
  build: ['One more cell. Then another.', 'It is starting to look like something.'],
  socialise: ['Good to hear another voice.', 'I am talking too much. Do not care.'],
  patrol: ['Nothing moves. Nothing has to.', 'Every shadow is a shape until it is not.'],
  explore: ['The valley falls away out here.', 'Nobody has stood on this.'],
  loaf: ['Watching the sky do nothing.', 'I should be working. I am not.'],
  haul: ['Heavier every step.', 'Nearly there. Do not drop it.'],
});

/**
 * The reasoning behind a decision, from the scored field.
 * @param {import('./agent.js').Agent} agent The decider.
 * @param {Array<{id: string, score: number}>} ranked Every action, scored, best first.
 * @param {Object} plan The plan chosen.
 * @param {Object} ctx Sim context.
 * @returns {string} A first-person paragraph.
 */
export function beforeThought(agent, ranked, plan, ctx) {
  const { key, value } = agent.pressing;
  const salt = `${agent.id}:${plan.action}:${agent.journal.length}`;
  const parts = [];

  if (value < 0.3) {
    parts.push(pick({
      energy: ['I can barely stand.', 'I need to lie down before I fall down.'],
      nourishment: ['My stomach is the loudest thing here.', 'I have not eaten properly in a day.'],
      hydration: ['My throat is dry.', 'Water. Before anything else.'],
      warmth: ['I cannot feel my hands.', 'The cold has got in.'],
      safety: ['Something is wrong out there and I know it.', 'I keep looking over my shoulder.'],
      belonging: ['Nobody has said my name today.', 'I could disappear and it would take a day to notice.'],
      purpose: ['What is any of this for.', 'I have done nothing that mattered in days.'],
    }[key] || ['Something is wrong.'], salt));
  }

  const why = WHY[plan.action] ? WHY[plan.action](agent, ctx) : 'it needs doing';
  const runner = ranked.find((r) => r.id !== plan.action);
  const margin = runner ? ranked[0].score - runner.score : 1;
  const verb = plan.verb.replace(/^(the )?/, '');
  if (runner && margin < 0.15) {
    parts.push(`${cap(verb)}, because ${why} — though ${runner.id === 'loaf' ? 'doing nothing' : runner.id} was a close second.`);
  } else if (runner) {
    parts.push(`${cap(verb)}, because ${why}. ${cap(runner.id === 'loaf' ? 'idling' : runner.id)} can wait.`);
  } else {
    parts.push(`${cap(verb)}, because ${why}.`);
  }

  if (agent.affect.anxiety > 0.55) parts.push(pick(['Trying not to think about the night.', 'My hands are not steady.'], salt + 'x'));
  else if (agent.affect.excitement > 0.55) parts.push(pick(['Good. I wanted this.', 'Let me at it.'], salt + 'x'));
  else if (agent.affect.resentment > 0.5) parts.push(pick(['Not that anyone will thank me.', 'I remember who decided this.'], salt + 'x'));
  return parts.join(' ');
}

/**
 * The task from the inside, halfway through.
 * @param {import('./agent.js').Agent} agent The worker.
 * @returns {string} One line.
 */
export function duringThought(agent) {
  const action = agent.plan ? agent.plan.action : 'loaf';
  const lines = DURING[action] || DURING.loaf;
  const line = pick(lines, `${agent.id}:${action}:${agent.journal.length}:d`);
  if (agent.needs.energy < 0.25 && agent.plan && agent.plan.working) return `${line} Arms like lead.`;
  return line;
}

/**
 * What it came to.
 * @param {import('./agent.js').Agent} agent The worker.
 * @param {Object} plan The finished plan.
 * @param {Object} ctx Sim context.
 * @returns {string} One or two lines.
 */
export function afterThought(agent, plan, ctx) {
  const salt = `${agent.id}:${plan.action}:${agent.journal.length}:a`;
  const s = ctx.settlement.stock;
  const mine = agent.contribution;
  switch (plan.action) {
    case 'forage': return `Forage in the store: ${s.forage}. I have brought ${mine.forage || 0} of it.`;
    case 'timber': return `Timber at ${s.timber}. ${mine.timber || 0} of that is mine.`;
    case 'quarry': return `Stone at ${s.stone}. My share so far: ${mine.stone || 0}.`;
    case 'delve': return `Lumen banked: ${s.lumen}. It still glows on my hands.`;
    case 'build': {
      const next = ctx.settlement.currentBlueprint;
      const left = ctx.settlement.queue.length;
      if (!next) return 'Nothing left to raise. That is a strange feeling.';
      return `${left} cells left on the ${next.label}. I have laid ${mine.built || 0} in all.`;
    }
    case 'explore': return `Charted: ${ctx.settlement.charted}. ${pick(['There is more valley than we thought.', 'I will go further next time.'], salt)}`;
    case 'patrol': return pick(['Quiet watch. The others can sleep.', 'Nothing came. Nothing needed to.'], salt);
    case 'socialise': {
      const other = ctx.society.nearestTo(agent, 14);
      return other ? `Talked with ${other.name}. ${agent.opinions[other.id] > 0.3 ? 'I like them more each time.' : 'We manage.'}` : 'Talked to the fire, mostly.';
    }
    case 'eat': return s.forage > 3 ? 'Fed. The store can take it.' : `Fed, but the store is at ${s.forage}. Someone should forage.`;
    case 'drink': return 'Water in me. I can think again.';
    case 'haul': return `Unloaded. ${pick(['My back will remember that.', 'The store looks a little less thin.'], salt)}`;
    case 'rest': return agent.needs.energy > 0.7 ? pick(['Slept well. The day can come.', 'Rested. Properly, for once.'], salt) : pick(['Slept, some.', 'Up. Not rested. Up.'], salt);
    case 'relax': return pick(['Better. The fire helps.', 'Sat long enough. Back to it.'], salt);
    case 'warm': return 'Warm through. Now what.';
    default: return pick(['Done, for what it was.', 'That is that.'], salt);
  }
}

/**
 * A stray thought between tasks: a worry, a hope, or a note on someone else.
 * @param {import('./agent.js').Agent} agent The thinker.
 * @param {Object} ctx Sim context.
 * @returns {{text: string, about: string|null}} The thought and who it is about.
 */
export function museThought(agent, ctx) {
  const salt = `${agent.id}:${Math.floor(ctx.society.elapsed / 70)}`;
  const a = agent.affect;
  const s = ctx.settlement;

  // A note about someone else, drawn from what can be seen: who carries, who does not.
  const others = ctx.society.agents.filter((o) => o !== agent);
  const total = (o) => Object.values(o.contribution).reduce((n, v) => n + (typeof v === 'number' ? v : 0), 0);
  const idle = others.slice().sort((x, y) => total(x) - total(y))[0];
  const carrier = others.slice().sort((x, y) => total(y) - total(x))[0];
  const roll = Math.abs(salt.length * 7 + agent.id.charCodeAt(0)) % 5;

  if (roll === 0 && idle && total(idle) < total(carrier) * 0.3) {
    agent.bond(idle, -0.03 * (1 - agent.traits.warmth));
    return { about: idle.id, text: pick([`${idle.name} has not lifted a hand that I have seen.`, `If ${idle.name} did half of what ${carrier.name} does we would have a roof by now.`, `${idle.name} is ${idle.verb}. Again.`], salt) };
  }
  if (roll === 1 && carrier) {
    agent.bond(carrier, 0.02);
    return { about: carrier.id, text: pick([`${carrier.name} carries this place.`, `Whatever else, ${carrier.name} works.`], salt) };
  }
  if (a.anxiety > 0.45) {
    return { about: null, text: pick([`If the cold holds we need the ${s.currentBlueprint ? s.currentBlueprint.label : 'walls'} before anything.`, 'I keep counting the food.', 'Something is out past the ridge. I do not want to be right.', `${s.stock.forage} forage for ${ctx.society.agents.length} of us. Do the sum.`], salt) };
  }
  if (a.hope > 0.55) {
    return { about: null, text: pick(['This could be a real place, one day.', `When the ${s.currentBlueprint ? s.currentBlueprint.label : 'tower'} is up I will believe it.`, 'Better than where we came from. I think.'], salt) };
  }
  if (a.resentment > 0.4) {
    return { about: null, text: pick(['I did not agree to that. Nobody asked.', 'The council decides and the rest of us carry it.', 'I will remember who voted how.'], salt) };
  }
  if (a.weariness > 0.6) {
    return { about: null, text: pick(['I could sleep for a season.', 'Every day the same ache.'], salt) };
  }
  return { about: null, text: pick(['The light on the lumen is different tonight.', 'I wonder what the rest of the world looks like.', 'Enough for today. Maybe.', 'The valley is quiet. I like it quiet.'], salt) };
}

/**
 * Decide, think, and write it down. One call from `agent.decide`.
 * @param {import('./agent.js').Agent} agent The decider.
 * @param {Array} ranked Scored field.
 * @param {Object} plan Chosen plan.
 * @param {Object} ctx Sim context.
 * @returns {void}
 */
export function recordDecision(agent, ranked, plan, ctx) {
  agent.think = beforeThought(agent, ranked, plan, ctx);
  ctx.society.log.record('thought', agent.id, agent.think, {
    phase: 'decide', action: plan.action, feeling: agent.feeling,
    ranked: ranked.slice(0, 3).map((r) => [r.id, Math.round(r.score * 100) / 100]),
  });
}

/**
 * A stray thought, written down.
 * @param {import('./agent.js').Agent} agent The thinker.
 * @param {Object} ctx Sim context.
 * @returns {void}
 */
export function muse(agent, ctx) {
  const m = museThought(agent, ctx);
  ctx.society.log.record('thought', agent.id, m.text, { phase: 'muse', about: m.about, feeling: agent.feeling });
}

/**
 * A finished plan, reflected on and written down.
 * @param {import('./agent.js').Agent} agent The worker.
 * @param {Object} plan The finished plan.
 * @param {Object} ctx Sim context.
 * @returns {void}
 */
export function recordFinish(agent, plan, ctx) {
  // The valley sometimes gives something back for going out into it.
  if (ctx.society.treasure) ctx.society.treasure.onFinish(agent, plan);
  if (plan.working && plan.action !== 'haul') {
    ctx.society.log.record('work', agent.id, `${agent.name} finished ${plan.verb}.`, { action: plan.action, cell: plan.cell || null });
  }
  ctx.society.log.thought(agent, afterThought(agent, plan, ctx), 'after');
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
