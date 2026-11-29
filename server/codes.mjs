#!/usr/bin/env node
/**
 * @file Mint and list access codes for the living world. Codes are what a
 * Club Vatra or Dankster Intel member gets from Danks; one code turns a
 * watcher into a member. Run against the same `DATA_DIR` the host uses.
 *
 *   node server/codes.mjs add 5        five single-use codes
 *   node server/codes.mjs add 1 10     one code good for ten people
 *   node server/codes.mjs list         codes with uses left
 *   node server/codes.mjs stats        users, members, codes left
 *
 * @module server/codes
 */

import { loadConfig } from './config.js';
import { Users } from './sim/users.js';

const config = loadConfig();
const users = new Users(config.dataDir, config.adminCode);
const [cmd = 'stats', a = '1', b = '1'] = process.argv.slice(2);
const out = (line) => process.stdout.write(`${line}\n`);

if (cmd === 'add') {
  const count = Math.max(1, Math.min(50, Number.parseInt(a, 10) || 1));
  const uses = Math.max(1, Math.min(500, Number.parseInt(b, 10) || 1));
  for (const code of users.mint(count, uses)) out(code);
} else if (cmd === 'list') {
  for (const c of users.codes) if (c.uses > 0) out(`${c.code}  uses left: ${c.uses}`);
} else {
  const s = users.stats();
  out(`users ${s.users}, members ${s.members}, code uses left ${s.codesLeft}, data in ${config.dataDir}`);
}
