# Architecture

## World

- World coordinates use X, Y, Z with Y up. Cell coordinates are integers.
- World generation is deterministic from a numeric seed.
- Terrain is stored in chunks of 16 x 96 x 16 cells, one flat `Uint8Array` per
  chunk, indexed `x + z * CHUNK_X + y * CHUNK_X * CHUNK_Z` via `cellIndex()`.
- The chunk key is the string `cx + ',' + cz`. Negative world coordinates are
  handled with `((n % m) + m) % m`.
- Empty cells use material id 0 (`MAT.VOID`).
- `VIEW_RADIUS` chunks are kept resident around the player; the rest are pruned
  and disposed.

## Rendering

- Renderer: Three.js 0.169, `WebGLRenderer`, antialias off, pixel ratio capped
  at 2, `MeshLambertMaterial` throughout for the mobile budget.
- Mesh generation: `src/render/mesher.js` builds one non-indexed
  `BufferGeometry` per chunk with position, normal, uv and color attributes.
  Faces are culled against neighbours across chunk borders through
  `world.getBlock`. Per-vertex ambient occlusion and per-material emissive
  strength are baked into the color attribute.
- Each chunk returns a `THREE.Group` holding an opaque mesh and, when liquid
  faces exist, a second transparent mesh.
- Textures: one procedurally drawn canvas atlas, `MAT_COUNT` columns by 6 face
  rows of 32px tiles, `NearestFilter`, no mipmaps, half-texel UV inset.
  No external image assets.
- Sky: `src/render/sky.js` owns the hemisphere and directional lights, fog
  colour and a point-sprite star field, keyframed across a 480s day.
- GSAP drives camera transitions and HUD panel motion. Nothing snaps.

## Player

- Movement: `src/player/controls.js` (pointer lock + WASD on desktop, virtual
  stick and look-drag on touch) feeding `src/player/player.js`.
- Collision: `src/player/physics.js` `sweepMove()` — a pure per-axis swept AABB
  of 0.6 x 1.8 x 0.6, resolved X then Y then Z, substepped so fast falls cannot
  tunnel through terrain.
- Camera: first person at eye height 1.62, `YXZ` euler order from yaw and pitch.

## Interaction

- `src/interaction/raycast.js` is an Amanatides-Woo voxel DDA, ignoring
  non-solid cells, capped at `REACH` = 6 cells.
- `src/interaction/targeting.js` owns a single reused `LineSegments` highlight
  box and the break/place operations, vetoed through hooks so the caller can
  refuse on empty inventory or on a placement intersecting the player.

## Simulation

- `src/systems/inventory.js` counts resources keyed by `MATERIALS[].yield`.
- `src/systems/lumen.js` is the energy field: drains at night, recovers in
  daylight and near Lumen cells.
- `src/systems/persistence.js` saves **edits, not the world**: the seed plus a
  sparse per-chunk diff against a freshly generated chunk, with the player
  transform, inventory, lumen charge and sky phase. All localStorage access is
  wrapped in try/catch and degrades silently.

## Society

- `src/boot/societyLayer.js` installs the layer; it owns the camera while active
  and retires the free-roam body's controls. `main.js` gains four lines.
- 18 inhabitants (`src/agents/personas.js`), each an `Agent` with needs that
  decay by personality, a utility-scored action loop at 4 Hz, surface A*
  pathfinding, relationships, a short journal and a contribution ledger.
- Bodies are shared-geometry box figures with canvas name tags; the possessed
  body is hidden in first person.
- `Settlement` holds the stockpile and a block-by-block build queue; a completed
  `build` action writes one cell into the world.
- `Council`: proposals are raised by live pressure; six members vote; the
  Leader's directive re-scores each member (deference, conviction, standing,
  loyalty); reconvene; dissent branch (overrule / defer / send back). Standing is
  the persistent cost or reward and directly scales future pull.
- `Director`: oversee (orbit/fly), watch (third person), inhabit (first person
  with possession). All transitions are GSAP tweens.

## API Boundary

- Private model calls run through `server/index.js` (Node, no dependencies) on
  port 8787, reached from the browser through the Vite dev proxy at `/api/*`.
- The browser does not receive private credentials. Nothing under `src/` reads
  `.env` or `import.meta.env`.
- `src/systems/lore.js` is the only client of that route. It never throws and
  returns `null` on every failure, so the simulation is fully playable offline.
- `agent.py` is the separate autonomous build harness; it also reads the key
  from `.env` and never prints it.

## Directory Structure

```text
lumenwild/
├── CONTRACT.md            authoritative module signatures
├── agent.py               autonomous build harness (OpenRouter)
├── index.html             entry point
├── server/index.js        optional lore API, holds the key
├── skills/                output.md + memory.md behavioural skills
├── memory/                this directory
└── src/
    ├── core/              constants.js, rng.js
    ├── world/             chunk.js, generator.js, world.js
    ├── render/            textures.js, mesher.js, sky.js
    ├── player/            controls.js, physics.js, player.js
    ├── interaction/       raycast.js, targeting.js
    ├── systems/           inventory.js, lumen.js, persistence.js, lore.js
    ├── ui/                hud.js, hud.css
    └── main.js            bootstrap and frame loop
```
