import assert from 'node:assert/strict';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import securityHeadersPlugin, { transformDocsCsp } from '../src/plugins/security-headers.js';

const app = Fastify();
await app.register(securityHeadersPlugin);
await app.register(swagger, { openapi: { info: { title: 't', version: '0' } } });
await app.register(swaggerUi, {
  routePrefix: '/docs',
  staticCSP: true,
  transformStaticCSP: transformDocsCsp,
});
app.get('/health', async () => ({ status: 'healthy' }));
await app.ready();

function checkCommon(headers: Record<string, unknown>, label: string) {
  assert.equal(
    headers['strict-transport-security'],
    'max-age=31536000; includeSubDomains',
    `${label}: HSTS`
  );
  assert.equal(headers['x-frame-options'], 'DENY', `${label}: X-Frame-Options`);
  assert.equal(headers['x-content-type-options'], 'nosniff', `${label}: nosniff`);
  assert.match(String(headers['content-security-policy']), /frame-ancestors 'none'/, `${label}: CSP`);
}

const health = await app.inject({ method: 'GET', url: '/health' });
assert.equal(health.statusCode, 200);
checkCommon(health.headers, '/health');
assert.match(String(health.headers['content-security-policy']), /default-src 'none'/);

const notFound = await app.inject({ method: 'GET', url: '/nope' });
assert.equal(notFound.statusCode, 404);
checkCommon(notFound.headers, '404');

// swagger UI still serves, with its own CSP that still forbids framing
const docs = await app.inject({ method: 'GET', url: '/docs/' });
assert.equal(docs.statusCode, 200);
checkCommon(docs.headers, '/docs');
assert.match(String(docs.headers['content-security-policy']), /script-src 'self'/);

const json = await app.inject({ method: 'GET', url: '/docs/json' });
assert.equal(json.statusCode, 200);

await app.close();
console.log('security-headers: ok');
