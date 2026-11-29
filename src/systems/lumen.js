/**
 * @file Lumen charge reservoir — the light the player carries.
 * The field drains through the night, tops itself up under daylight, and
 * recovers faster the more Lumen cells sit nearby. Pure numeric state: no GPU
 * resources, no DOM, no per-frame allocation, so no `dispose()` is required.
 * @module systems/lumen
 */

import { MAT, MATERIALS } from '../core/constants.js';

/** Charge a field holds when full. @type {number} */
const LUMEN_CAPACITY = 100;

/** Charge gained per second at solar zenith. @type {number} */
const DAY_GAIN = 3.2;

/** Charge lost per second at the deepest point of night. @type {number} */
const NIGHT_DRAIN = 2.4;

/** Charge gained per second when Lumen proximity is saturated. @type {number} */
const LUMEN_GAIN = 5.0;

/** Nearby Lumen count at which the proximity bonus reaches half strength. @type {number} */
const LUMEN_HALF = 4;

/** Emissive strength of a Lumen cell; scales the proximity bonus. @type {number} */
const LUMEN_LIGHT = MATERIALS[MAT.LUMEN].light;

/** Charge granted for each Lumen unit deposited into the field. @type {number} */
const DEPOSIT_VALUE = 10;

/** Largest integration step honoured by one update, in seconds. @type {number} */
const MAX_STEP = 0.25;

/** One full turn, for the day curve. @type {number} */
const TAU = Math.PI * 2;

/**
 * Clamp a number into an inclusive range.
 * @param {number} value Value to clamp.
 * @param {number} min Lower bound.
 * @param {number} max Upper bound.
 * @returns {number} The clamped value.
 */
function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/**
 * Coerce anything to a finite number, falling back when it is not one.
 * @param {*} value Candidate value.
 * @param {number} fallback Result when `value` is not a finite number.
 * @returns {number} A finite number.
 */
function finiteOr(value, fallback) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Signed sun height for a day phase.
 * Phase 0 is midnight, 0.25 dawn, 0.5 noon, 0.75 dusk — the same convention
 * `render/sky.js` and `ui/hud.js` use; the result runs from `+1` at noon to
 * `-1` at midnight and wraps for phases outside 0..1.
 * @param {number} phase Day phase, nominally 0..1.
 * @returns {number} Sun height in -1..1.
 */
function sunHeight(phase) {
  const p = phase - Math.floor(phase);
  return -Math.cos(p * TAU);
}

/**
 * Saturating proximity bonus for nearby Lumen cells.
 * Diminishing returns: one cell helps a lot, twenty barely beat ten.
 * @param {number} nearLumen Count of Lumen cells within sampling range.
 * @returns {number} Bonus strength in 0..1.
 */
function lumenProximity(nearLumen) {
  const n = nearLumen > 0 ? nearLumen : 0;
  return n / (n + LUMEN_HALF);
}

/**
 * The player's stored light, drained by night and restored by day and by Lumen.
 */
export class LumenField {
  /**
   * @param {number} [initial=0] Starting charge, clamped to `0..capacity`.
   */
  constructor(initial = 0) {
    /** Maximum charge this field can hold. @type {number} */
    this.capacity = LUMEN_CAPACITY;
    /** Current charge, always within `0..capacity`. @type {number} */
    this.charge = clamp(finiteOr(initial, 0), 0, this.capacity);
  }

  /**
   * Advance the field by one frame.
   * Night drains the reservoir, daylight refills it, and nearby Lumen both
   * shelters the field from the night drain and speeds recovery. The step is
   * clamped so a backgrounded tab cannot dump or fill the meter in one frame.
   * @param {number} dt Elapsed seconds since the previous update.
   * @param {{ nearLumen: number, phase: number }} ctx Sampled surroundings:
   *   `nearLumen` is the count of Lumen cells around the player, `phase` is the
   *   sky's 0..1 day phase.
   * @returns {void}
   */
  update(dt, ctx) {
    const step = clamp(finiteOr(dt, 0), 0, MAX_STEP);
    if (step <= 0) return;
    const near = finiteOr(ctx && ctx.nearLumen, 0);
    const phase = finiteOr(ctx && ctx.phase, 0);
    const sun = sunHeight(phase);
    const day = sun > 0 ? sun : 0;
    const night = sun < 0 ? -sun : 0;
    const glow = lumenProximity(near) * LUMEN_LIGHT;
    const rate =
      DAY_GAIN * day +
      LUMEN_GAIN * glow -
      NIGHT_DRAIN * night * (1 - glow);
    this.charge = clamp(this.charge + rate * step, 0, this.capacity);
  }

  /**
   * Feed Lumen units into the field. Overflow past capacity is discarded.
   * @param {number} n Number of Lumen units deposited.
   * @returns {void}
   */
  deposit(n) {
    const units = finiteOr(n, 0);
    if (units <= 0) return;
    this.charge = clamp(this.charge + units * DEPOSIT_VALUE, 0, this.capacity);
  }

  /**
   * Draw charge out of the field, all or nothing.
   * @param {number} n Charge to spend.
   * @returns {boolean} True when the charge was available and was deducted.
   */
  spend(n) {
    const cost = finiteOr(n, NaN);
    if (!Number.isFinite(cost) || cost < 0) return false;
    if (cost === 0) return true;
    if (cost > this.charge) return false;
    this.charge = clamp(this.charge - cost, 0, this.capacity);
    return true;
  }

  /**
   * Fill level, for meters and shader tint.
   * @returns {number} Charge over capacity, in 0..1.
   */
  get ratio() {
    if (!(this.capacity > 0)) return 0;
    return clamp(this.charge / this.capacity, 0, 1);
  }

  /**
   * Plain snapshot for the save file.
   * @returns {{ charge: number, capacity: number }} Serialisable state.
   */
  serialize() {
    return { charge: this.charge, capacity: this.capacity };
  }

  /**
   * Rebuild a field from a snapshot. Malformed input yields an empty field.
   * @param {{ charge?: number, capacity?: number }} obj Snapshot from {@link LumenField#serialize}.
   * @returns {LumenField} The restored field.
   */
  static deserialize(obj) {
    const field = new LumenField(0);
    if (!obj || typeof obj !== 'object') return field;
    const capacity = finiteOr(obj.capacity, LUMEN_CAPACITY);
    field.capacity = capacity > 0 ? capacity : LUMEN_CAPACITY;
    field.charge = clamp(finiteOr(obj.charge, 0), 0, field.capacity);
    return field;
  }
}
