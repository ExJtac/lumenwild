/**
 * @file What inhabitants say: vote reasoning, refusals, and what they settle for
 * themselves when a need gets pressing.
 *
 * Every line has a local, deterministic form that needs no network. The model is
 * an enrichment pass only — if `/api/council` is unavailable, slow, or returns
 * something malformed, the settlement still argues in its own voice. That is a
 * hard requirement: the council must be usable offline, so the template layer is
 * written to be good enough to ship on its own.
 *
 * @module systems/dialogue
 */

/** Request timeout for enrichment, in milliseconds. @type {number} */
const TIMEOUT = 9000;

/** Cache of enrichment results, keyed by request signature. @type {Map<string,string>} */
const cache = new Map();

/** Set false after the first failure so we stop hammering a dead server. */
let enrichmentAvailable = true;

/**
 * Pick a deterministic element so the same member says the same thing about the
 * same option every time the panel re-renders.
 * @param {string[]} lines Candidate lines.
 * @param {string} salt Stable key.
 * @returns {string} One line.
 */
function pick(lines, salt) {
  let h = 2166136261;
  for (let i = 0; i < salt.length; i += 1) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return lines[Math.abs(h) % lines.length];
}

/**
 * Why a member backs an option, in their own register.
 * @param {Object} member The agent voting.
 * @param {Object} option The option they chose.
 * @param {Object} ballot Their ballot, for confidence.
 * @returns {string} One sentence.
 */
export function voteReason(member, option, ballot) {
  const t = member.traits;
  const firm = ballot && ballot.confidence > 0.55;
  const salt = `${member.id}:${option.id}:${firm ? 'firm' : 'soft'}`;

  if (t.deference > 0.85) {
    return pick([
      `Seems sensible. I would back it either way.`,
      `Yes. That is roughly what I was going to say.`,
      `No objection here. None.`,
    ], salt);
  }
  if (t.grit > 0.85) {
    return pick([
      `It is the only option that does not flinch. ${firm ? 'I am not moving on this.' : ''}`.trim(),
      `Someone has to carry it. I will.`,
      `The rest are excuses dressed as plans.`,
    ], salt);
  }
  if (t.diligence < 0.25) {
    return pick([
      `Least work for the most settled outcome. Obviously.`,
      `I could be talked out of it. Easily.`,
      `Fine by me, so long as it is not me digging.`,
    ], salt);
  }
  if (t.guile > 0.8) {
    return pick([
      `It leaves us options later. The others close doors.`,
      `I would ask who benefits, and then vote for this.`,
      `On the record: this is the defensible choice.`,
    ], salt);
  }
  if (t.curiosity > 0.85) {
    return pick([
      `It is the only one that teaches us anything.`,
      `We do not know enough yet, and this is how we find out.`,
      `I want to see what happens.`,
    ], salt);
  }
  if (t.warmth > 0.85) {
    return pick([
      `It is the one nobody gets hurt by.`,
      `Count the people first. This counts them.`,
      `We can live with each other after this one.`,
    ], salt);
  }
  if (t.conviction > 0.85) {
    return pick([
      `It is correct. That is the whole argument.`,
      `The others fail later, where it costs more.`,
      `I have seen the alternative. No.`,
    ], salt);
  }
  return pick([
    `It holds up. That is enough for me.`,
    `Best of the three, on balance.`,
    `I can defend this one tomorrow.`,
  ], salt);
}

/**
 * What a member says when the Leader's directive moves them.
 * @param {Object} member The agent.
 * @param {Object} ballot Their reconvened ballot.
 * @returns {string} One sentence.
 */
export function movedLine(member, ballot) {
  const t = member.traits;
  const salt = `${member.id}:moved:${ballot.choice}`;
  if (t.deference > 0.85) return pick(['That is what I meant all along.', 'The Leader is right, plainly.', 'Changed. Gladly.'], salt);
  if (t.conviction > 0.8) return pick(['I still think I was right. I will carry it anyway.', 'Against my read. With the Leader.', 'Noted, and complied with.'], salt);
  if (t.guile > 0.8) return pick(['I will move. Remember that I did.', 'Fine. I am owed one.', 'Agreed, for now.'], salt);
  return pick(['The Leader makes a fair point.', 'I can see it that way.', 'Alright. I am with it.'], salt);
}

/**
 * What a member says when they refuse to move.
 * @param {Object} member The agent.
 * @param {Object} ballot Their reconvened ballot.
 * @returns {string} One sentence.
 */
export function heldLine(member, ballot) {
  const t = member.traits;
  const salt = `${member.id}:held:${ballot.wasChoice}`;
  if (t.grit > 0.85) return pick(['No. I will say it plainly: no.', 'You can order it. I will not vote for it.', 'I have stood in the dark. You have not.'], salt);
  if (t.conviction > 0.85) return pick(['With respect, the Leader is wrong.', 'I am not persuaded and I will not pretend to be.', 'My position stands.'], salt);
  if (t.guile > 0.8) return pick(['I would like my objection recorded.', 'I am not opposing. I am abstaining loudly.', 'Let the ledger show I warned us.'], salt);
  if (t.curiosity > 0.85) return pick(['We are deciding without knowing. I cannot back that.', 'Ask me again when we have measured it.', 'That is a guess with a title.'], salt);
  return pick(['I hear it. I still disagree.', 'Not this one.', 'I hold.'], salt);
}

/** What an inhabitant does for themselves, by need. @type {Object<string, string[]>} */
const ACTED = {
  nourishment: ['went to the stores and ate without asking.', 'took a share from the stockpile and thought nothing of it.'],
  energy: ['left the work unfinished and slept.', 'stopped, finally, and lay down.'],
  hydration: ['walked to the water and drank until it hurt.', 'put everything down and went for water.'],
  warmth: ['raised a windbreak without waiting for a vote.', 'dragged a bedroll nearer the hearth.'],
  safety: ['walked the ridge alone to see what was out there.', 'barred the door and set a watch without being asked.'],
  belonging: ['sought someone out and started talking.', 'sat down beside the nearest working hand and stayed there.'],
  purpose: ['settled on a task and got to work on it.', 'decided what the work was, and started it.'],
};

/** What an inhabitant endures instead, by need. @type {Object<string, string[]>} */
const ENDURED = {
  nourishment: ['went hungry rather than draw on the stores.', 'tightened a belt and said nothing about it.'],
  energy: ['stayed on task well past exhaustion.', 'kept standing, badly.'],
  hydration: ['worked dry-mouthed rather than walk to the water.', 'kept going thirsty.'],
  warmth: ['slept cold again.', 'endured another night without a roof.'],
  safety: ['lay awake listening, and did nothing.', 'kept the fear private.'],
  belonging: ['stayed apart, and stopped expecting otherwise.', 'let another day pass without speaking to anyone.'],
  purpose: ['drifted through the day without settling on anything.', 'worked without believing in any of it.'],
};

/**
 * What an inhabitant decides to do about their own pressing need, unprompted.
 *
 * Nobody is asked and nobody is waiting on an answer: the inhabitant resolves it
 * out of their own character. Grit and conviction push toward acting; deference
 * pushes toward waiting for an instruction that is never going to come, so the
 * most biddable inhabitants are the ones who quietly endure. Urgency overrides
 * temperament — starving overrules being agreeable about it.
 *
 * @param {Object} agent The inhabitant deciding.
 * @returns {{need: string, acted: boolean, delta: number, line: string}|null} The
 *   decision and the chronicle line for it, or null when nothing is pressing.
 */
export function selfResolution(agent) {
  const { key, value } = agent.pressing;
  if (value > 0.3) return null;

  const t = agent.traits;
  const initiative = t.grit * 0.4 + t.conviction * 0.35 + (1 - t.deference) * 0.25;
  // The emptier the need, the less temperament gets a say.
  const urgency = 1 - value / 0.3;
  const acted = initiative + urgency * 0.5 > 0.55;

  const salt = `${agent.id}:${key}:${agent.journal.length}`;
  const texts = (acted ? ACTED : ENDURED)[key] || (acted ? ['found a way through it.'] : ['bore it.']);

  return {
    need: key,
    acted,
    delta: acted ? 0.4 : 0,
    line: `${agent.name} ${pick(texts, salt)}`,
  };
}

/**
 * Optionally enrich a set of council lines through the model.
 *
 * Resolves to `null` on any failure, and never throws. Callers render the local
 * lines first and only replace them if this resolves with something valid, so a
 * slow or missing server is invisible.
 *
 * @param {Object} payload Council context: { title, question, speakers }.
 * @returns {Promise<Object<string,string>|null>} Map of speaker id to line, or null.
 */
export async function enrichCouncil(payload) {
  if (!enrichmentAvailable) return null;
  const signature = JSON.stringify(payload);
  if (cache.has(signature)) return JSON.parse(cache.get(signature));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch('/api/council', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: signature,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const data = await response.json();
    if (!data || typeof data.lines !== 'object' || data.lines === null) return null;

    const lines = {};
    for (const [id, text] of Object.entries(data.lines)) {
      if (typeof text !== 'string') continue;
      const trimmed = text.trim();
      if (!trimmed || trimmed.length > 240) continue;
      lines[id] = trimmed;
    }
    if (!Object.keys(lines).length) return null;
    cache.set(signature, JSON.stringify(lines));
    return lines;
  } catch {
    // One failure is enough; the settlement speaks for itself from here.
    enrichmentAvailable = false;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether model enrichment is still believed to be reachable.
 * @returns {boolean} Availability flag.
 */
export const isEnrichmentAvailable = () => enrichmentAvailable;
