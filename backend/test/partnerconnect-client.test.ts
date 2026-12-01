// Run: npm --prefix backend test   (or: tsx test/partnerconnect-client.test.ts [path-to-client-module])
import assert from 'node:assert/strict';

const modPath = process.argv[2] ?? '../src/services/partnerconnect-client.ts';
const { PartnerConnectClientService } = await import(modPath);

process.env.PC_CLIENT_ID = 'cid';
process.env.PC_CLIENT_SECRET = 'sec ret&';
process.env.PC_AUTH_URL = 'https://identity.example/oidc/token';
process.env.PC_AUDIENCE = 'https://prod.example';
process.env.PC_API_BASE = 'https://prod.example/v3/api';

// 1. Token request is form-encoded with resource=
const calls: Array<{ url: string; init: RequestInit }> = [];
globalThis.fetch = (async (url: string, init: RequestInit) => {
  calls.push({ url, init });
  if (url === process.env.PC_AUTH_URL) {
    return new Response(JSON.stringify({ access_token: 't', token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
  }
  return new Response('[]', { status: 200 });
}) as typeof fetch;

const client = new PartnerConnectClientService();
await client.getClients();

const tokenCall = calls[0];
assert.equal(tokenCall.url, 'https://identity.example/oidc/token', 'token URL');
const headers = tokenCall.init.headers as Record<string, string>;
assert.equal(headers['Content-Type'], 'application/x-www-form-urlencoded', 'content-type');
assert.equal(headers['Authorization'], `Basic ${Buffer.from('cid:sec ret&').toString('base64')}`, 'client_secret_basic header');
const params = new URLSearchParams(tokenCall.init.body as string);
assert.equal(params.get('grant_type'), 'client_credentials');
assert.equal(params.get('resource'), 'https://prod.example');
assert.equal(params.get('client_id'), null, 'client_id not in body');
assert.equal(params.get('client_secret'), null, 'client_secret not in body');
assert.equal(params.get('audience'), null, 'no audience param');
assert.equal(calls[1].url, 'https://prod.example/v3/api/clients', 'API base used');

// 1b. Failure categories carry no raw response text
const failWith = async (impl: typeof fetch) => {
  globalThis.fetch = impl;
  try { await new PartnerConnectClientService().getClients(); } catch (e) { return e as { category?: string; message: string }; }
  throw new Error('expected failure');
};
let err = await failWith((async () => new Response('SECRET-BODY', { status: 403 })) as typeof fetch);
assert.equal(err.category, 'partnerconnect: auth_failed (403)');
err = await failWith((async (url: string) => url === process.env.PC_AUTH_URL
  ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 })
  : new Response('SECRET-BODY', { status: 500 })) as typeof fetch);
assert.equal(err.category, 'partnerconnect: api_error (500)');
err = await failWith((async () => { throw new TypeError('fetch failed secret-host'); }) as typeof fetch);
assert.equal(err.category, 'partnerconnect: network_error');

// 1c. A failed per-client /engagements fetch is not swallowed into an empty list
globalThis.fetch = (async (url: string) => {
  if (url === process.env.PC_AUTH_URL) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 });
  if (url.endsWith('/clients')) return new Response(JSON.stringify([{ uid: 'c1', displayName: 'Acme Health', domain: 'acme.com' }]), { status: 200 });
  return new Response('denied', { status: 403 });
}) as typeof fetch;
await assert.rejects(
  new PartnerConnectClientService().findPastWorkByIndustry(['health']),
  (e: { category?: string }) => e.category === 'partnerconnect: auth_failed (403)',
  'engagement failure must propagate',
);

// 2. Missing PC_AUTH_URL fails at construction
for (const key of ['PC_AUTH_URL', 'PC_AUDIENCE', 'PC_API_BASE']) {
  const saved = process.env[key];
  delete process.env[key];
  assert.throws(() => new PartnerConnectClientService(), new RegExp(key), `${key} unset must throw`);
  process.env[key] = saved;
}

console.log('check-pc-token: all assertions passed');
