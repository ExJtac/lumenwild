# API Configuration

- Provider: OpenRouter (`https://openrouter.ai/api/v1`)
- Client library: `openai` Python package (build agent) and `node:http` +
  `fetch` (runtime lore route). No SDK in the browser bundle.
- Access location: **server-side only** — `server/index.js` and `agent.py`.
- Credential variable: `OPENROUTER_API_KEY`
- Model variable: `OPENROUTER_MODEL`
- Fallback variable: `OPENROUTER_MODEL_FALLBACKS` (comma-separated ladder)
- Escalation variable: `OPENROUTER_MODEL_HARD`
- Current model: `cohere/north-mini-code:free`
- Timeout variable: `OPENROUTER_TIMEOUT` (seconds, default 90)
- Retry variable: `OPENROUTER_RETRIES` (default 3)
- Server port variable: `AGENT_PORT` (default 8787)
- Secrets live in `.env`, which is gitignored. `.env.example` holds names only.

## Model ladder

Verified 2026-09-12 by probing `POST /chat/completions` with a `write_file`
tool and confirming a well-formed tool call came back. Cost is USD per million
tokens.

| Order | Model | in / out | Notes |
| --- | --- | --- | --- |
| 1 | `cohere/north-mini-code:free` | 0 / 0 | primary; code-specialised, most token-efficient tool call observed |
| 2 | `nex-agi/nex-n2.5-pro:free` | 0 / 0 | free fallback |
| 3 | `nvidia/nemotron-3-super-120b-a12b:free` | 0 / 0 | free fallback |
| 4 | `poolside/laguna-xs-2.1:free` | 0 / 0 | free fallback |
| 5 | `deepseek/deepseek-v4-flash-0731` | 0.04 / 0.08 | paid escalation for hard tasks |
| 6 | `qwen/qwen3.7-flash` | 0.03 / 0.13 | paid escalation |

Probed and rejected: `poolside/laguna-s-2.1:free` and `google/gemma-4-31b-it:free`
were upstream rate-limited at probe time; `thinkingmachines/inkling:free` is
gated to approved agentic harnesses and returns an error on direct API use.

Re-verify with `GET /api/v1/models` before trusting these names again — the
catalogue changes and free tiers come and go.

## Runtime route

- `GET /api/health` -> `{ ok, model }`. Never includes the key.
- `POST /api/lore` -> `{ text }`. Body is validated and size-capped; per-IP rate
  limit; `AbortController` timeout; model ladder fallback on 429 or error.
- `POST /api/council` -> `{ lines: { <speakerId>: <line> } }`. One line of
  dialogue per council member for the open session. Pure validation, prompt and
  parsing live in `server/council-route.js`; traits are reduced to adjectives so
  no numeric model of a person leaves the process. An empty map is a valid reply
  — the client already rendered local lines and only replaces what comes back.
- `POST /api/mind` -> `{ thought, intent, note, proposal, feeling }` — one
  inhabitant's turn to think as themselves. `POST /api/talk` -> `{ reply,
  feeling, regard }`. `POST /api/hall` — the council route with up to 24
  speakers. Pure validation/prompt/parse in `server/mind-route.js`.
- Mind model: `OPENROUTER_MIND_MODEL` (default `deepseek/deepseek-v4-flash-0731`,
  ~$0.00004 per turn at ~700 in / 150 out tokens). Requests send
  `reasoning: { enabled: false }` — reasoning models otherwise spend the whole
  budget thinking and return no text. `OPENROUTER_TIMEOUT` under 1000 is
  seconds. `node server/probe.mjs [model] [payload.json]` shows a raw reply.
- Deploy: `ALLOWED_ORIGINS`, `BIND_HOST`, `SERVE_STATIC`, `STATIC_DIR`.
- The browser reaches these through the Vite dev proxy (`/api` -> `:8787`).

## Rules

- Never expose credentials to the browser.
- Never hardcode credentials.
- Core gameplay must work without the model: `src/systems/lore.js` returns
  `null` on every failure path and the game ignores it.
- Validate all model-generated JSON before use.
- Never log the key, including in error paths.
