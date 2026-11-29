# Bugs

## BUG-001 — Live view does not replay saved edits on chunk regeneration

- Status: fixed 2026-09-12 — `src/systems/edit-diff.js` stashes each pruned
  chunk's diff before `World#prune` and `replayFresh` re-applies it when
  `ensureAround` regenerates the chunk; the stash is primed from the save on
  load and folded into the next save. `main.js` `stream()` calls both at net
  zero lines. Verified by `society-verify.mjs` (break → prune → regenerate →
  still broken).
- Severity: medium
- Location: `src/main.js` `stream()`, `src/world/world.js` `ensureAround`
- Reproduction: break a cell, walk more than `VIEW_RADIUS + 1` chunks away so the
  chunk is pruned, walk back.
- Expected: the broken cell is still missing.
- Actual: the chunk regenerates pristine until the session is reloaded from the
  save, which does restore it correctly.
- Suspected cause: `stream()` discards the `fresh` array `ensureAround` returns,
  so nothing replays the persisted edit map onto a regenerated chunk.
- Next step: have `stream()` apply the current edit map (from
  `src/systems/persistence.js`) to each freshly generated chunk and mark it dirty.

## BUG-002 — Society state not included in the save file

- Status: fixed 2026-09-12 — `saveGame` writes `society` and `council` when
  `state.settlement` (the layer handle) is present; `applySave` restores both.
  Keys are optional, so saves from before today still load. `SAVE_KEY`
  untouched. Verified by `society-verify.mjs` (stock, standing, needs and
  memory survive save → mutate → load; a legacy save without the keys loads).
- Severity: medium
- Location: `src/systems/persistence.js` `saveGame` / `applySave`
- Reproduction: run the settlement, save, reload, load.
- Expected: inhabitants resume with their needs, opinions, stockpile and council
  standing.
- Actual: the world restores; the settlement restarts fresh.
- Suspected cause: `state.settlement` is attached in `main.js` but persistence
  does not read it.
- Next step: serialise `state.settlement.serialize()` under a `settlement` key
  and call `state.settlement.restore()` in `applySave`.
