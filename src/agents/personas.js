/**
 * @file The eighteen inhabitants of the Lumenwild settlement.
 *
 * Traits are all 0..1 and drive every autonomous decision the sim makes:
 * - `grit`       resolve under pressure. 1 walks into the dark alone.
 * - `diligence`  work ethic. 0 finds a reason to sit down.
 * - `deference`  how far the Leader's directive moves them at reconvene.
 * - `conviction` how hard they hold a position once taken.
 * - `warmth`     sociability, and how much they weigh others' needs.
 * - `curiosity`  drive to wander, map and dig.
 * - `volatility` emotional swing; amplifies mood shifts either way.
 * - `guile`      willingness to manoeuvre rather than argue straight.
 *
 * `deference` and `conviction` are deliberately independent: a high-deference,
 * high-conviction member argues hard and then genuinely comes around, while a
 * high-deference, low-conviction member folds instantly and means none of it.
 *
 * @module agents/personas
 */

/** Seats on the Supreme Council. The Leader sits above all six. @type {number} */
export const COUNCIL_SEATS = 6;

/** Hard population cap. @type {number} */
export const POPULATION_CAP = 18;

/**
 * @typedef {Object} Persona
 * @property {string} id Stable key.
 * @property {string} name Display name.
 * @property {string} epithet How the settlement refers to them.
 * @property {string} pronouns Subject/object pair.
 * @property {string} role Their standing job.
 * @property {boolean} council Whether they hold a council seat.
 * @property {Object} traits Trait scores, all 0..1.
 * @property {number[]} palette Body, accent and trim colours.
 * @property {string} bio One line of who they are.
 * @property {string[]} quips Lines they fall back on when the model is offline.
 */

/** @type {ReadonlyArray<Persona>} */
export const PERSONAS = Object.freeze([
  {
    id: 'vashti', name: 'Vashti Corr', epithet: 'the Iron Warden', pronouns: 'she/her',
    role: 'warden', council: true,
    traits: { grit: 0.98, diligence: 0.86, deference: 0.14, conviction: 0.95, warmth: 0.28, curiosity: 0.40, volatility: 0.33, guile: 0.22 },
    palette: [0x3d4450, 0x8d2f2f, 0xd8d2c4],
    bio: 'Stands the night watch alone and considers that a reasonable arrangement.',
    quips: ['The dark does not negotiate.', 'I will hold the line. Someone has to.', 'Say the word or get out of my way.'],
  },
  {
    id: 'odo', name: 'Odo Pell', epithet: 'the Agreeable', pronouns: 'he/him',
    role: 'quartermaster', council: true,
    traits: { grit: 0.18, diligence: 0.24, deference: 0.97, conviction: 0.09, warmth: 0.72, curiosity: 0.26, volatility: 0.44, guile: 0.35 },
    palette: [0x6d6a55, 0xc8b273, 0xefe6cf],
    bio: 'Has never finished a sentence that disagreed with whoever spoke last.',
    quips: ['Whatever the Leader thinks is best, obviously.', 'I was going to say exactly that.', 'No notes. None at all.'],
  },
  {
    id: 'marrow', name: 'Marrow Sinn', epithet: 'the Archivist', pronouns: 'they/them',
    role: 'archivist', council: true,
    traits: { grit: 0.55, diligence: 0.78, deference: 0.42, conviction: 0.88, warmth: 0.21, curiosity: 0.92, volatility: 0.18, guile: 0.94 },
    palette: [0x2f3340, 0x4a3d6b, 0xb9a8d6],
    bio: 'Keeps the ledger of every promise made, and the interest owed on each.',
    quips: ['The record will show otherwise.', 'Let us be precise about what was agreed.', 'I have no position. I have an account.'],
  },
  {
    id: 'bellamy', name: 'Bellamy Ashgrove', epithet: 'the Mason', pronouns: 'he/him',
    role: 'mason', council: true,
    traits: { grit: 0.71, diligence: 0.96, deference: 0.52, conviction: 0.64, warmth: 0.66, curiosity: 0.34, volatility: 0.15, guile: 0.12 },
    palette: [0x5b4a3a, 0x8a7a5c, 0xd5c9a8],
    bio: 'Believes any argument ends the moment someone starts laying courses.',
    quips: ['It will hold. I built it.', 'Talk later. Wall now.', 'Give me stone and a day.'],
  },
  {
    id: 'ferris', name: 'Ferris Quill', epithet: 'the Tinker', pronouns: 'he/him',
    role: 'tinker', council: true,
    traits: { grit: 0.24, diligence: 0.69, deference: 0.48, conviction: 0.73, warmth: 0.49, curiosity: 0.99, volatility: 0.58, guile: 0.30 },
    palette: [0x34505a, 0x63e8ff, 0xe4f7ff],
    bio: 'Has taken a lumen vein apart four times and will do it a fifth.',
    quips: ['I want to know what happens if we do not.', 'That is a hypothesis, not a plan.', 'One more measurement. One.'],
  },
  {
    id: 'sable', name: 'Sable Renn', epithet: 'the Hearthkeeper', pronouns: 'she/her',
    role: 'healer', council: true,
    traits: { grit: 0.62, diligence: 0.74, deference: 0.38, conviction: 0.70, warmth: 0.97, curiosity: 0.45, volatility: 0.26, guile: 0.28 },
    palette: [0x4a5c42, 0xc46a4a, 0xf0dcc4],
    bio: 'Counts the settlement every dusk and does not sleep until the number is right.',
    quips: ['Who is still outside?', 'We decide this fed and warm, not cold and scared.', 'Sit. Eat. Then argue.'],
  },
  {
    id: 'grit', name: 'Grit Halloran', epithet: 'the Bruiser', pronouns: 'he/him',
    role: 'warden', council: false,
    traits: { grit: 0.93, diligence: 0.61, deference: 0.30, conviction: 0.81, warmth: 0.40, curiosity: 0.29, volatility: 0.77, guile: 0.10 },
    palette: [0x4d3f3a, 0xa04b2f, 0xe0c0a0],
    bio: 'Solves problems by walking directly at them, which works more often than it should.',
    quips: ['Point me at it.', 'Thinking is Marrow’s job.', 'Still standing. You?'],
  },
  {
    id: 'nim', name: 'Nim Toadwater', epithet: 'the Unbothered', pronouns: 'they/them',
    role: 'forager', council: false,
    traits: { grit: 0.22, diligence: 0.11, deference: 0.68, conviction: 0.20, warmth: 0.80, curiosity: 0.52, volatility: 0.31, guile: 0.47 },
    palette: [0x53613f, 0x9dbd6a, 0xe8f0cf],
    bio: 'Foraging is mostly sitting near food and waiting for it to become convenient.',
    quips: ['It will still be there tomorrow.', 'I gathered. Emotionally.', 'Somebody else is already on it, surely.'],
  },
  {
    id: 'ysolde', name: 'Ysolde Vane', epithet: 'the Exacting', pronouns: 'she/her',
    role: 'mason', council: false,
    traits: { grit: 0.66, diligence: 0.91, deference: 0.25, conviction: 0.92, warmth: 0.23, curiosity: 0.41, volatility: 0.39, guile: 0.36 },
    palette: [0x45484f, 0xb0a898, 0xf2eee4],
    bio: 'Has torn down more of her own work than anyone else has built.',
    quips: ['That course is two degrees out.', 'I will do it again properly.', 'Good enough is a decision to fail later.'],
  },
  {
    id: 'cassius', name: 'Cassius Drey', epithet: 'the Peacock', pronouns: 'he/him',
    role: 'scout', council: false,
    traits: { grit: 0.74, diligence: 0.48, deference: 0.21, conviction: 0.77, warmth: 0.35, curiosity: 0.84, volatility: 0.63, guile: 0.66 },
    palette: [0x3a4a5c, 0xd4a03c, 0xfaeac0],
    bio: 'Maps further than anyone and makes certain the settlement hears about it.',
    quips: ['I have already been there.', 'You would not have found it.', 'Follow me or fall behind.'],
  },
  {
    id: 'peony', name: 'Peony Lark', epithet: 'the Hearthcook', pronouns: 'she/her',
    role: 'cook', council: false,
    traits: { grit: 0.44, diligence: 0.83, deference: 0.60, conviction: 0.46, warmth: 0.95, curiosity: 0.38, volatility: 0.29, guile: 0.14 },
    palette: [0x6b4a3c, 0xe08a5c, 0xfbe3cc],
    bio: 'Runs the only institution everyone attends voluntarily.',
    quips: ['Sit down, all of you.', 'Nobody decides anything hungry.', 'I made extra. I always make extra.'],
  },
  {
    id: 'brock', name: 'Brock Mulvane', epithet: 'the Grump', pronouns: 'he/him',
    role: 'digger', council: false,
    traits: { grit: 0.80, diligence: 0.72, deference: 0.16, conviction: 0.85, warmth: 0.12, curiosity: 0.33, volatility: 0.55, guile: 0.19 },
    palette: [0x3b3a38, 0x6f6a60, 0xc2bcae],
    bio: 'Digs deeper than instructed, on principle.',
    quips: ['Waste of a morning.', 'I said this would happen.', 'Leave me in the hole.'],
  },
  {
    id: 'tam', name: 'Tam Ossory', epithet: 'the Worrier', pronouns: 'they/them',
    role: 'herder', council: false,
    traits: { grit: 0.19, diligence: 0.67, deference: 0.74, conviction: 0.31, warmth: 0.78, curiosity: 0.36, volatility: 0.88, guile: 0.17 },
    palette: [0x4e5548, 0x9aa87c, 0xe6ecd6],
    bio: 'Has already imagined every way tonight could go wrong, in order.',
    quips: ['Has anyone checked the south side?', 'I am sure it is fine. It is probably fine.', 'Can we not?'],
  },
  {
    id: 'delphine', name: 'Delphine Roe', epithet: 'the Dreamer', pronouns: 'she/her',
    role: 'cartographer', council: false,
    traits: { grit: 0.41, diligence: 0.39, deference: 0.51, conviction: 0.58, warmth: 0.69, curiosity: 0.96, volatility: 0.62, guile: 0.24 },
    palette: [0x3f4668, 0x7f8fd4, 0xdfe6ff],
    bio: 'Draws coastlines she has not reached yet and is usually right.',
    quips: ['There is something past the ridge.', 'I dreamed this valley already.', 'We are not finished discovering ourselves.'],
  },
  {
    id: 'rusk', name: 'Rusk Callow', epithet: 'the Opportunist', pronouns: 'he/him',
    role: 'forager', council: false,
    traits: { grit: 0.50, diligence: 0.43, deference: 0.55, conviction: 0.35, warmth: 0.44, curiosity: 0.61, volatility: 0.47, guile: 0.97 },
    palette: [0x4a4238, 0xa08a4c, 0xe8dcb8],
    bio: 'Always holds one resource more than the stockpile thinks he does.',
    quips: ['I could get you that. For something.', 'Depends who is asking.', 'Everyone trades. I am just honest about it.'],
  },
  {
    id: 'juno', name: 'Juno Fenn', epithet: 'the Eager', pronouns: 'she/her',
    role: 'apprentice', council: false,
    traits: { grit: 0.57, diligence: 0.88, deference: 0.82, conviction: 0.40, warmth: 0.86, curiosity: 0.79, volatility: 0.58, guile: 0.11 },
    palette: [0x4c5a52, 0x6fd0a8, 0xdcfbee],
    bio: 'Volunteers before the sentence describing the task has ended.',
    quips: ['I can do that!', 'Show me once and I have it.', 'Is this useful? Tell me if it is useful.'],
  },
  {
    id: 'hark', name: 'Hark Ellory', epithet: 'the Cynic', pronouns: 'he/him',
    role: 'elder', council: false,
    traits: { grit: 0.63, diligence: 0.30, deference: 0.13, conviction: 0.90, warmth: 0.31, curiosity: 0.44, volatility: 0.22, guile: 0.71 },
    palette: [0x42403c, 0x7a6f62, 0xcfc6b4],
    bio: 'Has watched three plans like this one and remembers how each ended.',
    quips: ['We tried that.', 'You will learn. Expensively.', 'Vote how you like. I have seen the ending.'],
  },
  {
    id: 'wren', name: 'Wren Sallow', epithet: 'the Quiet', pronouns: 'they/them',
    role: 'scout', council: false,
    traits: { grit: 0.76, diligence: 0.64, deference: 0.34, conviction: 0.67, warmth: 0.18, curiosity: 0.73, volatility: 0.12, guile: 0.52 },
    palette: [0x333b38, 0x5f7a6a, 0xc4d6cc],
    bio: 'Gone before dawn, back after dark, never once explains where.',
    quips: ['...', 'North. Bad ground.', 'I will go.'],
  },
]);

/**
 * Look up a persona by id.
 * @param {string} id Persona key.
 * @returns {Persona|undefined} The persona, when it exists.
 */
export const personaById = (id) => PERSONAS.find((p) => p.id === id);

/**
 * The six personas holding council seats, in seating order.
 * @returns {Persona[]} Council members.
 */
export const councilPersonas = () => PERSONAS.filter((p) => p.council);
