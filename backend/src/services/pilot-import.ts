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
      tags: {
        arm,
        trigger: isTrigger ? 'acquisition' : 'none',
        ownership: peFirm ? 'pe-backed' : 'unknown',
        seat,
        industry: row.industry_naics,
      },
    },
  };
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
