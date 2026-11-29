# AGENTS.md — bootstrap instructions for any agent working on Lumenwild

Before implementing features:

1. Read `skills/output.md`.
2. Read `skills/memory.md`.
3. Read `CONTRACT.md` — it is authoritative for every module signature.
4. Inspect the current repository.
5. Reuse the existing API key and model configuration (`OPENROUTER_API_KEY`,
   `OPENROUTER_MODEL` in the gitignored `.env`). Do not add a second provider.
6. Do not print or expose secrets. Never write a key into `src/`, markdown, or
   any git-tracked file.
7. Read the memory files in `memory/` before assuming anything about state.
8. Build incrementally, in `memory/roadmap.md` order. Real life by its real
   names; Mojang-specific inventions stay out.
9. Run `npm run build` after each milestone and report the exact result.
10. End every task using the required output format in `skills/memory.md`.

## Hard rules

- Keep intended source committed and pushed to the public GitHub repository
  under its MIT license. Keep secrets, saves, hosting output and local music
  out of Git. Bidlark is a separate private product; never copy its code or data.
- `src/core/constants.js` is read-only to feature work. Material ids must never
  be renumbered — saved worlds reference them.
- Nothing under `src/` may read `.env`, `process.env` or `import.meta.env`.
  The only credential holders are `server/index.js` and `agent.py`.
- The game must stay fully playable with the server switched off.
- Three.js and GSAP are the only runtime dependencies. Do not add more.
- Changing terrain generation invalidates saves — bump `SAVE_KEY` when you do.

## Commands

```bash
npm install       # once
npm run dev       # Vite on :5173
npm run server    # optional lore API on :8787
npm run build     # production build — must exit 0
python agent.py   # autonomous milestone agent (OpenRouter)
```
