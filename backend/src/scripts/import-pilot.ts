/**
 * Imports CPO's pilot list (#51) as signals through the Outbound API, so each company is
 * enriched like any other signal. Idempotent: rows whose (source, sourceId) already exist
 * are skipped. Dry run by default; --apply posts.
 *
 * --sync instead PATCHes already-imported rows whose CSV content changed (a confirmed domain, a
 * new column, a taxonomy change) and reports CSV rows that were never imported. Still dry by default.
 *
 * Env: OUTBOUND_API_URL (default the prod API), SCOUT_API_KEY (bearer token).
 * Usage: tsx src/scripts/import-pilot.ts <pilot.csv> [--sync] [--apply]
 * Exit 1 if any row fails, so a partial import never reads as done.
 */
import { readFile } from 'node:fs/promises';
import { parseCsv, planImport, planSync, type StoredPilotSignal } from '../services/pilot-import.js';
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

async function existingSignals(): Promise<Map<string, StoredPilotSignal>> {
  const bySourceId = new Map<string, StoredPilotSignal>();
  for (let page = 1; ; page++) {
    const res = await api(`/signals?source=${encodeURIComponent(PILOT_SOURCE)}&limit=100&page=${page}`);
    if (!res.ok) throw new Error(`listing existing pilot signals failed: HTTP ${res.status}`);
    const body = (await res.json()) as { data: (StoredPilotSignal & { sourceId: string | null })[]; pagination: { total: number } };
    for (const s of body.data) if (s.sourceId) bySourceId.set(s.sourceId, s);
    if (page * 100 >= body.pagination.total) return bySourceId;
  }
}

async function sync(file: string, apply: boolean): Promise<void> {
  const rows = parseCsv(await readFile(file, 'utf8'));
  const { patches, missing } = planSync(rows, await existingSignals());
  console.log(`rows=${rows.length} toPatch=${patches.length} notImported=${missing.length} apply=${apply}`);
  for (const p of patches) console.log(`  ${p.sourceId}: ${p.changed.join(', ')}${p.reenrich ? ' (re-enrich)' : ''}`);
  if (missing.length) {
    console.error(`not imported (run without --sync first): ${missing.join(', ')}`);
    process.exitCode = 1;
  }
  if (!apply) return;
  let failed = 0;
  for (const p of patches) {
    const res = await api(`/signals/${p.id}`, { method: 'PATCH', body: JSON.stringify(p.body) });
    if (!res.ok) {
      failed++;
      console.error(`${p.sourceId}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      continue;
    }
    if (!p.reenrich) continue;
    // The recommendation was built from the old values; rebuild it from the patched ones.
    const re = await api(`/signals/${p.id}/enrich`, { method: 'POST' });
    if (re.ok) continue;
    failed++;
    console.error(`${p.sourceId}: patched, but re-enrich failed: HTTP ${re.status} ${(await re.text()).slice(0, 200)}`);
  }
  console.log(`patched=${patches.length - failed} failed=${failed}`);
  if (failed) process.exitCode = 1;
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) throw new Error('usage: import-pilot.ts <pilot.csv> [--sync] [--apply]');
  const apply = process.argv.includes('--apply');
  if (process.argv.includes('--sync')) return sync(file, apply);

  const rows = parseCsv(await readFile(file, 'utf8'));
  const existing = new Set((await existingSignals()).keys());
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
