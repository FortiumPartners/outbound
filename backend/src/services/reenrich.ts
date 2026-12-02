/**
 * Re-run enrichment for a signal whose recommendation is stale (issue #40):
 * enriched while PartnerConnect was refusing reads, or before its company name was corrected.
 *
 * Only `ready` and `pending` signals qualify. A pushed signal already has a HubSpot deal built
 * from its recommendation, and an archived one is out of the queue, so both are refused.
 * Dependencies are passed in so this can be tested without a database.
 */
export type ReenrichDb = {
  signal: {
    findUnique(args: { where: { id: string } }): Promise<{ id: string; status: string } | null>;
    update(args: { where: { id: string }; data: { status: string } }): Promise<unknown>;
  };
};

export type ReenrichOutcome =
  | { result: 'not_found' }
  | { result: 'not_allowed'; status: string }
  | { result: 'failed' }
  | { result: 'ok' };

export const REENRICHABLE = new Set(['ready', 'pending']);

export async function reenrichSignal(
  id: string,
  db: ReenrichDb,
  enrich: (id: string) => Promise<void>,
): Promise<ReenrichOutcome> {
  const signal = await db.signal.findUnique({ where: { id } });
  if (!signal) return { result: 'not_found' };
  if (!REENRICHABLE.has(signal.status)) return { result: 'not_allowed', status: signal.status };

  // enrichSignal only processes pending signals, and leaves the signal pending when it fails.
  await db.signal.update({ where: { id }, data: { status: 'pending' } });
  await enrich(id);

  const after = await db.signal.findUnique({ where: { id } });
  return after?.status === 'ready' ? { result: 'ok' } : { result: 'failed' };
}
