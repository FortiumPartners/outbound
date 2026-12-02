// Run: npm --prefix backend test
import assert from 'node:assert/strict';
const { reenrichSignal } = await import(process.argv[2] ?? '../src/services/reenrich.ts');

type Row = { id: string; status: string };
function fakeDb(rows: Row[]) {
  const byId = new Map(rows.map((r) => [r.id, { ...r }]));
  const updates: Array<{ id: string; status: string }> = [];
  return {
    updates,
    byId,
    signal: {
      findUnique: async ({ where }: { where: { id: string } }) => (byId.has(where.id) ? { ...byId.get(where.id)! } : null),
      update: async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
        updates.push({ id: where.id, status: data.status });
        byId.get(where.id)!.status = data.status;
      },
    },
  };
}

// A ready signal is reset to pending, enriched, and reported ok when enrichment marks it ready.
{
  const db = fakeDb([{ id: 'a', status: 'ready' }]);
  const enriched: string[] = [];
  const out = await reenrichSignal('a', db, async (id: string) => {
    assert.equal(db.byId.get(id)!.status, 'pending', 'enrich must see the signal as pending');
    enriched.push(id);
    db.byId.get(id)!.status = 'ready';
  });
  assert.deepEqual(out, { result: 'ok' });
  assert.deepEqual(enriched, ['a']);
}

// Enrichment that leaves the signal pending (it swallows its own errors) is reported as failed.
{
  const db = fakeDb([{ id: 'b', status: 'ready' }]);
  assert.deepEqual(await reenrichSignal('b', db, async () => {}), { result: 'failed' });
}

// Pushed and archived signals are refused untouched.
for (const status of ['pushed', 'archived']) {
  const db = fakeDb([{ id: 'c', status }]);
  let called = false;
  const out = await reenrichSignal('c', db, async () => { called = true; });
  assert.deepEqual(out, { result: 'not_allowed', status });
  assert.equal(called, false);
  assert.equal(db.updates.length, 0);
}

// Unknown id.
assert.deepEqual(await reenrichSignal('zzz', fakeDb([]), async () => {}), { result: 'not_found' });

console.log('reenrich: all passed');
