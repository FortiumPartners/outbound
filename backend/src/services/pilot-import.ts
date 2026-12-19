// Pilot list import (#51). Turns CPO's pilot CSV into POST /signals bodies.
// Trigger rows are `acquisition` signals; control rows are `other` and carry no trigger in
// anything a draft would read (summary, tags), so the control arm stays a control.
import { PILOT_SOURCE } from './pilot.js';

export type PilotRow = Record<string, string>;

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF. First record is the header. */
const REQUIRED_COLUMNS = [
  'arm', 'row', 'company', 'domain', 'pe_firm', 'close_date', 'deal_type', 'source_url',
  'industry_naics', 'size', 'hq_country', 'seat_implied', 'hubspot_check', 'notes',
];

export function parseCsv(text: string): PilotRow[] {
  if (text.startsWith('﻿')) text = text.slice(1);
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  let closed = false; // the field's closing quote was read; only a delimiter may follow
  let fieldStarted = false;
  const stray = () => new Error(`pilot CSV has a stray quote in record ${records.length + 1}`);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else field += ch;
    } else if (ch === ',') { record.push(field); field = ''; closed = false; fieldStarted = false; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      record.push(field); field = ''; closed = false; fieldStarted = false;
      records.push(record); record = [];
    } else if (closed) throw stray();
    else if (ch === '"') {
      // A quote opens a field only at its start; mid-field it would swallow the rest of the file.
      if (fieldStarted) throw stray();
      quoted = true;
      fieldStarted = true;
    } else { field += ch; fieldStarted = true; }
  }
  if (quoted) throw new Error(`pilot CSV has an unclosed quote in record ${records.length + 1}`);
  if (field !== '' || record.length) { record.push(field); records.push(record); }
  const [header, ...rows] = records.filter(r => !(r.length === 1 && r[0] === ''));
  const missing = REQUIRED_COLUMNS.filter(c => !header?.includes(c));
  if (missing.length) throw new Error(`pilot CSV is missing column(s): ${missing.join(', ')}`);
  // A ragged row (an unquoted comma, a stray quote that merged rows) shifts every later field.
  rows.forEach((r, i) => {
    if (r.length !== header.length) {
      throw new Error(`pilot CSV record ${i + 2} has ${r.length} fields, header has ${header.length}`);
    }
  });
  return rows.map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i;

function httpUrl(value: string): string | undefined {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:' ? value : undefined;
  } catch {
    return undefined;
  }
}

export type PilotSignal = {
  type: 'acquisition' | 'other';
  source: string;
  sourceId: string;
  sourceUrl?: string;
  summary: string;
  rawPayload: Record<string, unknown> & { tags: Record<string, string> };
};

export function pilotRowToSignal(row: PilotRow): PilotSignal {
  const arm = row.arm;
  if (arm !== 'trigger' && arm !== 'control') throw new Error(`pilot row ${row.row}: unknown arm "${arm}"`);
  if (!/^\d+$/.test(row.row ?? '')) throw new Error(`pilot ${arm} row has no row number: "${row.row}"`);
  const company = row.company.trim();
  const peFirm = row.pe_firm.trim();
  const domain = DOMAIN_RE.test(row.domain.trim()) ? row.domain.trim().toLowerCase() : null;
  const seat = row.seat_implied.split(':')[0].trim();
  const isTrigger = arm === 'trigger';

  return {
    type: isTrigger ? 'acquisition' : 'other',
    source: PILOT_SOURCE,
    sourceId: `${arm}:${row.row}`,
    // Enrichment reads sourceUrl into its context. A control row's URL is the old PE deal
    // release, so it is kept as audit evidence under a key enrichment does not read.
    sourceUrl: isTrigger ? httpUrl(row.source_url.trim()) : undefined,
    summary: isTrigger
      ? `${company}: ${row.deal_type || 'PE deal'} by ${peFirm} (${row.close_date})`
      : `${company}: pilot control arm`,
    rawPayload: {
      companyName: company,
      company,
      // Enrichment reads jobTitle as the role it matches partners against, so it is only the seat.
      // The deal goes in `trigger`, which enrichment passes to the opener; control rows have none.
      jobTitle: seat,
      ...(isTrigger && { trigger: `${row.deal_type || 'PE deal'} by ${peFirm} (${row.close_date})` }),
      domain,
      peFirm,
      // Optional column (CPO adds it for the operating-partner match); null when absent or invalid.
      peFirmDomain: DOMAIN_RE.test(row.pe_firm_domain?.trim() ?? '') ? row.pe_firm_domain.trim().toLowerCase() : null,
      evidenceUrl: httpUrl(row.source_url.trim()) ?? null,
      closeDate: row.close_date,
      dealType: row.deal_type,
      industryNaics: row.industry_naics,
      size: row.size,
      hqCountry: row.hq_country,
      seatImplied: row.seat_implied,
      hubspotCheck: row.hubspot_check,
      notes: row.notes,
      arm,
      row: Number(row.row),
      // Values from CPO's config/taxonomy.json: seat is the function, title the role within it.
      tags: {
        arm,
        trigger: isTrigger ? 'acquisition' : 'none',
        ownership: peFirm ? 'pe_backed' : 'unknown',
        seat: 'technology',
        mode: 'interim',
        title: seat,
        industry: row.industry_naics,
      },
    },
  };
}

export type StoredPilotSignal = { id: string; summary: string | null; sourceUrl: string | null; rawPayload: unknown };
export type PilotPatch = {
  id: string;
  sourceId: string;
  changed: string[];
  /** A changed field feeds buildOpportunityContext, so the stored recommendation is stale. */
  reenrich: boolean;
  body: { summary: string; rawPayload: PilotSignal['rawPayload']; sourceUrl?: string };
  /** On a re-enrich patch: the stored values, put back if the re-enrich fails so the next sync retries. */
  revert?: { summary?: string; rawPayload: unknown };
};

type Call = (path: string, init: { method: string; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * PATCH each signal, then re-enrich it when an enrichment input changed. A failed re-enrich restores
 * the old inputs: the recommendation was built from them, and the restored diff makes the next sync
 * try again rather than see nothing to do.
 */
export async function applySync(patches: PilotPatch[], call: Call, log: (m: string) => void = console.error): Promise<{ patched: number; failed: number }> {
  let failed = 0;
  for (const p of patches) {
    const res = await call(`/signals/${p.id}`, { method: 'PATCH', body: JSON.stringify(p.body) });
    if (!res.ok) {
      failed++;
      log(`${p.sourceId}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      continue;
    }
    if (!p.reenrich) continue;
    const re = await call(`/signals/${p.id}/enrich`, { method: 'POST', body: '{}' });
    if (re.ok) continue;
    failed++;
    log(`${p.sourceId}: re-enrich failed: HTTP ${re.status} ${(await re.text()).slice(0, 200)}`);
    const back = await call(`/signals/${p.id}`, { method: 'PATCH', body: JSON.stringify(p.revert) });
    log(back.ok ? `${p.sourceId}: old values restored; rerun --sync to retry`
      : `${p.sourceId}: restore failed (HTTP ${back.status}); the recommendation is stale, re-enrich it by hand`);
  }
  return { patched: patches.length - failed, failed };
}

// What signal-enrichment.ts buildOpportunityContext reads from a pilot signal.
const ENRICHMENT_INPUTS = new Set(['companyName', 'company', 'jobTitle', 'trigger', 'summary', 'sourceUrl']);

/** JSON with object keys sorted, so stored key order never reads as a change. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, (v as Record<string, unknown>)[k]]))
      : v);
}

/**
 * PATCHes that bring imported pilot signals in line with the CSV. The import is create-only, so
 * this is how a corrected domain or a new column reaches prod. Rows not yet imported are listed
 * in `missing` and never created here.
 */
export function planSync(rows: PilotRow[], stored: Map<string, StoredPilotSignal>): { patches: PilotPatch[]; missing: string[] } {
  const patches: PilotPatch[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const want = pilotRowToSignal(row);
    if (seen.has(want.sourceId)) throw new Error(`duplicate pilot row ${want.sourceId} in the file`);
    seen.add(want.sourceId);
    const have = stored.get(want.sourceId);
    if (!have) { missing.push(want.sourceId); continue; }
    const haveRaw = (have.rawPayload ?? {}) as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(want.rawPayload), ...Object.keys(haveRaw)])].sort();
    const changed = keys.filter(k => canonical(want.rawPayload[k] ?? null) !== canonical(haveRaw[k] ?? null));
    if (want.summary !== have.summary) changed.push('summary');
    // PATCH can set a sourceUrl but not clear one, so only a new or different URL is a change.
    if (want.sourceUrl && want.sourceUrl !== have.sourceUrl) changed.push('sourceUrl');
    if (!changed.length) continue;
    // On a trigger row evidenceUrl is the signal's sourceUrl, which enrichment reads. PATCH can't take a
    // sourceUrl back, so after a failed re-enrich evidenceUrl is the only diff left to retry from.
    const reenrich = changed.some(k => ENRICHMENT_INPUTS.has(k) || (k === 'evidenceUrl' && !!want.sourceUrl));
    patches.push({
      id: have.id,
      sourceId: want.sourceId,
      changed,
      reenrich,
      body: { summary: want.summary, rawPayload: want.rawPayload, ...(want.sourceUrl && { sourceUrl: want.sourceUrl }) },
      ...(reenrich && { revert: { ...(have.summary != null && { summary: have.summary }), rawPayload: have.rawPayload } }),
    });
  }
  return { patches, missing };
}

/** Signals to create, skipping sourceIds already imported. A repeated sourceId in the file is an error. */
export function planImport(rows: PilotRow[], existing: Set<string>): { toCreate: PilotSignal[]; skipped: string[] } {
  const seen = new Set<string>();
  const toCreate: PilotSignal[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    const signal = pilotRowToSignal(row);
    if (seen.has(signal.sourceId)) throw new Error(`duplicate pilot row ${signal.sourceId} in the file`);
    seen.add(signal.sourceId);
    if (existing.has(signal.sourceId)) skipped.push(signal.sourceId);
    else toCreate.push(signal);
  }
  return { toCreate, skipped };
}
