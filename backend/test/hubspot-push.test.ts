// Run: npm --prefix backend test
// #47: a retried push must not create a second deal or a second note.
import assert from 'node:assert/strict';

process.env.HUBSPOT_ACCESS_TOKEN = 'test-token';
const { pushSignalToHubSpot } = await import(process.argv[2] ?? '../src/services/hubspot-push.ts');

// A fake HubSpot that keeps deals and the notes on them.
const deals = new Map<string, string[]>(); // deal id -> note bodies
let failAssociations = 0; // how many association calls to fail next
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const notes = new Map<string, string>();

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  let m: RegExpMatchArray | null;
  if (url.includes('/crm/v3/objects/companies/search')) {
    return json({ total: 1, results: [{ id: 'co-1', properties: { name: 'Acme' } }] });
  }
  if (url.endsWith('/crm/v3/objects/deals') && method === 'POST') {
    const id = `deal-${deals.size + 1}`;
    deals.set(id, []);
    return json({ id });
  }
  if ((m = url.match(/\/crm\/v3\/objects\/deals\/([^/?]+)$/)) && method === 'GET') {
    return deals.has(m[1]) ? json({ id: m[1], properties: {} }) : json({ message: 'not found' }, 404);
  }
  if ((m = url.match(/\/crm\/v4\/objects\/deals\/([^/?]+)\/associations\/notes/))) {
    return json({ results: [...notes.entries()].filter(([, d]) => d === m![1]).map(([id]) => ({ toObjectId: id })) });
  }
  if (url.endsWith('/crm/v3/objects/notes/batch/read')) {
    return json({
      results: body.inputs.map((i: { id: string }) => {
        const [dealId, n] = i.id.split('#');
        return { properties: { hs_note_body: deals.get(dealId)![Number(n)] } };
      }),
    });
  }
  if (url.endsWith('/crm/v3/objects/notes') && method === 'POST') {
    return json({ id: `pending:${body.properties.hs_note_body}` });
  }
  if ((m = url.match(/\/crm\/v4\/objects\/notes\/pending:(.*)\/associations\/deals\/([^/]+)$/s))) {
    const list = deals.get(m[2])!;
    list.push(m[1]);
    notes.set(`${m[2]}#${list.length - 1}`, m[2]);
    return json({});
  }
  if (url.includes('/associations/')) {
    if (failAssociations > 0) {
      failAssociations--;
      return json({ message: 'boom' }, 500);
    }
    return json({});
  }
  throw new Error(`unexpected request ${method} ${url}`);
}) as typeof fetch;

function newSignal(id: string) {
  return {
    id,
    rawPayload: { companyName: 'Acme', jobTitle: 'CTO' },
    summary: null,
    recommendation: { summary: 'Lead with the interim CTO bench.' } as unknown,
    sourceUrl: null,
    hubspotDealId: null as string | null,
  };
}
// What the route does: persist the deal id the moment it exists.
const recorder = (s: { hubspotDealId: string | null }) => ({
  onDealCreated: async (dealId: string) => {
    s.hubspotDealId = dealId;
  },
});

// 1. Push dies after the deal exists; the retry reuses it.
{
  deals.clear(); notes.clear();
  const s = newSignal('sig-1');
  failAssociations = 1;
  await assert.rejects(() => pushSignalToHubSpot(s, recorder(s)));
  assert.equal(deals.size, 1);
  const result = await pushSignalToHubSpot(s, recorder(s));
  assert.equal(deals.size, 1, 'retry created a duplicate deal');
  assert.equal(result.dealId, 'deal-1');
}

// 2. Push completes in HubSpot but the final DB update fails; the retry adds no second note.
{
  deals.clear(); notes.clear();
  const s = newSignal('sig-2');
  await pushSignalToHubSpot(s, recorder(s));
  await pushSignalToHubSpot(s, recorder(s));
  assert.equal(deals.size, 1, 'retry created a duplicate deal');
  assert.equal(deals.get('deal-1')!.length, 1, 'retry added a duplicate note');
}

// 3. Persisting the deal id fails; the error carries the id so the route can record it.
{
  deals.clear(); notes.clear();
  const s = newSignal('sig-3');
  const err = await pushSignalToHubSpot(s, { onDealCreated: async () => { throw new Error('db down'); } })
    .then(() => null, (e: unknown) => e);
  assert.ok(err, 'push should fail');
  assert.equal((err as { dealId?: string }).dealId, 'deal-1', 'failed push lost the deal id');
}

// 4. The recorded deal was deleted in HubSpot; the retry makes a fresh one instead of failing forever.
{
  deals.clear(); notes.clear();
  const s = newSignal('sig-4');
  s.hubspotDealId = 'deal-gone';
  const result = await pushSignalToHubSpot(s, recorder(s));
  assert.equal(result.dealId, 'deal-1');
  assert.equal(s.hubspotDealId, 'deal-1');
}

// 5. The route's recording (pushAndRecord): the deal id is saved as soon as it exists, and kept on push_failed.
{
  const { pushAndRecord } = await import(process.argv[2] ?? '../src/services/hubspot-push.ts');
  type Row = Record<string, unknown>;
  const fakeDb = (fail: (data: Row) => boolean = () => false) => {
    const row: Row = {};
    return {
      row,
      signal: {
        update: async ({ data }: { where: { id: string }; data: Row }) => {
          if (fail(data)) throw new Error('db down');
          Object.assign(row, data);
          return row;
        },
      },
    };
  };

  // A push that fails after the deal exists: the row ends push_failed WITH the deal id.
  deals.clear(); notes.clear();
  const db = fakeDb();
  failAssociations = 1;
  const out = await pushAndRecord(db, newSignal('sig-5'));
  assert.equal(out.ok, false);
  assert.equal(db.row.status, 'push_failed');
  assert.equal(db.row.hubspotDealId, 'deal-1', 'push_failed lost the deal id');

  // The early save itself fails: the catch still records the deal id.
  deals.clear(); notes.clear();
  const db2 = fakeDb((data) => data.status === undefined);
  const out2 = await pushAndRecord(db2, newSignal('sig-6'));
  assert.equal(out2.ok, false);
  assert.equal(db2.row.status, 'push_failed');
  assert.equal(db2.row.hubspotDealId, 'deal-1', 'a failed early save lost the deal id');

  // A clean push: pushed, with the deal id.
  deals.clear(); notes.clear();
  const db3 = fakeDb();
  const out3 = await pushAndRecord(db3, newSignal('sig-7'));
  assert.equal(out3.ok, true);
  assert.equal(db3.row.status, 'pushed');
  assert.equal(db3.row.hubspotDealId, 'deal-1');
}

console.log('hubspot-push: all passed');
