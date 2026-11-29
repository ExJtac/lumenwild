/**
 * @file The guests: the crowd that comes in for the evening. Not settlers —
 * no needs, no minds, no council seat — but people with names, a group
 * they arrived with, a look (a style, a backpack, glasses that flash), and
 * a night: they walk in from the edge of the valley in groups a little
 * before the floor opens, mingle in circles talking, dance on the floors,
 * and leave at dawn or when the party dies. The host simulates them like
 * the herds and streams them; the viewer draws them instanced. This file
 * is the contract every side reads; nothing here simulates or draws.
 *
 * @module agents/guests
 */

import { RAVE_START, VERBS } from './rave.js';

/** How many come on a full night, and the range of a group. */
export const GUEST_COUNT = 150;
export const GROUP_MIN = 3, GROUP_MAX = 6;
/** Share of groups that head for a camp spread across the valley rather than a floor or the bar. @type {number} */
export const CAMP_SHARE = 0.45;
/** Real seconds a group stays at one spot before it moves on to another (floor, bar or camp). */
export const ROAM_MIN = 180, ROAM_MAX = 360;
/** Cells from the hearth within which camps are laid, and the fewest cells between two camps. */
export const CAMP_REACH = 34, CAMP_GAP = 9;
/** Sky phase the first group sets out, and the spread over which groups arrive. */
export const ARRIVE_FROM = RAVE_START - 0.04, ARRIVE_SPREAD = 0.1;
/** Cells from the hearth the groups appear at, on the valley's edge. @type {number} */
export const EDGE_RADIUS = 46;
/** Cells per real second a group walks. @type {number} */
export const WALK_SPEED = 2.6;

/** What a guest is doing. @readonly @enum {number} */
export const GUEST_STATE = Object.freeze({ ARRIVING: 0, MINGLING: 1, DANCING: 2, BAR: 3, LEAVING: 4, GONE: 5, CHILL: 6 });
/** The states by index, as words for the log and the strip. @type {ReadonlyArray<string>} */
export const GUEST_WORDS = Object.freeze(['arriving', 'talking', 'dancing', 'at the bar', 'heading home', 'gone', 'chilling']);
/**
 * The verb a guest's body moves to, by state, so the same dance module
 * that moves the settlers moves them: dancers dance (with glowsticks when
 * they have glasses, say), drinkers sip, the rest stand and talk or sit.
 * @param {number} state One of {@link GUEST_STATE}.
 * @param {{glasses: boolean}} look The guest's look.
 * @returns {string} A verb.
 */
export function guestVerb(state, look) {
  if (state === GUEST_STATE.DANCING) return look && look.glasses ? VERBS.GLOW : VERBS.DANCE;
  if (state === GUEST_STATE.BAR) return VERBS.DRINK;
  if (state === GUEST_STATE.CHILL) return 'chilling';
  if (state === GUEST_STATE.MINGLING) return 'talking';
  if (state === GUEST_STATE.LEAVING) return 'heading home';
  return 'walking in';
}

/** Roles a guest may wear (keys the body builder knows, so hats, packs and tools follow). */
const ROLES = Object.freeze(['scout', 'forager', 'apprentice', 'tinker', 'cook', 'herder', 'cartographer', 'healer', 'mason', 'archivist', 'elder', 'digger', 'quartermaster', 'warden']);
const EPITHETS = Object.freeze(['the Night Owl', 'the Wanderer', 'the Loud One', 'the Quiet One', 'the Early Bird', 'the Last to Leave', 'the Dreamer', 'the Dancer', 'the Talker', 'the Stray', 'the Sparkler', 'the Cool Head', 'the Hot Head', 'the Pilgrim', 'the Trader', 'the Drummer']);
const FROM = Object.freeze(['the North road', 'the East road', 'the South road', 'the West shore', 'beyond the ridge', 'the far villages', 'the river camps', 'the high pastures', 'the salt flats', 'the old quarry towns']);
const PRONOUNS = Object.freeze(['she/her', 'he/him', 'they/them']);
/** Party colours: jackets, accents, trims. */
const PARTY = Object.freeze([0xff3f8e, 0x2ee6d6, 0xb6ff3a, 0xffb020, 0x8f5bff, 0xff5a5a, 0x3aa0ff, 0xffffff, 0x1c1f2a, 0xfff06a, 0x00c98a, 0xff7ae0]);
const BIOS = Object.freeze(['Came for one night and has stayed for three.', 'Knows every DJ by their first drop.', 'Will talk to anyone about anything until dawn.', 'Dances like nobody is watching, and nobody is.', 'Brought a backpack full of things nobody asked for.', 'Has never once left before the last track.', 'Walked in from a long way off and will walk back.', 'Says the valley has the best sky for it.']);
const QUIPS = Object.freeze(['One more!', 'Who is on the decks tonight?', 'This is the spot.', 'I walked all day for this.', 'Turn it up.', 'Where is the bar?', 'Best night of the year.', 'We go till the sun says stop.']);

/** A deterministic 0..1 from a guest id and a salt. @returns {number} */
function unit(n, salt) {
  let h = 2166136261 ^ (n * 2654435761 >>> 0);
  h = Math.imul(h ^ salt, 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * A guest's whole persona, stable for their id: everything a settler's has
 * (name, epithet, role, traits, palette, bio, quips, pronouns) so the body
 * builder, the cast card and the narrator treat them as people, plus where
 * they came in from and their look.
 * @param {number} n The guest's number.
 * @returns {Object} A persona.
 */
export function guestPersona(n) {
  const pick = (list, salt) => list[Math.floor(unit(n, salt) * list.length)];
  const traits = {};
  for (const [i, key] of ['grit', 'diligence', 'deference', 'conviction', 'warmth', 'curiosity', 'volatility', 'guile'].entries()) traits[key] = Math.round(unit(n, 100 + i) * 100) / 100;
  const base = pick(PARTY, 11), accent = pick(PARTY, 12), trim = pick(PARTY, 13);
  return {
    id: `guest-${n}`, guest: true, name: guestName(n), epithet: pick(EPITHETS, 1), pronouns: pick(PRONOUNS, 2),
    role: pick(ROLES, 3), council: false, traits,
    palette: [base, accent === base ? PARTY[(PARTY.indexOf(base) + 5) % PARTY.length] : accent, trim],
    bio: pick(BIOS, 4), quips: [pick(QUIPS, 5), pick(QUIPS, 6)],
    from: pick(FROM, 7),
    look: { style: Math.floor(unit(n, 8) * STYLES), pack: unit(n, 9) < PACK_SHARE, glasses: unit(n, 10) < GLASSES_SHARE },
  };
}

/** Looks: a palette index picks the outfit colours; every guest has a style. @type {number} */
export const STYLES = 8;
/** Share of guests with a backpack, and with flashing glasses. */
export const PACK_SHARE = 0.6, GLASSES_SHARE = 0.7;

/**
 * One guest on the wire, compact: `[id, x, y, z, facing, state]`.
 * Look and name travel once in the state event as `guests.list`
 * (`{ id, name, group, style, pack, glasses }`), not every tick.
 * @typedef {Array<number|string>} GuestRow
 */

/** Names a guest may carry, mixed deterministically from these. */
export const FIRST = Object.freeze(['Ash', 'Bex', 'Cato', 'Dov', 'Eli', 'Fen', 'Gus', 'Hal', 'Ivo', 'Jem', 'Kai', 'Lux', 'Mo', 'Nic', 'Oz', 'Pip', 'Quin', 'Rae', 'Sol', 'Tam', 'Uli', 'Vic', 'Wren', 'Xan', 'Yaz', 'Zed', 'Ada', 'Bo', 'Cy', 'Del', 'Em', 'Flo', 'Gia', 'Hex', 'Ines', 'Jo', 'Kit', 'Lio', 'Mae', 'Nell', 'Ola', 'Poe', 'Rio', 'Sky', 'Tao', 'Uma', 'Vee', 'Wes', 'Yul', 'Zia']);
export const LAST = Object.freeze(['Vance', 'Quill', 'Marlow', 'Fable', 'Ostrander', 'Kade', 'Pryce', 'Sable', 'Thorne', 'Wilde', 'Ashby', 'Calder', 'Dray', 'Ember', 'Frost', 'Gale', 'Hollis', 'Idris', 'Jett', 'Knox', 'Lark', 'Moss', 'Nyx', 'Onyx', 'Pike']);

/**
 * A stable name for a guest id.
 * @param {number} n The guest's number.
 * @returns {string} "Kai Thorne".
 */
export function guestName(n) {
  const h = Math.imul(n + 1, 2654435761) >>> 0;
  return `${FIRST[h % FIRST.length]} ${LAST[(h >>> 8) % LAST.length]}`;
}
