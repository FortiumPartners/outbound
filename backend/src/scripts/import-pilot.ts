/**
 * Imports CPO's pilot list (#51) as signals through the Outbound API, so each company is
 * enriched like any other signal. Idempotent: rows whose (source, sourceId) already exist
 * are skipped. Dry run by default; --apply posts.
 *
 * Env: OUTBOUND_API_URL (default the prod API), SCOUT_API_KEY (bearer token).
 * Usage: tsx src/scripts/import-pilot.ts <pilot.csv> [--apply]
 * Exit 1 if any row fails, so a partial import never reads as done.
 */
import { readFile } from 'node:fs/promises';
import { parseCsv, planImport } from '../services/pilot-import.js';
import { PILOT_SOURCE } from '../services/pilot.js';

const API = (process.env.OUTBOUND_API_URL ?? 'https://outbound-ikby.onrender.com').replace(/\/$/, '');

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const key = process.env.SCOUT_API_KEY;
  if (!key) throw new Error('SCOUT_API_KEY must be set');
  return fetch(`${API}/api/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...init.headers },
  });
}

async function existingSourceIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  for (let page = 1; ; page++) {
    const res = await api(`/signals?source=${encodeURIComponent(PILOT_SOURCE)}&limit=100&page=${page}`);
    if (!res.ok) throw new Error(`listing existing pilot signals failed: HTTP ${res.status}`);
    const body = (await res.json()) as { data: { sourceId: string | null }[]; pagination: { total: number } };
    for (const s of body.data) if (s.sourceId) ids.add(s.sourceId);
    if (page * 100 >= body.pagination.total) return ids;
  }
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) throw new Error('usage: import-pilot.ts <pilot.csv> [--apply]');
  const apply = process.argv.includes('--apply');

  const rows = parseCsv(await readFile(file, 'utf8'));
  const existing = await existingSourceIds();
  const { toCreate, skipped } = planImport(rows, existing);
  const byArm = (arm: string) => toCreate.filter(s => s.rawPayload.arm === arm).length;
  console.log(`rows=${rows.length} existing=${skipped.length} toCreate=${toCreate.length} (trigger ${byArm('trigger')}, control ${byArm('control')}) apply=${apply}`);
  if (!apply) return;

  let failed = 0;
  for (const signal of toCreate) {
    const res = await api('/signals', { method: 'POST', body: JSON.stringify(signal) });
    if (res.status === 201) continue;
    failed++;
    console.error(`${signal.sourceId}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  console.log(`created=${toCreate.length - failed} failed=${failed}`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
