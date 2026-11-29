# Decisions

## 2026-09-12 (later) — Real-life parity, Mojang IP excluded — SUPERSEDES the entry below

- Decision: The user chose "actual Minecraft parity" over original-only
  vocabulary. Interpreted as real-life analogues by their real names (chickens,
  sheep, dogs, cats, axes, roads, jail, romance, fights). Mojang-specific
  inventions (creeper, redstone, ender, nether, copied textures) remain
  excluded because they are IP rather than life.
- Reason: The user wants a full real-life society sim — "just like the life we
  live today in real life" — and the best version of that, not a stylised
  abstraction of it.
- Consequence: `world-design.md` Creative Constraints rewritten. The locked
  material list stays; new materials append at id 10+. Creature and tool names
  are plain English. The world name, terrain and Lumen energy system are
  unchanged and remain original.

## 2026-09-12 — Use an original voxel-world concept (SUPERSEDED above)

- Decision: Build Lumenwild as its own world instead of reproducing an existing
  commercial game.
- Reason: The project should have original identity, mechanics, terminology,
  and assets.
- Consequence: All materials, creatures, interfaces, and lore must use original
  names and designs. The material vocabulary in `src/core/constants.js` is the
  approved list.

## 2026-09-12 — Greenfield project rather than grafting onto osint-desk

- Decision: Create a new repository at `CascadeProjects/lumenwild` instead of
  adding the simulation to `osint-desk`, which was only the place the
  OpenRouter credential was expected to live.
- Reason: `osint-desk` is a Python OSINT toolkit with deliberate Docker and
  venv constraints documented in its own CLAUDE.md. A browser game shares
  nothing with it, and the audit found no OpenRouter configuration there at all
  (its `.env` holds Yente, Aleph, FEC, Serper and CourtListener keys only).
- Consequence: The credential was supplied directly by the user and now lives
  in this project's gitignored `.env`. Nothing was changed in `osint-desk`.

## 2026-09-12 — Lock a module contract before writing modules

- Decision: `CONTRACT.md` fixes every exported name, signature and return shape,
  and `src/core/constants.js` is read-only to feature work.
- Reason: The engine's modules have tight mutual contracts (world <-> mesher
  <-> player <-> targeting). Modules were authored in parallel; without a
  frozen interface they drift and the integration cost exceeds the savings.
- Consequence: A change that needs a different signature must edit
  `CONTRACT.md` in the same commit and say so in the task result.

## 2026-09-12 — Persist edits, not the world

- Decision: `src/systems/persistence.js` stores the seed plus a sparse diff of
  cells that differ from a fresh generation.
- Reason: A full world dump is megabytes and blows the localStorage quota after
  a few chunks; the generator is deterministic, so the diff is sufficient.
- Consequence: The generator's output must stay stable. Changing terrain
  generation invalidates existing saves — bump `SAVE_KEY` when that happens.

## 2026-09-12 — Keep the model server-side and optional

- Decision: The OpenRouter key lives only in `.env`, is read only by
  `server/index.js` and `agent.py`, and the lore route is optional.
- Reason: A browser bundle cannot hold a private key, and a game that needs a
  network round trip to render is a game that breaks offline.
- Consequence: `src/systems/lore.js` must never throw and must return `null` on
  every failure path. No feature may depend on it.

## 2026-09-12 — Cheapest-first model ladder with automatic escalation

- Decision: Default to `cohere/north-mini-code:free`, fall through three more
  free models, and escalate to `deepseek/deepseek-v4-flash-0731` only when the
  free tier stalls or repeats an error three times.
- Reason: The user asked for the cheapest effective agentic models. All six
  were probed live for well-formed tool calls before being written down; the
  free tier costs nothing and the paid escalation is $0.04/$0.08 per Mtok.
- Consequence: Model names must be re-verified against
  `GET https://openrouter.ai/api/v1/models` in future sessions. Do not assume
  a historical model name still resolves.
