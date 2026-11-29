/**
 * @file Run the dev server and the minds server together, on any OS.
 * `npm run all` — Vite on :5173 and the OpenRouter-backed server on :8787.
 * Ctrl+C stops both. Replaces the `&`-based start script, which does not work
 * in PowerShell or cmd.
 * @module scripts/dev
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const npx = isWin ? 'npx.cmd' : 'npx';

const children = [
  spawn(npx, ['vite', '--port', '5173', '--strictPort'], { cwd: ROOT, stdio: 'inherit', shell: isWin }),
  spawn(process.execPath, ['server/index.js'], { cwd: ROOT, stdio: 'inherit' }),
];

const stop = () => { for (const c of children) if (!c.killed) c.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', (code) => { if (code && code !== 0) stop(); });
