// Outbound pilot signals (#51). Each pilot company is a Signal with source `pilot-YYYY-MM`.
// They are measured outbound, not Lead5 review work: hidden from the default review list,
// never pushed as a Lead5 deal (the pilot creates its deal only on a reply or meeting), and
// never deleted, because their Plays carry the pilot's measurement.

export const PILOT_SOURCE = 'pilot-2027-01';
const PILOT_PREFIX = 'pilot-';

export function isPilotSource(source: string): boolean {
  return source.startsWith(PILOT_PREFIX);
}

export type SignalListFilters = {
  accountId?: string;
  contactId?: string;
  type?: string;
  severity?: string;
  status?: string;
  source?: string;
};

/** The review list's where clause. With no source filter, pilot rows are left out. */
export function buildSignalListWhere(filters: SignalListFilters): Record<string, unknown> {
  const where: Record<string, unknown> = {};
  for (const key of ['accountId', 'contactId', 'type', 'severity', 'status', 'source'] as const) {
    if (filters[key]) where[key] = filters[key];
  }
  if (!filters.source) where.NOT = { source: { startsWith: PILOT_PREFIX } };
  return where;
}

/** Why a signal may not be pushed to HubSpot as a Lead5 deal, or null if it may. */
export function pushRefusal(signal: { source: string; status: string }): string | null {
  if (isPilotSource(signal.source)) {
    return 'Pilot signals are not pushed; the pilot creates its HubSpot deal on a reply or meeting';
  }
  if (signal.status === 'pushed') return 'Signal already pushed to HubSpot';
  if (signal.status === 'archived') return 'Cannot push archived signal';
  return null;
}

/** Why a signal may not be deleted, or null if it may. */
export function deleteRefusal(signal: { source: string }): string | null {
  return isPilotSource(signal.source)
    ? 'Pilot signals cannot be deleted; their Plays carry the pilot measurement'
    : null;
}
