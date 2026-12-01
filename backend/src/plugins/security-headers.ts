import { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import helmet from '@fastify/helmet';

/**
 * Security headers for the API (issue #18).
 *
 * - HSTS: max-age=31536000; includeSubDomains
 * - X-Frame-Options: DENY
 * - X-Content-Type-Options: nosniff
 * - CSP with frame-ancestors 'none'. The API serves JSON, so everything else is 'none'.
 *
 * The swagger UI under /docs needs its own scripts and styles. It sets its own
 * CSP via `staticCSP` in index.ts; that route-level header replaces this one.
 */
async function securityHeadersPlugin(fastify: FastifyInstance): Promise<void> {
  await fastify.register(helmet, {
    global: true,
    strictTransportSecurity: {
      maxAge: 31536000,
      includeSubDomains: true,
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
  });
}

export default fp(securityHeadersPlugin, {
  name: 'security-headers-plugin',
  fastify: '5.x',
});

/** Rewrites swagger-ui's own CSP so /docs cannot be framed either. */
export function transformDocsCsp(csp: string): string {
  return csp.replace(/frame-ancestors [^;]+/, "frame-ancestors 'none'");
}
