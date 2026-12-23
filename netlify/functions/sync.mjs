// Netlify Function „sync“ – Speicher für den Abgleich zwischen euren Geräten (Netlify Blobs).
//
// Sicherheit:
//  - Hier kommen NUR Ende-zu-Ende-verschlüsselte Daten an ({ e: "…" }). Netlify kann sie nicht lesen.
//  - Die Haushalts-Kennung ist ein SHA-256-Wert aus eurem geheimen Haushalts-Code (der Code selbst kommt nie hier an).
//    Ohne den Einladungslink kann niemand eure Daten abrufen oder entschlüsseln.
//  - Es wird nichts protokolliert.
//
// Aufbau: Jede Änderung wird als neuer, unveränderlicher Eintrag „<haushalt>/log/<zeit>-<zufall>“ abgelegt
// (kein Überschreiben → keine Konflikte zwischen gleichzeitig speichernden Geräten). Ältere Einträge werden
// gelegentlich zu einem Schnappschuss zusammengefasst. Die Geräte lösen Konflikte selbst (neuere Änderung gewinnt).
import { getStore } from '@netlify/blobs';
import { denyIfNoAccess } from '../lib/gate-node.mjs';
import { randomBytes } from 'node:crypto';

const KINDS = new Set(['expense', 'sub', 'category', 'settings', 'rule', 'shop', 'recipe', 'avatar', 'product', 'pantry', 'plan']);
const HID = /^[0-9a-f]{64}$/;
const PAGE = 1000;
const MAX_BODY = 2_000_000;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const stamp = (ms) => String(ms).padStart(15, '0');
const keyTime = (key) => Number(key.split('/log/')[1].slice(0, 15));
const store = () => getStore({ name: 'ausgaben-sync', consistency: 'strong' });
/** Viele Blobs gleichzeitig lesen (statt nacheinander – sonst läuft die Funktion bei vielen Einträgen in die Zeitgrenze) */
async function getAll(s, keys, n = 25) {
  const out = new Array(keys.length);
  for (let i = 0; i < keys.length; i += n) {
    const part = await Promise.all(keys.slice(i, i + n).map((k) => s.get(k, { type: 'json' })));
    part.forEach((v, j) => { out[i + j] = v || []; });
  }
  return out;
}

async function push(hid, items) {
  if (!Array.isArray(items) || items.length > 1000) return json({ error: 'Ungültige Daten' }, 400);
  const clean = [];
  for (const i of items) {
    if (!i || !KINDS.has(i.kind) || typeof i.id !== 'string' || i.id.length < 1 || i.id.length > 200) continue;
    const mtime = Number(i.mtime);
    if (!Number.isFinite(mtime)) continue;
    const data = i.data && typeof i.data.e === 'string' ? { e: i.data.e } : null; // nur verschlüsselte Inhalte
    clean.push({ kind: i.kind, id: i.id, data, mtime, deleted: !!i.deleted });
  }
  if (!clean.length) return json(0);
  const now = Date.now();
  const rand = randomBytes(5).toString('hex');
  await store().setJSON(`${hid}/log/${stamp(now)}-${rand}`, clean);
  return json(clean.length);
}

/** Viele alte Einträge zu einem Schnappschuss zusammenfassen (neuere Änderung je Eintrag gewinnt) */
async function compact(s, hid, keys) {
  const cutoff = Date.now() - 24 * 3600e3;
  const old = keys.filter((k) => keyTime(k) < cutoff);
  if (old.length < 200) return;
  const merged = new Map();
  const all = await getAll(s, old);
  for (const rows of all) {
    for (const r of rows) {
      const id = `${r.kind}:${r.id}`;
      const cur = merged.get(id);
      if (!cur || r.mtime >= cur.mtime) merged.set(id, r);
    }
  }
  // In Teile von max. ~1 MB schreiben (Antworten der Funktion dürfen nicht zu groß werden)
  const parts = [[]]; let size = 0;
  for (const r of merged.values()) {
    const len = (r.data && typeof r.data.e === 'string' ? r.data.e.length : 0) + 200;
    if (parts[parts.length - 1].length && size + len > 1_000_000) { parts.push([]); size = 0; }
    parts[parts.length - 1].push(r); size += len;
  }
  const t = keyTime(old[old.length - 1]);
  const names = parts.map((_, i) => `${hid}/log/${stamp(t - (parts.length - 1 - i))}-snapshot`);
  for (let i = 0; i < parts.length; i++) await s.setJSON(names[i], parts[i]);
  for (let i = 0; i < parts.length; i++) { const back = await s.get(names[i], { type: 'json' }); if (!back || back.length !== parts[i].length) return; } // erst prüfen, dann aufräumen
  const del = old.filter((k) => !names.includes(k));
  for (let i = 0; i < del.length; i += 25) await Promise.all(del.slice(i, i + 25).map((k) => s.delete(k)));
}

async function pull(hid, since) {
  const sinceMs = Date.parse(since || '1970-01-01T00:00:00Z');
  if (!Number.isFinite(sinceMs)) return json({ error: 'Ungültiger Zeitpunkt' }, 400);
  const s = store();
  let keys = (await s.list({ prefix: `${hid}/log/` })).blobs.map((b) => b.key).sort();
  if (keys.length > 400) { // zusammenfassen – abwarten, damit es nicht jedes Mal halb abgebrochen wird
    try { await compact(s, hid, keys); keys = (await s.list({ prefix: `${hid}/log/` })).blobs.map((b) => b.key).sort(); } catch { /* nächstes Mal */ }
  }
  const want = keys.filter((k) => keyTime(k) > sinceMs);
  const rows = []; let bytes = 0;
  for (let i = 0; i < want.length; i += 25) {
    const chunk = want.slice(i, i + 25), got = await getAll(s, chunk);
    let stop = false;
    for (let j = 0; j < chunk.length; j++) {
      const k = chunk[j], t = keyTime(k), batch = got[j];
      const updated_at = new Date(t).toISOString();
      for (const r of batch) { rows.push({ ...r, updated_at }); bytes += (r.data && typeof r.data.e === 'string' ? r.data.e.length : 0) + 200; }
      if (rows.length >= PAGE || bytes > 3_500_000) { stop = true; break; } // Rest beim nächsten Abruf (Antwort-Grenze der Funktionen)
    }
    if (stop) break;
  }
  return json(rows);
}

/** Nur Zählung (keine Inhalte): wie viele Einträge je Art liegen für diesen Haushalt vor */
async function stats(hid) {
  const s = store();
  const { blobs } = await s.list({ prefix: `${hid}/log/` });
  const latest = new Map();
  for (const rows of await getAll(s, blobs.map((x) => x.key).sort())) for (const r of rows) latest.set(`${r.kind}:${r.id}`, r);
  const out = {};
  for (const r of latest.values()) if (!r.deleted) out[r.kind] = (out[r.kind] || 0) + 1;
  return json(out);
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Nur POST erlaubt' }, 405);
  const deny = await denyIfNoAccess(req); if (deny) return deny;
  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_BODY) return json({ error: 'Zu groß' }, 413);
  let body;
  try { body = await req.json(); } catch { return json({ error: 'Ungültige Anfrage' }, 400); }
  const hid = String(body.p_household || '');
  if (!HID.test(hid)) return json({ error: 'Haushalts-Kennung ungültig' }, 400);
  try {
    if (body.fn === 'sync_push') return await push(hid, body.p_items);
    if (body.fn === 'sync_pull') return await pull(hid, body.p_since);
    if (body.fn === 'sync_stats') return await stats(hid);
    return json({ error: 'Unbekannte Aktion' }, 400);
  } catch {
    return json({ error: 'Speicher vorübergehend nicht erreichbar' }, 503);
  }
};

export const config = { path: '/api/sync' };
