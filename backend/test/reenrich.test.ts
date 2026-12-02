// Run: npm --prefix backend test
import assert from 'node:assert/strict';
const { reenrichSignal, claimForPush } = await import(process.argv[2] ?? '../src/services/reenrich.ts');

type Row = { id: string; status: string; updatedAt: Date; recommendation?: unknown };
// A fake that honours updateMany's conditional where, as Postgres does.
function fakeDb(rows: Row[]) {
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  let writes = 0;
  return {
    byId,
    writes: () => writes,
    signal: {
      findUnique: async ({ where }: { where: { id: string } }) => (byId.has(where.id) ? { ...byId.get(where.id)! } : null),
      updateMany: async ({ where, data }: { where: Row; data: { status: string; recommendation: unknown } }) => {
        const row = byId.get(where.id);
        if (!row || row.status !== where.status || row.updatedAt.getTime() !== where.updatedAt.getTime()) return { count: 0 };
        Object.assign(row, data, { updatedAt: new Date(row.updatedAt.getTime() + 1) });
        writes++;
        return { count: 1 };
      },
    },
  };
}
const t0 = new Date('2026-12-01T19:14:00Z');

// ready -> new recommendation written, status ready.
{
  const db = fakeDb([{ id: 'a', status: 'ready', updatedAt: t0, recommendation: 'old' }]);
  assert.deepEqual(await reenrichSignal('a', db, async () => 'new'), { result: 'ok' });
  assert.equal(db.byId.get('a')!.recommendation, 'new');
  assert.equal(db.byId.get('a')!.status, 'ready');
}

// A failed enrichment changes nothing: the signal stays ready with its old recommendation.
{
  const db = fakeDb([{ id: 'b', status: 'ready', updatedAt: t0, recommendation: 'old' }]);
  const out = await reenrichSignal('b', db, async () => { throw new Error('partnerconnect down'); });
  assert.deepEqual(out, { result: 'failed', error: 'partnerconnect down' });
  assert.equal(db.byId.get('b')!.status, 'ready');
  assert.equal(db.byId.get('b')!.recommendation, 'old');
  assert.equal(db.writes(), 0);
}

// A push that lands during enrichment wins: status stays pushed, result is conflict.
{
  const db = fakeDb([{ id: 'c', status: 'ready', updatedAt: t0 }]);
  const out = await reenrichSignal('c', db, async () => {
    Object.assign(db.byId.get('c')!, { status: 'pushed', updatedAt: new Date(t0.getTime() + 5) });
    return 'new';
  });
  assert.deepEqual(out, { result: 'conflict' });
  assert.equal(db.byId.get('c')!.status, 'pushed');
}

// Two concurrent re-enrichments: exactly one write lands, the other reports conflict.
{
  const db = fakeDb([{ id: 'd', status: 'ready', updatedAt: t0 }]);
  const results = await Promise.all([
    reenrichSignal('d', db, async () => 'first'),
    reenrichSignal('d', db, async () => 'second'),
  ]);
  assert.deepEqual(results.map((r: { result: string }) => r.result).sort(), ['conflict', 'ok']);
  assert.equal(db.writes(), 1);
}

// The engine reports a failed source in sourceErrors rather than throwing. A degraded result never
// replaces a complete recommendation...
{
  const good = { sourceErrors: [], partners: ['p'] };
  const db = fakeDb([{ id: 'g', status: 'ready', updatedAt: t0, recommendation: good }]);
  const out = await reenrichSignal('g', db, async () => ({ sourceErrors: ['partnerconnect: unavailable (503)'] }));
  assert.deepEqual(out, { result: 'degraded', sourceErrors: ['partnerconnect: unavailable (503)'] });
  assert.equal(db.byId.get('g')!.recommendation, good);
  assert.equal(db.writes(), 0);
}
// ...but does replace one that was already degraded (the 2026-12-01 signals), and a complete result
// clears the errors.
{
  const db = fakeDb([{ id: 'h', status: 'ready', updatedAt: t0, recommendation: { sourceErrors: ['partnerconnect: auth_failed (403)'] } }]);
  assert.deepEqual(await reenrichSignal('h', db, async () => ({ sourceErrors: [] })), { result: 'ok' });
  assert.deepEqual(db.byId.get('h')!.recommendation, { sourceErrors: [] });
}

// A push that has claimed the signal (status pushing) but not finished its HubSpot calls:
// a re-enrich that started before the claim cannot write underneath it.
{
  const db = fakeDb([{ id: 'p', status: 'ready', updatedAt: t0, recommendation: 'old' }]);
  const out = await reenrichSignal('p', db, async () => {
    const snapshot = { ...db.byId.get('p')! };
    assert.equal(await claimForPush(db, snapshot), true);
    return 'new';
  });
  assert.deepEqual(out, { result: 'conflict' });
  assert.equal(db.byId.get('p')!.status, 'pushing');
  assert.equal(db.byId.get('p')!.recommendation, 'old');
}
// A push claim fails if the signal changed since it was read (re-enrich landed, or a double click).
{
  const db = fakeDb([{ id: 'q', status: 'ready', updatedAt: t0 }]);
  const stale = { ...db.byId.get('q')! };
  assert.equal(await claimForPush(db, { ...stale }), true);
  assert.equal(await claimForPush(db, stale), false);
}
// A re-enrich refuses a signal a push has already claimed.
{
  const db = fakeDb([{ id: 'r', status: 'pushing', updatedAt: t0 }]);
  assert.deepEqual(await reenrichSignal('r', db, async () => 'x'), { result: 'not_allowed', status: 'pushing' });
}

// Pushed and archived signals are refused without enriching.
for (const status of ['pushed', 'archived']) {
  const db = fakeDb([{ id: 'e', status, updatedAt: t0 }]);
  let called = false;
  assert.deepEqual(await reenrichSignal('e', db, async () => { called = true; return 'x'; }), { result: 'not_allowed', status });
  assert.equal(called, false);
}

// Unknown id.
assert.deepEqual(await reenrichSignal('zzz', fakeDb([]), async () => 'x'), { result: 'not_found' });

console.log('reenrich: all passed');
