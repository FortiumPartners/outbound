// #51: a HubSpot contact is matched by email when the caller has one. Two people with the
// same name are different people; only a caller with no email falls back to name. A failed
// search must not fall through to creating a duplicate.
import assert from 'node:assert/strict';

const { HubSpotClient } = await import(process.argv[2] ?? '../src/services/hubspot-client.ts');

type Contact = { id: string; firstname: string; lastname: string; email?: string };
let store: Contact[] = [];
let failSearch = false;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  if (url.endsWith('/crm/v3/objects/contacts/search')) {
    if (failSearch) return json({ message: 'rate limited' }, 429);
    const filters: { propertyName: string; value: string }[] = body.filterGroups[0].filters;
    const hits = store.filter(c => filters.every(f => {
      const v = (c as Record<string, string | undefined>)[f.propertyName];
      return f.propertyName === 'email' ? v?.toLowerCase() === f.value.toLowerCase() : v === f.value;
    }));
    return json({ total: hits.length, results: hits.map(c => ({ id: c.id })) });
  }
  if (url.endsWith('/crm/v3/objects/contacts') && init?.method === 'POST') {
    const id = `c-${store.length + 1}`;
    store.push({ id, ...body.properties });
    return json({ id });
  }
  throw new Error(`unexpected HubSpot call ${init?.method ?? 'GET'} ${url}`);
}) as typeof fetch;

const client = new HubSpotClient('test-token');

// 1. Same name, different email: a NEW contact, never the existing one.
store = [{ id: 'c-jsmith-other', firstname: 'John', lastname: 'Smith', email: 'john.smith@othercorp.com' }];
const a = await client.findOrCreateContact('John', 'Smith', { email: 'jsmith@aceable.com', jobtitle: 'CTO' });
assert.equal(a.created, true, 'same-name contact with a different email must not be reused');
assert.notEqual(a.id, 'c-jsmith-other');
assert.equal(store.find(c => c.id === a.id)?.email, 'jsmith@aceable.com');

// 2. Same email (any case): reused, even if the stored name differs.
store = [{ id: 'c-jane', firstname: 'Janet', lastname: 'Doe', email: 'jane@aceable.com' }];
const b = await client.findOrCreateContact('Jane', 'Doe', { email: 'Jane@Aceable.com' });
assert.deepEqual(b, { id: 'c-jane', created: false });

// 3. No email: name match still works (Lead5 contacts have names only).
store = [{ id: 'c-lead5', firstname: 'Pat', lastname: 'Lee' }];
const c = await client.findOrCreateContact('Pat', 'Lee', { jobtitle: 'CFO' });
assert.deepEqual(c, { id: 'c-lead5', created: false });

// 4. A failed search throws; it never creates a duplicate.
store = [{ id: 'c-x', firstname: 'Ann', lastname: 'Ray', email: 'ann@x.com' }];
failSearch = true;
await assert.rejects(client.findOrCreateContact('Ann', 'Ray', { email: 'ann@x.com' }), /search/i);
assert.equal(store.length, 1, 'no contact created after a failed search');
failSearch = false;

console.log('hubspot-contact-match: all passed');
