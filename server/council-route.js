/**
 * @file Pure request handling for `POST /api/council`.
 *
 * Kept out of `server/index.js` to stay inside that file's line budget, and
 * because these three functions are pure: validation, prompt construction and
 * response parsing, with no I/O and no access to the credential. `index.js`
 * supplies the model call.
 *
 * The client already renders a complete local line for every speaker before this
 * is ever consulted, so a partial or empty result here is never a failure — it
 * just means fewer lines get replaced.
 *
 * @module server/council-route
 */

/** Caps on an untrusted council payload. @readonly */
export const COUNCIL_LIMITS = Object.freeze({
  speakers: 8,
  nameChars: 48,
  titleChars: 120,
  questionChars: 220,
  optionChars: 80,
  options: 6,
  lineChars: 200,
});

/**
 * Strip a string to a safe, bounded form.
 * @param {*} value Untrusted value.
 * @param {number} max Maximum length.
 * @returns {string} Cleaned string, possibly empty.
 */
const clean = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max) : '';

/**
 * Validate an untrusted `/api/council` payload.
 * @param {*} payload Parsed request body.
 * @returns {{ok: true, value: Object}|{ok: false, error: string}} Validation result.
 */
export function validateCouncilPayload(payload, maxSpeakers = COUNCIL_LIMITS.speakers) {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'Body must be an object.' };

  const title = clean(payload.title, COUNCIL_LIMITS.titleChars);
  const question = clean(payload.question, COUNCIL_LIMITS.questionChars);
  if (!title || !question) return { ok: false, error: 'title and question are required.' };

  if (!Array.isArray(payload.speakers) || payload.speakers.length === 0) {
    return { ok: false, error: 'speakers must be a non-empty array.' };
  }
  if (payload.speakers.length > maxSpeakers) {
    return { ok: false, error: `speakers must hold at most ${maxSpeakers} entries.` };
  }

  const speakers = [];
  for (const entry of payload.speakers) {
    if (!entry || typeof entry !== 'object') return { ok: false, error: 'each speaker must be an object.' };
    const id = clean(entry.id, COUNCIL_LIMITS.nameChars);
    const name = clean(entry.name, COUNCIL_LIMITS.nameChars);
    if (!id || !name) return { ok: false, error: 'each speaker needs an id and a name.' };
    speakers.push({
      id,
      name,
      epithet: clean(entry.epithet, COUNCIL_LIMITS.nameChars),
      role: clean(entry.role, COUNCIL_LIMITS.nameChars),
      mood: clean(entry.mood, COUNCIL_LIMITS.nameChars),
      choice: clean(entry.choice, COUNCIL_LIMITS.optionChars),
      traits: sketchTraits(entry.traits),
    });
  }

  const options = [];
  if (Array.isArray(payload.options)) {
    for (const option of payload.options.slice(0, COUNCIL_LIMITS.options)) {
      if (!option || typeof option !== 'object') continue;
      const id = clean(option.id, COUNCIL_LIMITS.optionChars);
      const label = clean(option.label, COUNCIL_LIMITS.optionChars);
      if (id && label) options.push({ id, label });
    }
  }

  return { ok: true, value: { title, question, speakers, options } };
}

/**
 * Reduce a trait block to a few adjectives, so no numeric model of a person
 * leaves this process.
 * @param {*} traits Untrusted trait map.
 * @returns {string} Short descriptor, possibly empty.
 */
function sketchTraits(traits) {
  if (!traits || typeof traits !== 'object') return '';
  const words = [];
  const at = (key) => (typeof traits[key] === 'number' ? traits[key] : 0.5);
  if (at('grit') > 0.8) words.push('fearless');
  else if (at('grit') < 0.25) words.push('timid');
  if (at('diligence') < 0.25) words.push('work-shy');
  else if (at('diligence') > 0.85) words.push('tireless');
  if (at('deference') > 0.85) words.push('eager to agree with the Leader');
  else if (at('deference') < 0.2) words.push('unimpressed by authority');
  if (at('guile') > 0.85) words.push('calculating');
  if (at('warmth') > 0.85) words.push('warm');
  else if (at('warmth') < 0.2) words.push('cold');
  if (at('curiosity') > 0.85) words.push('insatiably curious');
  return words.slice(0, 3).join(', ');
}

/**
 * Build the prompt asking for one line of dialogue per speaker.
 * @param {Object} value Validated payload.
 * @returns {string} Prompt text.
 */
export function buildCouncilPrompt(value) {
  const roster = value.speakers.map((s) => {
    const backing = s.choice ? ` backs "${s.choice}"` : '';
    const sketch = s.traits ? ` (${s.traits})` : '';
    const mood = s.mood ? `, currently ${s.mood}` : '';
    return `- ${s.id}: ${s.name}, ${s.epithet || s.role}${sketch}${mood}${backing}`;
  }).join('\n');

  const options = value.options.length
    ? `\nOptions on the floor:\n${value.options.map((o) => `- ${o.id}: ${o.label}`).join('\n')}`
    : '';

  return [
    'You write dialogue for an original settlement-survival world called Lumenwild.',
    'The Supreme Council is in session. Write ONE line of spoken dialogue for each member below,',
    'in their own voice, stating their position on the matter. Each line must be under 200 characters,',
    'plain spoken, no stage directions, no quotation marks, no names prefixed.',
    'Do not reference any existing commercial game.',
    '',
    `Matter: ${value.title}`,
    `Question: ${value.question}`,
    options,
    '',
    'Members:',
    roster,
    '',
    'Reply with ONLY a JSON object mapping each member id to their line, and nothing else.',
    'Example: {"someid": "Their line here.", "otherid": "Another line."}',
  ].join('\n');
}

/**
 * Parse a model reply into a bounded id-to-line map.
 * @param {string} text Raw model output.
 * @param {Array<{id: string}>} speakers Speakers that were asked for.
 * @returns {Object<string, string>} Valid lines only, possibly empty.
 */
export function parseCouncilLines(text, speakers) {
  const lines = {};
  if (typeof text !== 'string') return lines;

  // Models commonly wrap JSON in prose or a fence; take the outermost object.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return lines;

  let parsed;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return lines;
  }
  if (!parsed || typeof parsed !== 'object') return lines;

  const allowed = new Set(speakers.map((s) => s.id));
  for (const [id, value] of Object.entries(parsed)) {
    if (!allowed.has(id) || typeof value !== 'string') continue;
    const line = value.replace(/[\u0000-\u001f]/g, ' ').replace(/^["']|["']$/g, '').trim();
    if (line.length > 0 && line.length <= COUNCIL_LIMITS.lineChars) lines[id] = line;
  }
  return lines;
}
