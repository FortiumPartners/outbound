// Run: npm --prefix backend test
// #47: a push that dies after createDeal must not create a second deal on retry.
import assert from 'node:assert/strict';

process.env.HUBSPOT_ACCESS_TOKEN = 'test-token';
const { pushSignalToHubSpot } = await import(process.argv[2] ?? '../src/services/hubspot-push.ts');

let dealsCreated = 0;
let failNextAssociation = true;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url.includes('/crm/v3/objects/companies/search')) {
    return json({ total: 1, results: [{ id: 'co-1', properties: { name: 'Acme' } }] });
  }
  if (url.endsWith('/crm/v3/objects/deals') && method === 'POST') {
    dealsCreated++;
    return json({ id: `deal-${dealsCreated}` });
  }
  if (url.includes('/associations/')) {
    if (failNextAssociation) {
      failNextAssociation = false;
      return json({ message: 'boom' }, 500);
    }
    return json({});
  }
  throw new Error(`unexpected request ${method} ${url}`);
}) as typeof fetch;

const signal = {
  id: 'sig-1',
  rawPayload: { companyName: 'Acme', jobTitle: 'CTO' },
  summary: null,
  recommendation: null,
  sourceUrl: null,
  hubspotDealId: null as string | null,
};
// What the route does: persist the deal id the moment it exists.
const onDealCreated = async (dealId: string) => {
  signal.hubspotDealId = dealId;
};

// First push: the deal is created, then the association fails (stands in for a crash).
await assert.rejects(() => pushSignalToHubSpot(signal, { onDealCreated }));
assert.equal(dealsCreated, 1);

// Retry: reuses the recorded deal instead of creating a second one.
const result = await pushSignalToHubSpot(signal, { onDealCreated });
assert.equal(dealsCreated, 1, 'retry created a duplicate deal');
assert.equal(result.dealId, 'deal-1');

console.log('hubspot-push: ok');
