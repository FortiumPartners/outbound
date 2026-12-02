/**
 * Re-run enrichment for a signal whose recommendation is stale (issue #40):
 * enriched while PartnerConnect was refusing reads, or before its company name was corrected.
 *
 * Only `ready` and `pending` signals qualify. A pushed signal already has a HubSpot deal built
 * from its recommendation, and an archived one is out of the queue, so both are refused.
 *
 * The signal's status is never changed before the new recommendation exists. The write is
 * conditional on the row being exactly as it was read (same status and updatedAt), so a push,
 * an archive or a second re-enrich that lands meanwhile wins, and this call reports a conflict
 * instead of overwriting it. A failed enrichment changes nothing.
 * Dependencies are passed in so this can be tested without a database.
 */
export type ReenrichSignal = { id: string; status: string; updatedAt: Date; recommendation?: unknown };

/** The recommendation engine records a failed source in `sourceErrors` instead of throwing. */
export function sourceErrorsOf(recommendation: unknown): string[] {
  const errors = (recommendation as { sourceErrors?: unknown } | null | undefined)?.sourceErrors;
  return Array.isArray(errors) ? errors.filter((e): e is string => typeof e === 'string') : [];
}

export type ReenrichDb<S extends ReenrichSignal, R> = {
  signal: {
    findUnique(args: { where: { id: string } }): Promise<S | null>;
    updateMany(args: {
      where: { id: string; status: string; updatedAt: Date };
      data: { status: 'ready'; recommendation: R };
    }): Promise<{ count: number }>;
  };
};

export type ReenrichOutcome =
  | { result: 'not_found' }
  | { result: 'not_allowed'; status: string }
  | { result: 'failed'; error: string }
  | { result: 'degraded'; sourceErrors: string[] }
  | { result: 'conflict' }
  | { result: 'ok' };

export const REENRICHABLE = new Set(['ready', 'pending']);

/**
 * Claim a signal for a HubSpot push by moving it to `pushing`, conditional on the row being as
 * it was read. A push builds its deal from the recommendation it read, so the claim has to land
 * before that external work: a re-enrich then sees `pushing` and its conditional write fails, and
 * a second push (double click) fails the claim. Returns false if the row changed.
 */
export async function claimForPush(
  db: { signal: { updateMany(args: { where: { id: string; status: string; updatedAt: Date }; data: { status: 'pushing' } }): Promise<{ count: number }> } },
  signal: ReenrichSignal,
): Promise<boolean> {
  const { count } = await db.signal.updateMany({
    where: { id: signal.id, status: signal.status, updatedAt: signal.updatedAt },
    data: { status: 'pushing' },
  });
  return count === 1;
}

export async function reenrichSignal<S extends ReenrichSignal, R>(
  id: string,
  db: ReenrichDb<S, R>,
  build: (signal: S) => Promise<R>,
): Promise<ReenrichOutcome> {
  const signal = await db.signal.findUnique({ where: { id } });
  if (!signal) return { result: 'not_found' };
  if (!REENRICHABLE.has(signal.status)) return { result: 'not_allowed', status: signal.status };

  let recommendation: R;
  try {
    recommendation = await build(signal);
  } catch (error) {
    return { result: 'failed', error: error instanceof Error ? error.message : String(error) };
  }

  // Never replace a complete recommendation with one missing a source (PartnerConnect down again).
  const newErrors = sourceErrorsOf(recommendation);
  if (newErrors.length > 0 && sourceErrorsOf(signal.recommendation).length === 0 && signal.recommendation != null) {
    return { result: 'degraded', sourceErrors: newErrors };
  }

  const { count } = await db.signal.updateMany({
    where: { id, status: signal.status, updatedAt: signal.updatedAt },
    data: { status: 'ready', recommendation },
  });
  return count === 1 ? { result: 'ok' } : { result: 'conflict' };
}
