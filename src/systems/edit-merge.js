/**
 * @file Cell-wise merge of two sparse chunk-edit maps. Split out of
 * {@link module:systems/persistence} only to keep that file under its line
 * budget; nothing else imports it. Pure: no storage, no world access.
 * @module systems/edit-merge
 */

/**
 * Folds previously saved edits into the edits just diffed off the live world.
 *
 * A chunk that was pruned and later regenerated diffs clean, so its stored entry
 * has to be carried forward wholesale or the save would silently drop it. A
 * chunk the player has edited again keeps the union of both entries, with the
 * live value winning on any cell the two disagree about.
 * @param {Object<string, Array<{ i: number, id: number }>>} target Fresh edits, mutated in place.
 * @param {Object<string, Array<{ i: number, id: number }>>} source Sanitized edits from the stored save.
 * @returns {void}
 */
export function mergeEditMaps(target, source) {
  for (const key of Object.keys(source)) {
    const old = source[key];
    if (!Object.prototype.hasOwnProperty.call(target, key)) {
      target[key] = old;
      continue;
    }
    const fresh = target[key];
    const byIndex = new Map();
    for (let n = 0; n < old.length; n += 1) byIndex.set(old[n].i, old[n].id);
    for (let n = 0; n < fresh.length; n += 1) byIndex.set(fresh[n].i, fresh[n].id);
    const merged = [];
    byIndex.forEach((id, i) => merged.push({ i, id }));
    target[key] = merged;
  }
}
