/**
 * @file Mail through the Resend HTTP API — plain `fetch`, one endpoint,
 * attachments as base64. Never throws, never logs the key, retries once on
 * a 429 or a 5xx. Without a key or an address it says so and sends nothing.
 * @module server/sim/mailer
 */

/** Resend's send endpoint. @type {string} */
const RESEND_URL = 'https://api.resend.com/emails';
/** Resend accepts about 40 MB per message; stay well under. @type {number} */
export const ATTACHMENT_LIMIT = 30 * 1024 * 1024;

/**
 * A minimal HTML rendering of Markdown: headings, quotes, lists, tables as
 * preformatted text, paragraphs. Enough for a mail client.
 * @param {string} md Markdown.
 * @returns {string} HTML.
 */
export function markdownToHtml(md) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>');
  const out = [];
  let para = [], table = [], list = [];
  const flush = () => {
    if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
    if (table.length) { out.push(`<pre>${esc(table.join('\n'))}</pre>`); table = []; }
    if (list.length) { out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`); list = []; }
  };
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { flush(); continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { flush(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (line.startsWith('|')) { if (para.length || list.length) flush(); table.push(line); continue; }
    if (line.startsWith('> ')) { flush(); out.push(`<blockquote>${inline(line.slice(2))}</blockquote>`); continue; }
    const li = /^(?:[-*]|\d+[./])\s+(.*)$/.exec(line);
    if (li) { if (para.length || table.length) flush(); list.push(li[1]); continue; }
    if (table.length || list.length) flush();
    para.push(line);
  }
  flush();
  return `<div style="font: 14px/1.5 -apple-system, Segoe UI, sans-serif; color: #222; max-width: 760px">${out.join('\n')}</div>`;
}

/**
 * Send one report.
 * @param {Object} options { key, to, from, subject, markdown, attachments: [{ filename, content: string|Buffer }], fetchImpl? }.
 * @returns {Promise<{ok: boolean, status: number, id?: string, error?: string}>} Outcome.
 */
export async function sendReport({ key, to, from, subject, markdown, attachments = [], fetchImpl }) {
  if (!key || !to || !from) return { ok: false, status: 0, error: 'no key or address' };
  const doFetch = fetchImpl || fetch;
  let total = 0;
  const files = [];
  for (const a of attachments) {
    const buf = Buffer.isBuffer(a.content) ? a.content : Buffer.from(String(a.content), 'utf8');
    total += buf.length;
    if (total > ATTACHMENT_LIMIT) break;
    files.push({ filename: a.filename, content: buf.toString('base64') });
  }
  const body = JSON.stringify({ from, to: [to], subject, text: markdown, html: markdownToHtml(markdown), attachments: files });
  let last = { ok: false, status: 0, error: 'not sent' };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await doFetch(RESEND_URL, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      if (res.ok) return { ok: true, status: res.status, id: data && data.id };
      last = { ok: false, status: res.status, error: data && data.message ? String(data.message).slice(0, 200) : `http ${res.status}` };
      if (!(res.status === 429 || res.status >= 500)) return last;
    } catch {
      last = { ok: false, status: 0, error: 'network' };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}
