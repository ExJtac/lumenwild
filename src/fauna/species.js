/**
 * @file The animals of the valley, described as data.
 *
 * Every species is a small record the herd renderer and the steering read
 * from: part sizes in cells, two colours, a walking speed, what it eats, and
 * the flags that decide how it treats people and other animals. Yields declare
 * what an animal can give; the actions that collect them arrive later.
 *
 * @module fauna/species
 */

/**
 * @typedef {Object} Species
 * @property {string} id Key, also the herd name.
 * @property {string} label Singular display name.
 * @property {string} plural Plural display name.
 * @property {string} young What a newborn is called.
 * @property {[number, number, number]} size Overall width, height and length in cells.
 * @property {[number, number, number]} body Body box: width, height, length.
 * @property {[number, number, number]} head Head box: width, height, length.
 * @property {number} headLift How far above the body centre the head sits.
 * @property {[number, number, number]} leg Leg box: width, height, depth.
 * @property {[number, number]} colours Body colour and head/leg colour.
 * @property {number} speed Walking speed in cells per in-game second.
 * @property {number} climb Cells the animal can step up in one move; every animal can drop two.
 * @property {number} flock Radius in cells the herd tries to stay within.
 * @property {'graze'|'peck'|'hunt'|'fed'} diet How hunger is settled.
 * @property {boolean} tame Can bond to a person and follow them.
 * @property {boolean} skittish Flees people.
 * @property {boolean} predator Hunts prey at night.
 * @property {boolean} prey Is hunted by predators.
 * @property {Object<string, {every?: number}>} yields What the animal gives, by stock key.
 * @property {boolean} sleepAtNight Lies down when the sun is gone.
 */

/**
 * Build one species record with sensible defaults.
 * @param {Partial<Species> & {id: string, label: string}} spec The distinguishing fields.
 * @returns {Species} The full record, frozen.
 */
function species(spec) {
  return Object.freeze({
    plural: `${spec.label}s`,
    young: `${spec.label.toLowerCase()} young`,
    headLift: 0.1,
    climb: 1,
    diet: 'graze',
    tame: false,
    skittish: false,
    predator: false,
    prey: false,
    yields: {},
    sleepAtNight: true,
    flock: 5,
    ...spec,
  });
}

/**
 * Every species in the valley, keyed by id.
 * @type {Readonly<Object<string, Species>>}
 */
export const SPECIES = Object.freeze({
  chicken: species({
    id: 'chicken', label: 'Chicken', young: 'chick',
    size: [0.35, 0.55, 0.45], body: [0.34, 0.3, 0.44], head: [0.16, 0.2, 0.18], headLift: 0.18,
    leg: [0.05, 0.18, 0.05], colours: [0xf2eee6, 0xd2432c],
    speed: 0.6, flock: 4, diet: 'peck', prey: true,
    yields: { eggs: { every: 600 }, meat: {} },
  }),
  sheep: species({
    id: 'sheep', label: 'Sheep', plural: 'Sheep', young: 'lamb',
    size: [0.8, 1.0, 1.1], body: [0.8, 0.6, 1.1], head: [0.3, 0.3, 0.36], headLift: 0.12,
    leg: [0.12, 0.36, 0.12], colours: [0xe9e4d8, 0x3a322c],
    speed: 0.7, flock: 6, prey: true,
    yields: { wool: {}, meat: {} },
  }),
  cow: species({
    id: 'cow', label: 'Cow', young: 'calf',
    size: [1.0, 1.4, 1.6], body: [1.0, 0.8, 1.6], head: [0.4, 0.42, 0.5], headLift: 0.1,
    leg: [0.16, 0.55, 0.16], colours: [0x3a2f28, 0xf0ebe0],
    speed: 0.55, flock: 7,
    yields: { milk: {}, meat: {} },
  }),
  pig: species({
    id: 'pig', label: 'Pig', young: 'piglet',
    size: [0.7, 0.8, 1.1], body: [0.7, 0.55, 1.1], head: [0.36, 0.34, 0.4], headLift: 0.0,
    leg: [0.12, 0.26, 0.12], colours: [0xe8a8a0, 0xd5908a],
    speed: 0.8, flock: 5,
    yields: { meat: {} },
  }),
  dog: species({
    id: 'dog', label: 'Dog', young: 'pup',
    size: [0.4, 0.8, 0.8], body: [0.4, 0.4, 0.8], head: [0.3, 0.3, 0.36], headLift: 0.14,
    leg: [0.1, 0.36, 0.1], colours: [0x8a6a44, 0xcfb894],
    speed: 1.6, flock: 3, climb: 2, diet: 'fed', tame: true,
  }),
  cat: species({
    id: 'cat', label: 'Cat', young: 'kitten',
    size: [0.3, 0.55, 0.6], body: [0.3, 0.28, 0.6], head: [0.24, 0.24, 0.24], headLift: 0.1,
    leg: [0.07, 0.25, 0.07], colours: [0x5e5a5a, 0xf2efe8],
    speed: 1.4, flock: 2, climb: 2, diet: 'fed', tame: true, sleepAtNight: false,
  }),
  deer: species({
    id: 'deer', label: 'Deer', plural: 'Deer', young: 'fawn',
    size: [0.6, 1.5, 1.3], body: [0.6, 0.7, 1.3], head: [0.28, 0.34, 0.42], headLift: 0.32,
    leg: [0.1, 0.8, 0.1], colours: [0xa77a4e, 0xf0e6d6],
    speed: 2.0, flock: 8, climb: 2, skittish: true, prey: true,
    yields: { meat: {}, hide: {} },
  }),
  wolf: species({
    id: 'wolf', label: 'Wolf', plural: 'Wolves', young: 'wolf pup',
    size: [0.5, 1.0, 1.1], body: [0.5, 0.5, 1.1], head: [0.32, 0.32, 0.42], headLift: 0.1,
    leg: [0.11, 0.5, 0.11], colours: [0x6b6b70, 0xbdbdc2],
    speed: 2.2, flock: 5, climb: 2, diet: 'hunt', predator: true, sleepAtNight: false,
    yields: { hide: {} },
  }),
});

/** Species ids in a stable order. @type {ReadonlyArray<string>} */
export const SPECIES_IDS = Object.freeze(Object.keys(SPECIES));

/**
 * In-game seconds for a newborn to reach full size.
 * @type {number}
 */
export const ADULT_AGE = 900;
