import type { FastifyCorsOptions } from '@fastify/cors';

/**
 * CORS for the SPA, which calls the API cross-origin with cookies.
 * @fastify/cors 11 narrowed its default `methods` to GET,HEAD,POST, so the
 * frontend's PATCH/PUT/DELETE preflights would fail without this list.
 */
export const corsOptions: FastifyCorsOptions = {
  origin: true,
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
};
