# Lumenwild — Module Contract (AUTHORITATIVE)

Every module obeys this exactly. `src/core/constants.js` already exists and is
**read-only for you**: import from it, never redefine its values, never edit it.

## Global rules

- Three.js + GSAP only. No other runtime deps. ESM `import`/`export` throughout.
- 2-space indent. camelCase for vars/functions, PascalCase for classes,
  UPPER_SNAKE_CASE for constants.
- JSDoc on every exported function and class, plus an `@file` / `@module` header.
- Each file under 300 lines. Mobile-first: prefer `MeshLambertMaterial`, avoid
  per-frame allocation, reuse scratch vectors, and implement `dispose()` on
  anything holding a GPU resource.
- NEVER import from `.env`, never reference `server/`, never put an API key or
  any secret anywhere under `src/`.
- No leftover `console.log` in shipped paths. `console.warn` / `console.error`
  on real faults only.
- Import constants by name, e.g.
  `import { CHUNK_X, MAT, isSolid } from '../core/constants.js';`
  Always include the `.js` extension in relative imports.

## Coordinates

World cell coords are integers `(x, y, z)`, Y up. The chunk key is the string
`cx + ',' + cz` where `cx = Math.floor(x / CHUNK_X)` and
`cz = Math.floor(z / CHUNK_Z)`. Local cell coords index via `cellIndex(x, y, z)`.
Use `((n % m) + m) % m` for local coords so negative world coords work.

## Module APIs — implement these signatures EXACTLY

### `src/core/rng.js`

    export function makeRng(seed)             // -> () => float in [0,1)
    export function hash2(seed, x, z)         // -> float [0,1), deterministic
    export function hash3(seed, x, y, z)      // -> float [0,1), deterministic
    export function valueNoise2(seed, x, z)   // -> float [0,1), smooth
    export function valueNoise3(seed, x, y, z)// -> float [0,1), smooth
    export function fbm2(seed, x, z, octaves, lacunarity, gain)  // -> float [0,1)

Defaults: `octaves = 4`, `lacunarity = 2`, `gain = 0.5`. Pure integer hashing —
no `Math.random`, no `Date`. Same inputs must always give the same output.

### `src/world/chunk.js`

    export class Chunk {
      constructor(cx, cz)        // allocates Uint8Array(CHUNK_VOLUME)
      cx; cz; cells; dirty; generated; mesh   // public fields, mesh may be null
      get(x, y, z)               // LOCAL coords -> material id, VOID if out of range
      set(x, y, z, id)           // LOCAL coords, sets this.dirty = true
      isEmpty()                  // -> boolean
      serialize()                // -> { cx, cz, cells: <base64 string> }
      static deserialize(obj)    // -> Chunk
      dispose()                  // frees mesh geometry + material, nulls this.mesh
    }

Base64 via `btoa`/`atob` over the byte array, chunked so large arrays do not
blow the argument limit.

### `src/world/generator.js`

    export const SEA_LEVEL      // re-export from constants
    export function generateChunk(chunk, seed)  // fills cells in place, generated = true
    export function surfaceHeight(seed, x, z)   // -> integer Y of topmost solid cell

Terrain: layered plateaus and valleys from `fbm2`. Strata top-down are
MOSS or LOAM cap, then LOAM, then CHALKRIB, then DEEPSTONE. PALESAND within
2 cells of `SEA_LEVEL`. TIDEWATER fills VOID at or below `SEA_LEVEL`. Lumen
veins from a `valueNoise3` threshold, only below y = 46. Emberwood groves from a
deterministic per-column `hash2`: an EMBERWOOD trunk with a CANOPY crown, only
on MOSS/LOAM columns above sea level. Everything deterministic from `seed`.

### `src/world/world.js`

    export class World {
      constructor(seed = DEFAULT_SEED)
      seed; chunks                       // Map<string, Chunk>
      chunkKey(cx, cz)                   // -> string
      getChunk(cx, cz, create = false)   // -> Chunk | null
      getBlock(x, y, z)                  // WORLD coords -> material id, VOID outside
      setBlock(x, y, z, id)              // WORLD coords, marks chunks dirty
      ensureAround(x, z, radius)         // -> Chunk[] newly generated this call
      prune(x, z, radius)                // dispose + drop chunks outside radius
      serialize()
      static deserialize(obj)
      dispose()
    }

`setBlock` MUST also mark the neighbouring chunk dirty when the edited cell sits
on a chunk border, otherwise seams appear in the mesh.

### `src/render/textures.js`

    export function buildAtlas()          // -> { texture, uvFor(matId, face), dispose() }
    export function uvFor(matId, face)    // -> [u0, v0, u1, v1]
    export function disposeAtlas()

One canvas atlas, `MAT_COUNT` columns by 6 face rows, `TILE_PX` tiles. Draw each
tile procedurally from `MATERIALS[id].tint`: grain for LOAM, speckle for
DEEPSTONE, fronds for MOSS and CANOPY, facets for LUMEN, rings for EMBERWOOD,
dunes for PALESAND, banding for CHALKRIB, caustics for TIDEWATER. Use
`NearestFilter`, no mipmaps, and inset UVs by half a texel to stop bleeding.

### `src/render/mesher.js`

    export function buildChunkMesh(world, chunk, atlas)  // -> THREE.Group | null

Face-cull against neighbours across chunk borders via `world.getBlock`.
Non-indexed `BufferGeometry` with `position`, `normal`, `uv` and `color`
attributes. Bake per-vertex ambient occlusion (the classic 3-neighbour test) and
`MATERIALS[id].light` into `color`. Return a `THREE.Group` holding an opaque mesh
and, when liquid faces exist, a second transparent mesh. Return `null` when the
chunk produces no faces. Set `group.position` to the chunk origin.

### `src/render/sky.js`

    export class Sky {
      constructor(scene)
      update(dt)         // advances the cycle
      get phase()        // -> 0..1 through the day
      setTime(phase)
      dispose()
    }

Hemisphere and directional light, fog colour and sun colour interpolated across
dawn, day, dusk and night. Star field opacity rises at night. Use GSAP for any
discrete transition so nothing snaps.

### `src/player/physics.js`

    export function sweepMove(world, position, velocity, dt)
    // -> { position: THREE.Vector3, velocity: THREE.Vector3, onGround: boolean, inLiquid: boolean }

Per-axis swept AABB against `PLAYER_AABB`, resolving X, then Y, then Z. Pure: it
must not mutate its arguments. Clamp the step so fast falls cannot tunnel.

### `src/player/controls.js`

    export class Controls {
      constructor(camera, domElement)
      enabled; yaw; pitch; input   // input = { forward, back, left, right, jump, sprint }
      lock(); unlock(); dispose()
    }

Pointer lock plus WASD, space and shift. Touch: left half is a virtual stick,
right half is look-drag, plus an on-screen jump button. Clamp pitch to
plus or minus `(Math.PI / 2 - 0.01)`.

### `src/player/player.js`

    export class Player {
      constructor(world, camera, domElement, spawn)
      position; velocity; onGround; inLiquid; controls
      update(dt)      // reads controls, applies PHYSICS, calls sweepMove, moves camera
      respawn(spawn)
      dispose()
    }

### `src/interaction/raycast.js`

    export function castVoxel(world, origin, direction, maxDistance = REACH)
    // -> { hit, x, y, z, face, normal: [nx, ny, nz], distance }

Amanatides and Woo DDA. Ignores non-solid cells. `face` is a `FACE` value.
Returns `{ hit: false }` when nothing is struck within `maxDistance`.

### `src/interaction/targeting.js`

    export class Targeting {
      constructor(world, camera, scene, hooks)  // hooks = { onBreak(id,x,y,z), onPlace(id,x,y,z) }
      selectedMaterial
      update()                    // moves the highlight box
      breakBlock()                // -> boolean, true if the world changed
      placeBlock()                // -> boolean, true if the world changed
      dispose()
    }

The highlight is a single reused `LineSegments` box. `placeBlock` must refuse to
place a solid cell that would intersect the player AABB, and must consult
`hooks.onPlace` before committing so the caller can veto on empty inventory.

### `src/systems/inventory.js`

    export class Inventory {
      constructor(initial = {})
      counts                              // plain object keyed by MATERIALS[].yield
      add(key, n = 1)
      take(key, n = 1)                    // -> boolean
      has(key, n = 1)                     // -> boolean
      serialize()
      static deserialize(obj)
    }

### `src/systems/lumen.js`

    export class LumenField {
      constructor(initial = 0)
      charge; capacity
      update(dt, ctx)      // ctx = { nearLumen: number, phase: number }
      deposit(n)
      spend(n)             // -> boolean
      get ratio()
      serialize()
      static deserialize(obj)
    }

Drains slowly at night, tops up near Lumen cells and in daylight. Clamp to
`0..capacity`.

### `src/systems/persistence.js`

    export function saveGame(state)        // state = { world, player, inventory, lumen, sky }
    export function loadGame()             // -> raw object | null
    export function clearSave()
    export function applySave(raw, state)  // -> boolean

Store **edits, not the whole world**: only cells that differ from a fresh
generation, plus seed, player transform, inventory, lumen and sky phase. Wrap all
localStorage access in try/catch and degrade silently when storage is
unavailable or quota-exceeded.

### `src/ui/hud.js` and `src/ui/hud.css`

    export class Hud {
      constructor(root, hooks)   // hooks = { onSelectMaterial(id), onSave(), onLoad(), onAsk(), onReset() }
      setInventory(counts); setLumen(ratio); setPhase(phase); setTarget(info)
      setStatus(text); showLore(text); setFps(n)
      dispose()
    }

Flat DOM, no deep trees. Crosshair, a hotbar of `PLACEABLE` materials, a lumen
meter, inventory counts, a clock, an FPS readout, a controls card and a lore
panel. Readable at 360px wide. Respect `prefers-reduced-motion`.

### `src/systems/lore.js`

    export async function describeRegion(payload, options)
    // POST /api/lore with { seed, x, y, z, materials, phase } -> { text } | null

Never throws. Returns `null` on any failure: offline, 4xx, 5xx, timeout, or
malformed JSON. Uses `AbortController` with a default 12000 ms timeout. Validates
that `text` is a string under 600 chars before returning it. The game must stay
fully playable when this always returns `null`.

## Society layer (added 2026-09-12)

New modules under `src/agents/`, `src/council/`, `src/camera/`, `src/boot/` and
`src/ui/roster.js`, `src/ui/councilPanel.js`. Their public surfaces are the
class and function signatures documented in each file's JSDoc; treat those
headers as the contract. Two rules carry over unchanged: nothing under `src/`
may read a credential, and the simulation must remain fully playable with the
server off — `src/systems/dialogue.js` returns local lines first and only ever
replaces them.

Every file is under the 300-line cap as of 2026-09-12. The seams, each owned by
its own module so the host stays small as it grows:

- `agents/blueprints.js` — structure plans (from `settlement.js`).
- `agents/locomotion.js` — `travelStep`, `stepBody` (from `agent.js`).
- `agents/bodySkin.js`, `agents/bodyBuilder.js` — skins and silhouettes; `body.js` animates.
- `council/enact.js` — `enactOption` (from `council.js`).
- `camera/directorInput.js` — `attachInput` (from `director.js`).
- `ui/dom.js`, `ui/councilFloor.js` — `el`, `renderCouncilFloor` (from `councilPanel.js`).
- `systems/edit-diff.js` — chunk diffing and the prune stash (from `persistence.js`).
- `agents/agentState.js` — `serializeAgent`, `restoreAgent` (from `agent.js`).
- `agents/affect.js`, `agents/thoughts.js`, `agents/work.js` — feelings, thought
  generation, and world-marking harvest/haul; `agent.js` calls them.
- `systems/log.js` — `EventLog`; `society.log` is the settlement's record.
- `council/minutes.js` — `openingMinutes`, `closingMinutes`, `ordinal`.
- `render/workFx.js` — `WorkFx` particle pool, owned by `boot/societyLayer.js`.
- `ui/lifePanel.js`, `ui/chronicleView.js`, `ui/life.css` — the viewer surfaces.
- `systems/mind.js`, `server/mind-route.js` — model-backed minds, talk, hall.
- `council/envelope.js`, `council/objectives.js`, `ui/envelopePanel.js` — proposals, chief of staff, objectives.
- `systems/talk.js`, `ui/talkBox.js`, `council/townhall.js`, `ui/hallPanel.js` — talk to one, summon all.
- `world/regrowth.js` — harvested cells heal; `agents/work.js` records them.
- `fauna/*` — species data, steering, instanced herds, the `Fauna` manager.
- `agents/actionsSocial.js`, `agents/score.js` — social actions and `want`; `actions.js` merges them.
- `boot/systemsLayer.js` — owns regrowth, fauna, envelope, town hall and their panels beside `societyLayer.js`.
- `server/static.js` — serves `dist/` when `SERVE_STATIC=1`.
- `council/assembly.js`, `ui/assemblyPanel.js` — the dawn/dusk digest.
- `agents/farm.js`, `agents/actionsFarm.js`, `agents/blueprintsFarm.js` — plots, crops, livestock actions.
- `agents/gear.js`, `agents/actionsCraft.js`, `agents/gearBody.js` — tools, crafting, worn gear on the body.
- `world/roads.js`, `agents/blueprintsTown.js`, `agents/upkeep.js` — roads (material id 10, packed earth), town buildings, decay and repair.
- `agents/relations.js`, `relationsQuery.js`, `quarrel.js`, `health.js`, `actionsRelate.js` — social life and injury.
- `world/fire.js`, `council/law.js`, `verdict.js`, `lawState.js`, `agents/actionsLaw.js`, `blueprintsLaw.js` — fire, dissent, trial, jail, exile, pardon.
- `boot/townLayer.js` — owns the world systems; `boot/systemsLayer.js` the Leader-facing ones.

`persistence.js` additionally persists `society` and `council` when
`state.settlement` (the society layer handle) is present; both keys are
optional so older saves still load.
