# Codebase review — 2026-09-12

A full read of every module in `src/` and `server/`, with the user's brief:
more detailed visuals of work and thought, richer logs, more efficient, more
enjoyable and informative for a viewer, deployable to a site.

## What is strong

- Engine: chunked voxel world, face-culled AO meshes, DDA targeting, swept
  AABB, diff-based saves. Tight, contract-driven, headless-tested (11 checks).
- Society: needs shaped by an 8-axis personality, utility-scored actions with
  hysteresis, surface A*, block-by-block construction, a council with a real
  persuasion model rather than a ballot. 54 headless checks.
- Everything runs with the server off. No credential can reach the browser.

## What the viewer cannot see (the actual gap)

1. **The reasoning is computed and discarded.** `chooseAction` returns
   `ranked` — every action scored — and `decide()` keeps only the winner. The
   "why" of every decision already exists at zero cost. Surface it.
2. **Journal, opinions, contribution are tracked and never shown.** Twelve
   first-person memory lines per inhabitant, an opinion of every other
   inhabitant, a tally of everything they have gathered or built. No UI reads
   any of it.
3. **Chronicle is lossy and flat.** 60 strings, 8 shown, no timestamps, no
   author, no kind, no per-person view, no filter, no export. Saves keep 30.
4. **Thoughts only happen at decision boundaries.** Nothing during a task,
   nothing on completion, nothing forward-looking, nothing about others.
5. **No affect.** Mood is just the worst need. There is no anxiety that builds
   through a bad night, no excitement when a wall goes up, no resentment after
   an overrule, no hope when the stores climb.
6. **No thirst.** Tidewater exists as a material and nobody drinks.

## Efficiency

- `councilPanel.render()` rebuilds the whole floor DOM (18 nodes, listeners)
  three times a second while open. Should re-render on phase change only and
  patch the countdown text in place. **Fix in this tranche.**
- 18 bodies × ~12 meshes ≈ 216 draw calls for people. Fine on desktop; on a
  phone the non-animated parts (hat, hair, pack, coat, pauldrons) should be
  merged into the torso geometry per body. **Later.**
- `resourceSpot` can probe ~1,600 cells per decision. Acceptable at 4 Hz per
  decision; cache the last hit per material per agent. **Later.**
- `stashPruned` regenerates a baseline chunk per pruned chunk on a boundary
  crossing — same cost the stream already pays to generate the incoming ring.
  Add an `edited` flag to `Chunk` (contract change) to skip clean chunks.
  **Later.**
- `explore.complete` writes `agent.needs.curiositySated = true` — a boolean
  in the numeric need map. Guarded everywhere by `typeof`, but it is a wart.
  **Fix in this tranche.**

## Deployability

- `server/index.js` hardcodes `ALLOWED_ORIGIN` and binds loopback; it does
  not serve `dist/`. In production the static build's `/api/*` has nowhere to
  go. Make origin and bind env-driven, optionally serve `dist/`, ship a
  Dockerfile. Static-only deploy works today (AI degrades to silence).
- No git repository. Nothing is committed anywhere.

## Decisions for this tranche (built now)

- `agents/affect.js` — six feelings (anxiety, excitement, contentment,
  weariness, resentment, hope), pulled toward targets from needs and context,
  sparked or soured by events. `feeling(agent)` gives a word for the UI.
- `agents/thoughts.js` — deterministic first-person thought at four moments:
  before (the ranked field as reasoning), during (mid-task), after (outcome
  with numbers), and musing (worries, hopes, and a note about someone else).
  The model, when on, can later rewrite these in voice; the local line is
  always there first.
- `systems/log.js` — a structured ring buffer of `{ t, who, kind, text }`
  with a per-person index, filters and JSON export. `society.record` writes
  to it; the chronicle becomes a view over it.
- Thirst: `hydration` need, `drink` action, `settlement.waterSpot` (nearest
  shoreline, cached), and a **well** blueprint after the storehouse so water
  becomes local once they build it.
- UI: a per-person **Life** panel (bio, feeling, needs with trend, current
  reasoning, thought stream, opinions, contributions) and a filterable,
  exportable chronicle.
- Council panel: render on phase change, patch the clock in place.

## Later tranches (in roadmap order)

Minds (Stage 2) rewrite these same thoughts in the model's voice and add
proposals; hiring; tools; fauna; roads; social life; law. See `roadmap.md`.
