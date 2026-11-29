# Project

- Name: Lumenwild
- Description: A procedural voxel world where an autonomous society builds out and survives while the Leader watches. Real-life parity; see `roadmap.md`.
- Platform: Browser (desktop + touch), mobile-first rendering budget
- Framework: Vanilla ES modules + Three.js 0.169 + GSAP 3
- Build tool: Vite 5
- Dev command: `npm run dev` (Vite on port 5173)
- Server command: `npm run server` (minds API on port 8787; with `HOST_SIM=1` it hosts the living world — see `host.md`)
- Build command: `npm run build`
- Preview command: `npm run preview`
- Test command: `npm run verify` — 15 headless suites, 583 checks
  (`verify.mjs` engine, `society-verify.mjs`, …, `host-verify.mjs` the
  living world); no browser; about three minutes
- Type-check command: none — plain JS with JSDoc, no TypeScript pass configured
- Entry point: `index.html` -> `src/main.js`
- Authoritative contract: `CONTRACT.md`
- Authoritative constants: `src/core/constants.js`
- Current milestone: Milestones 0-5 and Roadmap Stages 0-1 complete. Stage 2
  (Minds) is next; see `roadmap.md`.
- Live window: https://lumenwild.netlify.app (Netlify site `lumenwild`, project id d515bcec-654f-4995-822e-35725f679cb8; `/api/*` proxied to the host). Redeploy: `npm run build && netlify deploy --prod --dir=dist`.
- Live world: https://lumenwild-production.up.railway.app (Railway project `lumenwild` 60ec2a9e-…, service `lumenwild` c913c16a-…, volume `/data`; account YaaaapinDev). Redeploy: `railway up -d -y -s lumenwild`. The owner's `ADMIN_CODE` and the local one live only in env / `.env`.
- Last updated: 2026-09-14
