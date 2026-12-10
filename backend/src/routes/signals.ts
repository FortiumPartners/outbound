import { FastifyPluginAsync } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { errorResponseSchema, idParamSchema, paginationSchema } from '../schemas/common.js';
import {
  createSignalSchema,
  updateSignalSchema,
  signalResponseSchema,
  signalStatusEnum,
  archiveReasonEnum,
  CreateSignal,
  UpdateSignal,
} from '../schemas/signals.js';
import { pushSignalToHubSpot, PushError } from '../services/hubspot-push.js';
import { enrichSignal, buildRecommendationJson } from '../services/enrichment-worker.js';
import { reenrichSignal, claimForPush } from '../services/reenrich.js';

const PUSH_CLAIM_TTL_MS = 10 * 60 * 1000;
import { buildSignalDigest } from '../services/signal-digest.js';
import { z } from 'zod';

export const signalRoutes: FastifyPluginAsync = async (fastify) => {
  // List signals
  fastify.get('/', {
    schema: {
      querystring: paginationSchema.extend({
        accountId: z.guid().optional(),
        contactId: z.guid().optional(),
        type: z.string().optional(),
        severity: z.string().optional(),
        status: signalStatusEnum.optional(),
        source: z.string().optional(),
      }),
      response: {
        200: z.object({
          data: z.array(signalResponseSchema),
          pagination: z.object({
            page: z.number(),
            limit: z.number(),
            total: z.number(),
          }),
        }),
      },
    },
  }, async (request) => {
    const { page, limit, accountId, contactId, type, severity, status, source } = request.query as {
      page: number;
      limit: number;
      accountId?: string;
      contactId?: string;
      type?: string;
      severity?: string;
      status?: string;
      source?: string;
    };
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};
    if (accountId) where.accountId = accountId;
    if (contactId) where.contactId = contactId;
    if (type) where.type = type;
    if (severity) where.severity = severity;
    if (status) where.status = status;
    if (source) where.source = source;

    const [signals, total] = await Promise.all([
      prisma.signal.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.signal.count({ where }),
    ]);

    return {
      data: signals.map(s => ({
        ...s,
        processedAt: s.processedAt?.toISOString() ?? null,
        // Staged workflow fields
        status: s.status,
        recommendation: s.recommendation,
        // HubSpot sync tracking
        hubspotDealId: s.hubspotDealId,
        hubspotCompanyIds: s.hubspotCompanyIds as string[] | null,
        hubspotContactIds: s.hubspotContactIds as string[] | null,
        pushedAt: s.pushedAt?.toISOString() ?? null,
        pushError: s.pushError,
        // Archive tracking
        archivedAt: s.archivedAt?.toISOString() ?? null,
        archiveReason: s.archiveReason,
        createdAt: s.createdAt.toISOString(),
        updatedAt: s.updatedAt.toISOString(),
      })),
      pagination: { page, limit, total },
    };
  });

  // Digest of new Lead5 signals (same auth as the other signal routes)
  fastify.get('/digest', {
    schema: {
      querystring: z.object({
        since: z.string().datetime({ offset: true }).optional(),
      }),
    },
  }, async (request) => {
    const { since } = request.query as { since?: string };
    const sinceDate = since ? new Date(since) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    return buildSignalDigest(prisma, sinceDate);
  });

  // Get signal by ID
  fastify.get('/:id', {
    schema: {
      params: idParamSchema,
      response: {
        200: signalResponseSchema,
        404: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };

    const signal = await prisma.signal.findUnique({ where: { id } });

    if (!signal) {
      return reply.status(404).send({ error: 'Not Found', message: 'Signal not found', statusCode: 404 });
    }

    return {
      ...signal,
      processedAt: signal.processedAt?.toISOString() ?? null,
      // Staged workflow fields
      status: signal.status,
      recommendation: signal.recommendation,
      // HubSpot sync tracking
      hubspotDealId: signal.hubspotDealId,
      hubspotCompanyIds: signal.hubspotCompanyIds as string[] | null,
      hubspotContactIds: signal.hubspotContactIds as string[] | null,
      pushedAt: signal.pushedAt?.toISOString() ?? null,
      pushError: signal.pushError,
      // Archive tracking
      archivedAt: signal.archivedAt?.toISOString() ?? null,
      archiveReason: signal.archiveReason,
      createdAt: signal.createdAt.toISOString(),
      updatedAt: signal.updatedAt.toISOString(),
    };
  });

  // Create signal (manual ingestion)
  fastify.post('/', {
    schema: {
      body: createSignalSchema,
      response: {
        201: signalResponseSchema,
      },
    },
  }, async (request, reply) => {
    const data = request.body as CreateSignal;

    const signal = await prisma.signal.create({
      data: {
        ...data,
        account: data.accountId ? { connect: { id: data.accountId } } : undefined,
        contact: data.contactId ? { connect: { id: data.contactId } } : undefined,
        accountId: undefined,
        contactId: undefined,
      } as Parameters<typeof prisma.signal.create>[0]['data'],
    });

    // Trigger async enrichment (don't await - return immediately)
    enrichSignal(signal.id).catch((err) => {
      console.error('[signals] Background enrichment failed:', err);
    });

    return reply.status(201).send({
      ...signal,
      processedAt: signal.processedAt?.toISOString() ?? null,
      // Staged workflow fields
      status: signal.status,
      recommendation: signal.recommendation,
      // HubSpot sync tracking
      hubspotDealId: signal.hubspotDealId,
      hubspotCompanyIds: signal.hubspotCompanyIds as string[] | null,
      hubspotContactIds: signal.hubspotContactIds as string[] | null,
      pushedAt: signal.pushedAt?.toISOString() ?? null,
      pushError: signal.pushError,
      // Archive tracking
      archivedAt: signal.archivedAt?.toISOString() ?? null,
      archiveReason: signal.archiveReason,
      createdAt: signal.createdAt.toISOString(),
      updatedAt: signal.updatedAt.toISOString(),
    });
  });

  // Update signal
  fastify.patch('/:id', {
    schema: {
      params: idParamSchema,
      body: updateSignalSchema,
      response: {
        200: signalResponseSchema,
        404: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const data = request.body as UpdateSignal;

    try {
      const signal = await prisma.signal.update({
        where: { id },
        data: {
          ...data,
          account: data.accountId ? { connect: { id: data.accountId } } : undefined,
          contact: data.contactId ? { connect: { id: data.contactId } } : undefined,
          accountId: undefined,
          contactId: undefined,
        } as Parameters<typeof prisma.signal.update>[0]['data'],
      });

      return {
        ...signal,
        processedAt: signal.processedAt?.toISOString() ?? null,
        // Staged workflow fields
        status: signal.status,
        recommendation: signal.recommendation,
        // HubSpot sync tracking
        hubspotDealId: signal.hubspotDealId,
        hubspotCompanyIds: signal.hubspotCompanyIds as string[] | null,
        hubspotContactIds: signal.hubspotContactIds as string[] | null,
        pushedAt: signal.pushedAt?.toISOString() ?? null,
        pushError: signal.pushError,
        // Archive tracking
        archivedAt: signal.archivedAt?.toISOString() ?? null,
        archiveReason: signal.archiveReason,
        createdAt: signal.createdAt.toISOString(),
        updatedAt: signal.updatedAt.toISOString(),
      };
    } catch {
      return reply.status(404).send({ error: 'Not Found', message: 'Signal not found', statusCode: 404 });
    }
  });

  // Delete signal
  fastify.delete('/:id', {
    schema: {
      params: idParamSchema,
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };

    try {
      await prisma.signal.delete({ where: { id } });
      return reply.status(204).send();
    } catch {
      return reply.status(404).send({ error: 'Not Found', message: 'Signal not found', statusCode: 404 });
    }
  });

  // Push signal to HubSpot
  fastify.post('/:id/push', {
    schema: {
      params: idParamSchema,
      response: {
        200: z.object({
          success: z.boolean(),
          hubspot: z.object({
            dealId: z.string(),
            dealUrl: z.string(),
            companiesCreated: z.number(),
            companyContactsCreated: z.number(),
            peContactsCreated: z.number(),
          }),
        }),
        400: z.object({ error: z.string(), message: z.string(), statusCode: z.number() }),
        404: z.object({ error: z.string(), message: z.string(), statusCode: z.number() }),
        409: errorResponseSchema,
        500: z.object({ error: z.string(), message: z.string(), statusCode: z.number() }),
      },
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };

    const signal = await prisma.signal.findUnique({ where: { id } });
    if (!signal) {
      return reply.status(404).send({ error: 'Not Found', message: 'Signal not found', statusCode: 404 });
    }

    if (signal.status === 'pushed') {
      return reply.status(400).send({ error: 'Bad Request', message: 'Signal already pushed to HubSpot', statusCode: 400 });
    }

    if (signal.status === 'archived') {
      return reply.status(400).send({ error: 'Bad Request', message: 'Cannot push archived signal', statusCode: 400 });
    }

    // A claim older than PUSH_CLAIM_TTL_MS is from a push that died mid-flight (process restart);
    // it can be claimed again, conditionally, so a signal is never stuck in pushing.
    if (signal.status === 'pushing' && Date.now() - signal.updatedAt.getTime() < PUSH_CLAIM_TTL_MS) {
      return reply.status(409).send({ error: 'Conflict', message: 'Signal is already being pushed', statusCode: 409 });
    }

    // Claim before any HubSpot call, so a re-enrich or second push cannot interleave (#40).
    if (!(await claimForPush(prisma, signal))) {
      return reply.status(409).send({ error: 'Conflict', message: 'Signal changed before the push started; retry', statusCode: 409 });
    }

    try {
      const result = await pushSignalToHubSpot(signal, {
        onDealCreated: async (dealId) => {
          await prisma.signal.update({ where: { id }, data: { hubspotDealId: dealId } });
        },
      });

      await prisma.signal.update({
        where: { id },
        data: {
          status: 'pushed',
          hubspotDealId: result.dealId,
          hubspotCompanyIds: result.companyIds,
          hubspotContactIds: result.contactIds,
          pushedAt: new Date(),
          pushError: null,
        },
      });

      return {
        success: true,
        hubspot: {
          dealId: result.dealId,
          dealUrl: result.dealUrl,
          companiesCreated: result.companiesCreated,
          companyContactsCreated: result.companyContactsCreated,
          peContactsCreated: result.peContactsCreated,
        },
      };
    } catch (error) {
      // Store error for retry capability
      await prisma.signal.update({
        where: { id },
        data: {
          status: 'push_failed',
          pushError: error instanceof Error ? error.message : 'Unknown error',
          // The deal exists even though the push failed; record it so the retry reuses it (#47).
          ...(error instanceof PushError ? { hubspotDealId: error.dealId } : {}),
        },
      });

      return reply.status(500).send({
        error: 'Push Failed',
        message: error instanceof Error ? error.message : 'Failed to push to HubSpot',
        statusCode: 500,
      });
    }
  });

  // Re-run enrichment for a ready or pending signal (#40). Synchronous, so the caller sees the result.
  fastify.post('/:id/enrich', {
    schema: {
      params: idParamSchema,
      response: {
        200: signalResponseSchema,
        404: errorResponseSchema,
        409: errorResponseSchema,
        502: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const outcome = await reenrichSignal(id, prisma, buildRecommendationJson);

    if (outcome.result === 'not_found') {
      return reply.status(404).send({ error: 'Not Found', message: 'Signal not found', statusCode: 404 });
    }
    if (outcome.result === 'not_allowed') {
      return reply.status(409).send({
        error: 'Conflict',
        message: `Signal is ${outcome.status}; only ready or pending signals can be re-enriched`,
        statusCode: 409,
      });
    }
    if (outcome.result === 'conflict') {
      return reply.status(409).send({
        error: 'Conflict',
        message: 'Signal changed while it was being re-enriched; nothing was written',
        statusCode: 409,
      });
    }
    if (outcome.result === 'degraded') {
      return reply.status(502).send({
        error: 'Bad Gateway',
        message: `Enrichment came back incomplete (${outcome.sourceErrors.join('; ')}); the existing complete recommendation was kept`,
        statusCode: 502,
      });
    }
    if (outcome.result === 'failed') {
      request.log.error({ signalId: id, error: outcome.error }, 'Re-enrichment failed');
      return reply.status(502).send({
        error: 'Bad Gateway',
        message: 'Enrichment failed; the signal is unchanged',
        statusCode: 502,
      });
    }

    const signal = await prisma.signal.findUniqueOrThrow({ where: { id } });
    return {
      ...signal,
      processedAt: signal.processedAt?.toISOString() ?? null,
      pushedAt: signal.pushedAt?.toISOString() ?? null,
      archivedAt: signal.archivedAt?.toISOString() ?? null,
      createdAt: signal.createdAt.toISOString(),
      updatedAt: signal.updatedAt.toISOString(),
    };
  });

  // Archive signal
  fastify.post('/:id/archive', {
    schema: {
      params: idParamSchema,
      body: z.object({
        reason: archiveReasonEnum.optional(),
      }).nullish(),
      response: {
        200: signalResponseSchema,
        404: z.object({ error: z.string(), message: z.string(), statusCode: z.number() }),
      },
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { reason?: string };

    try {
      const signal = await prisma.signal.update({
        where: { id },
        data: {
          status: 'archived',
          archivedAt: new Date(),
          archiveReason: body?.reason || null,
        },
      });

      return {
        ...signal,
        processedAt: signal.processedAt?.toISOString() ?? null,
        pushedAt: signal.pushedAt?.toISOString() ?? null,
        archivedAt: signal.archivedAt?.toISOString() ?? null,
        createdAt: signal.createdAt.toISOString(),
        updatedAt: signal.updatedAt.toISOString(),
      };
    } catch {
      return reply.status(404).send({ error: 'Not Found', message: 'Signal not found', statusCode: 404 });
    }
  });
};
