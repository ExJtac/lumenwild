/**
 * @file Authoritative world constants for Lumenwild.
 * Every other module imports these. Nothing here may be redefined locally.
 * @module core/constants
 */

/** Chunk width in cells. @type {number} */
export const CHUNK_X = 16;
/** Chunk height in cells. @type {number} */
export const CHUNK_Y = 96;
/** Chunk depth in cells. @type {number} */
export const CHUNK_Z = 16;
/** Cells per chunk. @type {number} */
export const CHUNK_VOLUME = CHUNK_X * CHUNK_Y * CHUNK_Z;

/** Radius, in chunks, kept resident around the player. @type {number} */
export const VIEW_RADIUS = 4;

/**
 * Flat-array index for a cell inside a chunk.
 * Layout is `x + z * CHUNK_X + y * CHUNK_X * CHUNK_Z`.
 * @param {number} x Local X, 0..CHUNK_X-1.
 * @param {number} y Local Y, 0..CHUNK_Y-1.
 * @param {number} z Local Z, 0..CHUNK_Z-1.
 * @returns {number} Index into a chunk cell array.
 */
export const cellIndex = (x, y, z) => x + z * CHUNK_X + y * CHUNK_X * CHUNK_Z;

/**
 * Material ids. 0 is empty space. Original vocabulary only.
 * @readonly
 * @enum {number}
 */
export const MAT = {
  VOID: 0,
  LOAM: 1,
  DEEPSTONE: 2,
  MOSS: 3,
  LUMEN: 4,
  TIDEWATER: 5,
  EMBERWOOD: 6,
  PALESAND: 7,
  CANOPY: 8,
  CHALKRIB: 9,
  PACKEDEARTH: 10,
};

/** Total material slots, including VOID. @type {number} */
export const MAT_COUNT = 11;

/**
 * Per-material properties, indexed by {@link MAT} value.
 * `solid` drives collision and face culling, `liquid` cells are non-solid but
 * still meshed, `light` is emissive strength in 0..1, `tint` is the base colour
 * the procedural texture baker starts from.
 * @type {ReadonlyArray<Object>}
 */
export const MATERIALS = Object.freeze([
  { name: 'Void', solid: false, liquid: false, opaque: false, light: 0.0, tint: 0x000000, hardness: 0, yield: null },
  { name: 'Loam', solid: true, liquid: false, opaque: true, light: 0.0, tint: 0x6b5136, hardness: 1, yield: 'loam' },
  { name: 'Deepstone', solid: true, liquid: false, opaque: true, light: 0.0, tint: 0x4a4f5a, hardness: 3, yield: 'deepstone' },
  { name: 'Moss', solid: true, liquid: false, opaque: true, light: 0.02, tint: 0x4e7c42, hardness: 1, yield: 'moss' },
  { name: 'Lumen', solid: true, liquid: false, opaque: true, light: 1.0, tint: 0x63e8ff, hardness: 2, yield: 'lumen' },
  { name: 'Tidewater', solid: false, liquid: true, opaque: false, light: 0.05, tint: 0x2b6fa8, hardness: 0, yield: null },
  { name: 'Emberwood', solid: true, liquid: false, opaque: true, light: 0.08, tint: 0x8c4a2f, hardness: 2, yield: 'emberwood' },
  { name: 'Palesand', solid: true, liquid: false, opaque: true, light: 0.0, tint: 0xd8cba4, hardness: 1, yield: 'palesand' },
  { name: 'Canopy', solid: true, liquid: false, opaque: false, light: 0.03, tint: 0x5f9d55, hardness: 1, yield: 'canopy' },
  { name: 'Chalkrib', solid: true, liquid: false, opaque: true, light: 0.0, tint: 0xa9a294, hardness: 2, yield: 'chalkrib' },
  { name: 'Packed earth', solid: true, liquid: false, opaque: true, light: 0.0, tint: 0x7a6a4e, hardness: 1, yield: 'packedearth' },
]);

/**
 * True when a cell blocks movement.
 * @param {number} id Material id.
 * @returns {boolean} Whether the material is solid.
 */
export const isSolid = (id) => MATERIALS[id] !== undefined && MATERIALS[id].solid;

/**
 * True when a cell fully hides the face of the neighbour behind it.
 * @param {number} id Material id.
 * @returns {boolean} Whether the material is opaque.
 */
export const isOpaque = (id) => MATERIALS[id] !== undefined && MATERIALS[id].opaque;

/**
 * True when a cell is a liquid volume.
 * @param {number} id Material id.
 * @returns {boolean} Whether the material is liquid.
 */
export const isLiquid = (id) => MATERIALS[id] !== undefined && MATERIALS[id].liquid;

/** Face order shared by the mesher and the texture atlas. @readonly @enum {number} */
export const FACE = { PX: 0, NX: 1, PY: 2, NY: 3, PZ: 4, NZ: 5 };

/**
 * Unit normals per face, in {@link FACE} order.
 * @type {ReadonlyArray<ReadonlyArray<number>>}
 */
export const FACE_NORMALS = Object.freeze([
  Object.freeze([1, 0, 0]),
  Object.freeze([-1, 0, 0]),
  Object.freeze([0, 1, 0]),
  Object.freeze([0, -1, 0]),
  Object.freeze([0, 0, 1]),
  Object.freeze([0, 0, -1]),
]);

/** Player collision box, in cells. @readonly */
export const PLAYER_AABB = Object.freeze({ width: 0.6, height: 1.8, depth: 0.6, eye: 1.62 });

/** Movement tuning, in cells and cells per second. @readonly */
export const PHYSICS = Object.freeze({
  gravity: 28.0,
  walkSpeed: 5.2,
  sprintSpeed: 8.4,
  jumpSpeed: 9.0,
  swimSpeed: 3.2,
  swimBuoyancy: 12.0,
  airControl: 0.35,
  terminalVelocity: 55.0,
  liquidDrag: 0.72,
});

/** Sea level, in cells. Shared by the generator and the player spawn logic. @type {number} */
export const SEA_LEVEL = 34;

/** Reach, in cells, for targeting a world cell. @type {number} */
export const REACH = 6.0;

/** Texture atlas tile size, in pixels. @type {number} */
export const TILE_PX = 32;

/** In-game seconds in one of their days. Every simulation rate is tuned per in-game second. @type {number} */
export const DAY_SECONDS = 1440;

/**
 * The pace of their life: in-game seconds elapsed per real second. At 8/60,
 * eight of their days pass in one real day and a day of theirs is three real
 * hours; a month of theirs every three and a half days, a year every six
 * weeks. Walking, the animals' legs, breeding scans and the minds are set in
 * real seconds, so changing this changes how much life happens per hour and
 * nothing else. A save is in their seconds, so it survives any change here.
 * @type {number}
 */
export const TIME_SCALE = 8 / 60;

/** Length of one full day and night cycle, in real seconds, for the sky. @type {number} */
export const DAY_LENGTH = DAY_SECONDS / TIME_SCALE;

/** localStorage key for the saved world. @type {string} */
export const SAVE_KEY = 'lumenwild.save.v2';

/** Default world seed when none is supplied. @type {number} */
export const DEFAULT_SEED = 1337;

/** Materials the player may place from the hotbar. @type {ReadonlyArray<number>} */
export const PLACEABLE = Object.freeze([
  MAT.LOAM, MAT.DEEPSTONE, MAT.MOSS, MAT.LUMEN, MAT.EMBERWOOD, MAT.PALESAND, MAT.CANOPY, MAT.CHALKRIB,
]);
