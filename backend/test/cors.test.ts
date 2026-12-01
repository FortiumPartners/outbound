// Run: npm --prefix backend run test:cors
// The SPA sends PATCH and DELETE cross-origin; their preflights must be allowed.
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { corsOptions } from '../src/lib/cors-options.js';

const app = Fastify();
await app.register(cors, corsOptions);
app.patch('/api/v1/signals/:id', async () => ({}));
app.delete('/api/v1/signals/:id', async () => ({}));

for (const method of ['PATCH', 'DELETE', 'PUT']) {
  const res = await app.inject({
    method: 'OPTIONS',
    url: '/api/v1/signals/1',
    headers: { origin: 'https://outbound.example', 'access-control-request-method': method },
  });
  const allowed = String(res.headers['access-control-allow-methods'] ?? '');
  assert.ok(allowed.split(/,\s*/).includes(method), `${method} preflight allowed (got "${allowed}")`);
  assert.equal(res.headers['access-control-allow-credentials'], 'true');
}

await app.close();
console.log('cors: ok');
