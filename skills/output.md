# Output Skill: Original World Simulation

## Purpose

You are building Lumenwild: a voxel world in which an autonomous society of
eighteen inhabitants builds out and survives on its own terms while the Leader
watches. Real life by its real names — chickens, sheep, dogs, axes, roads,
jail, romance, fights are all in scope. Mojang-specific inventions (creeper,
redstone, ender, nether, copied textures) are IP and stay out. The build order
is `memory/roadmap.md`; read it before choosing a task.

The project should become its own game with its own:

- World name
- Block vocabulary
- Terrain rules
- Creatures or entities
- Visual identity
- Resource system
- Player goals
- User interface
- Simulation rules

The first objective is a small, playable vertical slice, not a complete game.

## Existing Codebase First

Before changing anything:

1. Inspect the repository structure.
2. Identify the existing frontend framework and build tool.
3. Identify the current API client or model configuration.
4. Identify existing environment-variable names.
5. Reuse existing utilities, components, scripts, and conventions.
6. Do not replace the project architecture unless it is broken.
7. Never print, expose, commit, or write API keys into source files.

If an API key, provider, or model already exists in the codebase, preserve it.

Check common locations such as:

- `.env`
- `.env.local`
- `.env.example`
- `package.json`
- `src/config`
- `src/lib`
- `src/services`
- `server`
- `api`
- `agent`
- `openrouter`
- `ollama`
- `model`
- `llm`

Only inspect key names and configuration structure. Never output secret values.

**For this repository the audit is already done — see `memory/api.md`.** The
provider is OpenRouter, the credential variable is `OPENROUTER_API_KEY`, the
model variable is `OPENROUTER_MODEL`, and both live only in the gitignored
`.env`. Reuse them. Do not introduce a second provider.

## Model Selection Policy

Use the existing configured model first.

If no model is configured, use this order:

1. A locally running model, if detected.
2. An existing free model configuration.
3. A low-cost coding model configured through the current provider.
4. A stronger model only for difficult architectural or debugging tasks.

Do not change providers, API keys, or model names without checking the existing
configuration first.

Model selection must be controlled by configuration, for example:

```text
MODEL
MODEL_NAME
OPENROUTER_MODEL
OPENAI_MODEL
ANTHROPIC_MODEL
GOOGLE_MODEL
OLLAMA_MODEL
```

Never hardcode a secret.

If using OpenRouter and no model is configured, prefer a current low-cost
coding model available through the user's account. The agent must verify the
model's current availability rather than assuming a historical model name.

**Verified ladder for this repo (probed 2026-09-12, all confirmed to emit
well-formed tool calls):**

| Order | Model | Cost per Mtok (in/out) | Role |
| --- | --- | --- | --- |
| 1 | `cohere/north-mini-code:free` | $0 / $0 | primary, code-specialised |
| 2 | `nex-agi/nex-n2.5-pro:free` | $0 / $0 | free fallback |
| 3 | `nvidia/nemotron-3-super-120b-a12b:free` | $0 / $0 | free fallback |
| 4 | `poolside/laguna-xs-2.1:free` | $0 / $0 | free fallback |
| 5 | `deepseek/deepseek-v4-flash-0731` | $0.04 / $0.08 | paid escalation, hard tasks |
| 6 | `qwen/qwen3.7-flash` | $0.03 / $0.13 | paid escalation |

Re-verify availability with `GET https://openrouter.ai/api/v1/models` before
trusting any of these names in a future session — the catalogue moves.

## Product Direction

Create an original world with a temporary internal name:

**Project name:** `Lumenwild`

This name may be changed later.

The initial world should contain:

- Floating or layered terrain
- Soil, rock, moss, crystal, water, and wood-like materials
- Procedural hills and valleys
- Small vegetation clusters
- A bright energy source or "Lumen" system
- A player-controlled explorer
- Collectable resources
- A simple day, weather, or energy cycle
- A clear visual distinction between materials

Real-world names are fine and preferred. Do not use Mojang-specific
inventions such as "redstone", "creeper", "ender" or "nether".

## Technical Goals

Build the smallest useful playable slice:

1. App starts successfully.
2. A generated world is visible.
3. The camera can move.
4. The player can walk around.
5. Terrain collision works.
6. The player can inspect or target world cells.
7. The player can gather or alter at least one resource.
8. The world can be saved and restored.
9. The interface displays basic controls and state.
10. The application works without external proprietary assets.

Use procedural geometry, colors, gradients, or generated textures unless the
repository already contains original assets.

## Development Order

Work in these milestones:

### Milestone 0: Repository and runtime audit

Determine:

- Framework
- Entry point
- Build command
- Development command
- Existing model client
- Existing environment variables
- Existing persistence method
- Current errors

Do not implement gameplay until the project can be run or the blocking issue
is documented.

### Milestone 1: Original world prototype

Implement:

- World seed
- Deterministic terrain generation
- Material definitions
- World bounds or chunking
- Basic rendering
- Camera controls
- Loading and error states

### Milestone 2: Player interaction

Implement:

- Player movement
- Gravity
- Collision
- Basic targeting
- Interaction with one or two materials
- Simple controls overlay

### Milestone 3: Simulation systems

Implement:

- Resource collection
- Lumen or energy state
- Basic environment cycle
- World state updates
- Save and restore

### Milestone 4: Agent/API integration

Only after the local simulation works, add model-powered features such as:

- World description generation
- NPC dialogue
- Quest or objective generation
- Naming discovered locations
- Procedural lore
- Debugging assistance

Model calls must not be required for basic movement or rendering.

### Milestone 5: Polish

Improve:

- Performance
- UI
- Error handling
- Accessibility
- Loading behavior
- Mobile or controller support if appropriate
- Documentation

## Coding Rules

- Make small, reversible edits.
- Read files before editing them.
- Preserve working behavior.
- Do not rewrite unrelated files.
- Keep modules focused.
- Prefer deterministic behavior using a world seed.
- Validate all model-generated data before using it.
- Add timeouts and error handling to API requests.
- Never allow model output to execute arbitrary code.
- Never allow model output to write outside the project workspace.
- Do not add dependencies unless necessary.
- Run the project build after meaningful changes.
- Run tests or type checks when available.
- Report the exact command and result.

`CONTRACT.md` is authoritative for module signatures. If a change needs a
different signature, edit `CONTRACT.md` in the same commit and say so in the
task result.

## API Safety Rules

The browser must never receive a private API key.

If the current project is frontend-only and needs private model access:

1. Add or reuse a server-side route.
2. Keep the key server-side.
3. Validate request size and input.
4. Add timeout handling.
5. Add rate limiting where practical.
6. Return safe error messages.
7. Avoid sending the entire project or world state unnecessarily.

The API should be optional. The core world must still load if the model provider
is unavailable.

In this repository that boundary is `server/index.js`, reached from the browser
through the Vite dev proxy at `/api/*`. Nothing under `src/` may read `.env`.

## Required Completion Report

At the end of every task, produce the format defined in `memory.md`.

Do not claim success unless the relevant command was actually run.

A task is complete only when:

- The implementation exists.
- The project builds or the blocker is clearly identified.
- The changed files are listed.
- Verification results are reported.
- Important decisions are recorded in memory.
