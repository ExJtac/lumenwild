/**
 * @file The dossier as text: a Markdown report a person wants to read, and
 * CSV a spreadsheet wants to open. Deterministic for a given dossier.
 * @module server/sim/dossierText
 */

/** @param {number} x Number. @returns {string} Two decimals, or the integer. */
const num = (x) => (Number.isInteger(x) ? String(x) : (Number(x) || 0).toFixed(2));
/** @param {string} s Text. @returns {string} Safe in a Markdown table cell. */
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
/** @param {*} v Value. @returns {string} CSV-quoted when needed. */
const csv = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/**
 * A change line between two numbers.
 * @param {string} label What. @param {number} was Yesterday. @param {number} now Today.
 * @returns {string} e.g. "stone 40 → 62".
 */
const change = (label, was, now) => `${label} ${num(was)} → ${num(now)}`;

/**
 * What moved since the previous dossier.
 * @param {Object} d Today. @param {Object|null} prev Yesterday.
 * @returns {string[]} Lines.
 */
export function changes(d, prev) {
  if (!prev || !prev.world) return [];
  const w = d.world, p = prev.world;
  const out = [];
  for (const k of ['population', 'built', 'food', 'timber', 'stone', 'lumen', 'jailed']) if (w[k] !== p[k]) out.push(change(k, p[k], w[k]));
  if (Math.abs(w.morale - p.morale) >= 0.02) out.push(change('morale', p.morale, w.morale));
  for (const k of Object.keys(d.indices || {})) if (prev.indices && Math.abs((d.indices[k] || 0) - (prev.indices[k] || 0)) >= 0.02) out.push(change(k, prev.indices[k], d.indices[k]));
  return out;
}

/**
 * The report.
 * @param {Object} d The dossier. @param {Object|null} [prev] Yesterday's, for the changes section.
 * @returns {string} Markdown.
 */
export function toMarkdown(d, prev = null) {
  const w = d.world;
  const L = [];
  L.push(`# Lumenwild — day ${d.day} (${d.date})`, '', `*${d.calendar}.* Pace ×${Math.round(24 / d.pace.realHoursPerDay)}: a day of theirs is ${d.pace.realHoursPerDay} real hours. This report covers ${d.inGameHoursCovered} of their hours.`, '');
  L.push('## Headline', '', `- **${w.population} people**, ${w.built} structures built, ${w.queued} queued, morale ${num(w.morale)}, health ${num(w.health)}, hope ${num(w.hope)}.`,
    `- Stores: ${Object.entries(w.stock).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
    `- Animals: ${Object.entries(w.animals || {}).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}. Jailed ${w.jailed}, exiled ${w.exiled}. Leader standing ${num(w.standing)}.`,
    `- ${d.counts.entries} events recorded: ${d.counts.thoughts} thoughts, ${d.counts.social} social, ${d.counts.work} work, ${d.counts.council} council.`, '');
  const moved = changes(d, prev);
  if (moved.length) L.push('## Since yesterday', '', ...moved.map((m) => `- ${m}`), '');
  if (d.narrative) L.push('## Field notes', '', d.narrative, '');
  if (d.hypotheses.length) L.push('## Hypotheses', '', ...d.hypotheses.map((h, i) => `${i + 1}. ${h}`), '');
  L.push('## Indices', '', '| Index | Value | Definition |', '| --- | --- | --- |');
  for (const [k, v] of Object.entries(d.indices)) L.push(`| ${k} | ${num(v)} | ${cell(d.definitions[k] || '')} |`);
  L.push('', '## Needs and feelings (mean · variance)', '', '| Axis | Mean | Variance |', '| --- | --- | --- |');
  for (const [k, s] of Object.entries(d.needs)) L.push(`| ${k} | ${num(s.mean)} | ${num(s.variance)} |`);
  for (const [k, s] of Object.entries(d.affect)) L.push(`| ${k} | ${num(s.mean)} | ${num(s.variance)} |`);
  L.push('', '## Decisions and their effects', '');
  if (!d.decisions.length) L.push('No decisions yet.');
  for (const r of d.decisions.slice(-15).reverse()) {
    const effects = (r.deltas || []).map((h) => `${h.label}: ${h.chips.length ? h.chips.join(', ') : 'no change'}`).join('; ') || 'too soon to tell';
    L.push(`- **${cell(r.title)}** (${r.kind}, ${cell(r.by && r.by.name)}) — ${cell(r.detail)} → ${effects}`);
  }
  L.push('', '## The people', '');
  for (const p of d.people) {
    const rel = p.relationships;
    L.push(`### ${p.name} — ${p.role}${p.council ? ', council' : ''}`, '',
      `${p.mood}, ${p.feeling}; morale ${num(p.morale)}, health ${num(p.health)}, regards the Leader ${num(p.opinionOfLeader)}${p.jailed ? ', **jailed**' : ''}${p.exiled ? ', **exiled**' : ''}. Now: ${p.verb}.`,
      `Needs: ${Object.entries(p.needs).map(([k, v]) => `${k} ${num(v)}`).join(', ')}. Feelings: ${Object.entries(p.affect).filter(([, v]) => v > 0.3).map(([k, v]) => `${k} ${num(v)}`).join(', ') || 'quiet'}.`,
      `Brought: ${Object.entries(p.contribution).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing yet'}. ${rel.partner ? `Partner ${rel.partner}. ` : ''}${rel.bestFriend ? `Closest to ${rel.bestFriend}. ` : ''}${rel.rivals.length ? `Rivals: ${rel.rivals.join(', ')}. ` : ''}Reputation ${num(rel.reputation)}. ${p.mindThoughts} thoughts of their own today, ${p.talks} talks.`);
    if (p.quotes.length) L.push('', ...p.quotes.map((q) => `> ${cell(q)}`));
    if (p.notesToday.length) L.push('', ...p.notesToday.map((n) => `- ${cell(n)}`));
    L.push('');
  }
  L.push('## Notable events', '');
  for (const e of d.events.notable) L.push(`- [${e.kind}] ${cell(e.text)}`);
  L.push('', '## The bill', '', `Model calls ${d.usage.calls} (${d.usage.failures} failed), ${d.usage.prompt} prompt tokens, ${d.usage.completion} completion tokens since the host started; minds today ${d.usage.minds.today}/${d.usage.minds.cap}.`);
  if (d.audit) L.push(`Requests today: ${d.audit.lines} lines, statuses ${JSON.stringify(d.audit.statuses)}, ${d.audit.distinctIps} distinct addresses, acts ${JSON.stringify(d.audit.acts)}, sign-ins ${JSON.stringify(d.audit.auth)}.`);
  if (d.thread.length) L.push('', '## X thread', '', ...d.thread.map((t, i) => `${i + 1}/ ${t}`));
  L.push('', `*Generated ${new Date(d.generatedAt).toISOString()} · uptime since ${new Date(d.upSince).toISOString()} · ${d.restored ? 'restored' : 'founded'} · ${d.errors} errors · ${d.saves} saves.*`, '');
  return L.join('\n');
}

/**
 * One row per person.
 * @param {Object} d The dossier.
 * @returns {string} CSV.
 */
export function toCsv(d) {
  const needKeys = Object.keys(d.needs), affectKeys = Object.keys(d.affect);
  const head = ['date', 'day', 'id', 'name', 'role', 'council', 'mood', 'feeling', 'morale', 'health', 'opinionOfLeader', 'jailed', 'exiled', ...needKeys.map((k) => `need_${k}`), ...affectKeys.map((k) => `affect_${k}`), 'contributionTotal', 'reputation', 'partner', 'thoughts', 'mindThoughts', 'talks'];
  const rows = d.people.map((p) => [d.date, d.day, p.id, p.name, p.role, p.council ? 1 : 0, p.mood, p.feeling, p.morale, p.health, p.opinionOfLeader, p.jailed ? 1 : 0, p.exiled ? 1 : 0,
    ...needKeys.map((k) => p.needs[k]), ...affectKeys.map((k) => p.affect[k]), Object.values(p.contribution).reduce((s, v) => s + (Number(v) || 0), 0), p.relationships.reputation, p.relationships.partner || '', p.thoughts, p.mindThoughts, p.talks]);
  return [head, ...rows].map((r) => r.map(csv).join(',')).join('\n');
}

/**
 * The world's numbers as one row, for a day-over-day sheet.
 * @param {Object} d The dossier.
 * @returns {string} CSV with a header and one row.
 */
export function toWorldCsv(d) {
  const w = d.world;
  const flat = { date: d.date, day: d.day, population: w.population, built: w.built, queued: w.queued, morale: w.morale, health: w.health, hope: w.hope, jailed: w.jailed, exiled: w.exiled, standing: w.standing, ...Object.fromEntries(Object.entries(w.stock).map(([k, v]) => [`stock_${k}`, v])), ...Object.fromEntries(Object.entries(w.animals || {}).map(([k, v]) => [`animals_${k}`, v])), ...d.indices, ...Object.fromEntries(Object.entries(d.counts).map(([k, v]) => [`count_${k}`, v])) };
  return `${Object.keys(flat).map(csv).join(',')}\n${Object.values(flat).map(csv).join(',')}`;
}
